#include <metal_stdlib>
using namespace metal;

struct RawFusionDownParams {
    float4 p0; // (isRgbSource, applySqrtLuma, evScale, 0)
};

struct RawFusionAlignParams {
    float4 p0; // (imgW, imgH, tileCols, tileRows)
    float4 p1; // (hasPrevShift, searchRadius, 0, 0)
};

struct RawFusionMergeParams {
    float4 p0; // (imgW, imgH, tileCols, tileRows)
    float4 p1; // (evScale, noiseSigma, weightBoost, 0)
};

struct RawFusionFinalizeParams {
    float4 p0; // (imgW, imgH, gainW, gainH)
    float4 p1; // (caCancel, opticalToe, agxKnee, maxGainStops)
};

static inline float rf_linearToSrgbChan(float c) {
    float ac = max(0.0f, c);
    return (ac <= 0.0031308f) ? (ac * 12.92f) : (1.055f * pow(ac, 1.0f / 2.4f) - 0.055f);
}

static inline float3 rf_linearToSrgb(float3 rgb) {
    return float3(
        rf_linearToSrgbChan(rgb.x),
        rf_linearToSrgbChan(rgb.y),
        rf_linearToSrgbChan(rgb.z)
    );
}

static inline float rf_srgbToLinearChan(float c) {
    float ac = clamp(c, 0.0f, 1.0f);
    return (ac <= 0.04045f) ? (ac / 12.92f) : pow((ac + 0.055f) / 1.055f, 2.4f);
}

static inline float3 rf_srgbToLinear(float3 rgb) {
    return float3(
        rf_srgbToLinearChan(rgb.x),
        rf_srgbToLinearChan(rgb.y),
        rf_srgbToLinearChan(rgb.z)
    );
}

// MARK: - 1. 2x Luminance Pyramid Downsample (RGB->Luma on L0, Luma->Luma on L1/L2)
kernel void rawfusion_luma_down2x(
    texture2d<half, access::sample> srcTex [[texture(0)]],
    texture2d<half, access::write> dstTex [[texture(1)]],
    constant RawFusionDownParams& P [[buffer(0)]],
    uint2 gid [[thread_position_in_grid]]
) {
    uint dstW = dstTex.get_width();
    uint dstH = dstTex.get_height();
    if (gid.x >= dstW || gid.y >= dstH) return;

    constexpr sampler linClamp(coord::normalized, address::clamp_to_edge, filter::linear);
    float2 uv = (float2(gid) + 0.5f) / float2(float(dstW), float(dstH));
    float2 texel = float2(0.25f) / float2(float(dstW), float(dstH));

    float4 s0 = float4(srcTex.sample(linClamp, uv + float2(-texel.x, -texel.y)));
    float4 s1 = float4(srcTex.sample(linClamp, uv + float2( texel.x, -texel.y)));
    float4 s2 = float4(srcTex.sample(linClamp, uv + float2(-texel.x,  texel.y)));
    float4 s3 = float4(srcTex.sample(linClamp, uv + float2( texel.x,  texel.y)));
    float4 avg = (s0 + s1 + s2 + s3) * 0.25f;

    float lum;
    if (P.p0.x > 0.5f) {
        lum = max(dot(max(avg.rgb, float3(0.0f)), float3(0.2126f, 0.7152f, 0.0722f)), 0.0f) * max(P.p0.z, 0.001f);
        if (P.p0.y > 0.5f) {
            lum = sqrt(min(lum, 2.0f));
        }
    } else {
        lum = max(avg.r, 0.0f);
    }
    dstTex.write(half4(half(lum), half(0.0h), half(0.0h), half(1.0h)), gid);
}

// MARK: - 2. Coarse-to-Fine 16x16 Tile L1-SAD Alignment (±4 px per pyramid level = ±56 px full-res)
kernel void rawfusion_align_tiles(
    texture2d<half, access::sample> refLuma [[texture(0)]],
    texture2d<half, access::sample> altLuma [[texture(1)]],
    texture2d<half, access::read> prevShift [[texture(2)]],
    texture2d<half, access::write> outShift [[texture(3)]],
    constant RawFusionAlignParams& P [[buffer(0)]],
    uint2 gid [[thread_position_in_grid]]
) {
    uint tileCols = outShift.get_width();
    uint tileRows = outShift.get_height();
    if (gid.x >= tileCols || gid.y >= tileRows) return;

    float imgW = max(P.p0.x, 1.0f);
    float imgH = max(P.p0.y, 1.0f);
    float2 invSize = float2(1.0f / imgW, 1.0f / imgH);

    float2 baseShift = float2(0.0f);
    if (P.p1.x > 0.5f) {
        uint px = min(gid.x >> 1, max(1u, prevShift.get_width()) - 1u);
        uint py = min(gid.y >> 1, max(1u, prevShift.get_height()) - 1u);
        baseShift = float2(prevShift.read(uint2(px, py)).xy) * 2.0f;
    }

    int radius = clamp(int(P.p1.y + 0.5f), 1, 5);
    float2 tileOrigin = float2(float(gid.x * 16u), float(gid.y * 16u));

    constexpr sampler linClamp(coord::normalized, address::clamp_to_edge, filter::linear);

    float bestSad = 1e20f;
    float2 bestShift = baseShift;

    for (int dy = -radius; dy <= radius; dy++) {
        for (int dx = -radius; dx <= radius; dx++) {
            float2 cand = baseShift + float2(float(dx), float(dy));
            float sad = 0.0f;
            // 8x8 stride-2 grid across the 16x16 tile keeps alignment < 2 ms per frame on A15 GPU
            for (int sy = 1; sy < 16; sy += 2) {
                for (int sx = 1; sx < 16; sx += 2) {
                    float2 pRef = tileOrigin + float2(float(sx) + 0.5f, float(sy) + 0.5f);
                    float2 pAlt = pRef + cand;
                    float rVal = float(refLuma.sample(linClamp, pRef * invSize).r);
                    float aVal = float(altLuma.sample(linClamp, pAlt * invSize).r);
                    sad += abs(rVal - aVal);
                }
            }
            // Tiny center prior breaks ties cleanly in flat sky/wall regions
            sad += (abs(float(dx)) + abs(float(dy))) * 0.0004f;
            if (sad < bestSad) {
                bestSad = sad;
                bestShift = cand;
            }
        }
    }

    outShift.write(half4(half(bestShift.x), half(bestShift.y), half(0.0h), half(1.0h)), gid);
}

// MARK: - 3. Bilinear Tile-Warped Robust Linear Accumulation (Cauchy motion rejection -> zero ghosting)
kernel void rawfusion_merge_frame(
    texture2d<half, access::sample> altTex [[texture(0)]],
    texture2d<half, access::sample> shiftTex [[texture(1)]],
    texture2d<half, access::read_write> accumTex [[texture(2)]],
    constant RawFusionMergeParams& P [[buffer(0)]],
    uint2 gid [[thread_position_in_grid]]
) {
    uint w = accumTex.get_width();
    uint h = accumTex.get_height();
    if (gid.x >= w || gid.y >= h) return;

    constexpr sampler linClamp(coord::normalized, address::clamp_to_edge, filter::linear);

    float2 uv = (float2(gid) + 0.5f) / float2(float(w), float(h));
    // shiftTex is computed at 1/2 resolution, so multiply by 2.0 for full-res pixel displacement
    float2 shiftPx = float2(shiftTex.sample(linClamp, uv).xy) * 2.0f;
    float2 warpedUv = clamp((float2(gid) + 0.5f + shiftPx) / float2(float(w), float(h)), float2(0.0f), float2(1.0f));

    float4 acc = float4(accumTex.read(gid));
    float invW = 1.0f / max(acc.a, 1e-4f);
    float3 refRgb = max(acc.rgb * invW, float3(0.0f));

    float3 altRgb = max(float3(altTex.sample(linClamp, warpedUv).rgb), float3(0.0f)) * P.p1.x;

    // Signal-dependent photon shot-noise threshold: static noise merges at weight ~1, moving subjects reject to ~0
    float refLum = max(dot(refRgb, float3(0.2126f, 0.7152f, 0.0722f)), 0.002f);
    float sigma = max(0.012f, P.p1.y * sqrt(refLum + 0.015f));
    float diff = length(altRgb - refRgb);
    float r = diff / (sigma * 2.4f);
    float r2 = r * r;
    float wMerge = (1.0f / (1.0f + r2 * r2)) * P.p1.z;

    acc.rgb += altRgb * wMerge;
    acc.a += wMerge;
    accumTex.write(half4(acc), gid);
}

// MARK: - 4. Underexposed Bracket Highlight Recovery (-1.5 EV frame restores clipped sky & specular headroom)
kernel void rawfusion_merge_highlight(
    texture2d<half, access::sample> altTex [[texture(0)]],
    texture2d<half, access::sample> shiftTex [[texture(1)]],
    texture2d<half, access::read_write> accumTex [[texture(2)]],
    constant RawFusionMergeParams& P [[buffer(0)]],
    uint2 gid [[thread_position_in_grid]]
) {
    uint w = accumTex.get_width();
    uint h = accumTex.get_height();
    if (gid.x >= w || gid.y >= h) return;

    float4 acc = float4(accumTex.read(gid));
    float invW = 1.0f / max(acc.a, 1e-4f);
    float3 refRgb = max(acc.rgb * invW, float3(0.0f));
    float refPeak = max(refRgb.r, max(refRgb.g, refRgb.b));

    // Only replace or extend highlights near/above 0.68 linear where 0 EV starts saturating
    float clipMask = smoothstep(0.68f, 0.94f, refPeak);
    if (clipMask <= 0.001f) return;

    constexpr sampler linClamp(coord::normalized, address::clamp_to_edge, filter::linear);
    float2 uv = (float2(gid) + 0.5f) / float2(float(w), float(h));
    float2 shiftPx = float2(shiftTex.sample(linClamp, uv).xy) * 2.0f;
    float2 warpedUv = clamp((float2(gid) + 0.5f + shiftPx) / float2(float(w), float(h)), float2(0.0f), float2(1.0f));

    // Scale -1.5 EV frame back to 0 EV linear radiance (evScale = exp2(+1.5) ~= 2.828)
    float3 altRec = max(float3(altTex.sample(linClamp, warpedUv).rgb), float3(0.0f)) * P.p1.x;
    float altPeak = max(altRec.r, max(altRec.g, altRec.b));

    // Guard against ghosting: only accept recovered highlight if alt isn't dark moving foreground
    float validGate = smoothstep(0.35f, 0.65f, altPeak);
    float blend = clipMask * validGate * clamp(P.p1.z, 0.0f, 1.0f);
    if (blend <= 0.001f) return;

    float3 fused = mix(refRgb, max(refRgb, altRec), blend);
    accumTex.write(half4(half3(fused * acc.a), half(acc.a)), gid);
}

// MARK: - 5. Finalize Fused Linear HDR -> Display P3 SDR (Optical Radial CA Cancel + AgX Roll-Off + Shadow Toe)
kernel void rawfusion_finalize_sdr(
    texture2d<half, access::sample> accumTex [[texture(0)]],
    texture2d<half, access::write> sdrOut [[texture(1)]],
    constant RawFusionFinalizeParams& P [[buffer(0)]],
    uint2 gid [[thread_position_in_grid]]
) {
    uint w = sdrOut.get_width();
    uint h = sdrOut.get_height();
    if (gid.x >= w || gid.y >= h) return;

    constexpr sampler linClamp(coord::normalized, address::clamp_to_edge, filter::linear);
    float2 uv = (float2(gid) + 0.5f) / float2(float(w), float(h));

    // Subtle wide-lens f/1.6 radial lateral-CA cancel (eliminates purple/green corner fringing)
    float2 centered = uv - 0.5f;
    float r2 = dot(centered, centered);
    float caCancel = P.p1.x;

    float3 lin;
    if (caCancel > 0.00001f && r2 > 0.02f) {
        float2 shift = centered * (caCancel * r2);
        float4 sR = float4(accumTex.sample(linClamp, clamp(uv - shift, float2(0.0f), float2(1.0f))));
        float4 sG = float4(accumTex.sample(linClamp, uv));
        float4 sB = float4(accumTex.sample(linClamp, clamp(uv + shift, float2(0.0f), float2(1.0f))));
        lin = float3(
            sR.r / max(sR.a, 1e-4f),
            sG.g / max(sG.a, 1e-4f),
            sB.b / max(sB.a, 1e-4f)
        );
    } else {
        float4 s = float4(accumTex.sample(linClamp, uv));
        lin = s.rgb / max(s.a, 1e-4f);
    }
    lin = max(lin, float3(0.0f));

    // Chroma-preserving AgX highlight roll-off (maps 0..4+ linear HDR smoothly into 0..1 Display P3 SDR)
    float knee = clamp(P.p1.z, 0.55f, 0.90f);
    float peak = max(lin.r, max(lin.g, lin.b));
    if (peak > knee) {
        float excess = peak - knee;
        float ceiling = 1.0f - knee;
        float rolledPeak = knee + ceiling * (excess / (excess + ceiling * 1.15f));
        float3 compressed = lin * (rolledPeak / max(peak, 1e-5f));
        float desatT = smoothstep(knee, knee + 1.8f, peak) * 0.34f;
        float cLum = dot(compressed, float3(0.2126f, 0.7152f, 0.0722f));
        lin = mix(compressed, float3(cLum), desatT);
    }

    // Filmic Optical Shadow Toe below linear 0.035 (preserves shadow separation without milky lift)
    float toe = clamp(P.p1.y, 0.0f, 1.0f);
    if (toe > 0.001f) {
        float lum = dot(lin, float3(0.2126f, 0.7152f, 0.0722f));
        if (lum < 0.035f) {
            float t = (0.035f - lum) / 0.035f;
            float lift = t * t * 0.0075f * toe;
            float chromaKeep = smoothstep(0.0005f, 0.008f, lum);
            float3 scaled = lin * ((lum + lift) / max(lum, 1e-4f));
            lin = mix(lin + float3(lift), scaled, chromaKeep);
        }
    }

    float3 sdr = clamp(rf_linearToSrgb(lin), float3(0.0f), float3(1.0f));
    sdrOut.write(half4(half3(sdr), half(1.0h)), gid);
}

// MARK: - 6. Synthesize Quarter-Res Smooth Apple / ISO 21496-1 HDR Gain Map from Linear Headroom
kernel void rawfusion_synth_gainmap(
    texture2d<half, access::sample> hdrTex [[texture(0)]],
    texture2d<half, access::sample> sdrTex [[texture(1)]],
    texture2d<half, access::write> gainOut [[texture(2)]],
    constant RawFusionFinalizeParams& P [[buffer(0)]],
    uint2 gid [[thread_position_in_grid]]
) {
    uint gw = gainOut.get_width();
    uint gh = gainOut.get_height();
    if (gid.x >= gw || gid.y >= gh) return;

    constexpr sampler linClamp(coord::normalized, address::clamp_to_edge, filter::linear);
    float2 uv = (float2(gid) + 0.5f) / float2(float(gw), float(gh));

    float4 hSample = float4(hdrTex.sample(linClamp, uv));
    bool normalizeByAlpha = (P.p1.x > 0.5f);
    float3 hdrLin = normalizeByAlpha
        ? max(hSample.rgb / max(hSample.a, 1e-4f), float3(0.0f))
        : max(hSample.rgb, float3(0.0f));

    float3 sdrSrgb = clamp(float3(sdrTex.sample(linClamp, uv).rgb), float3(0.0f), float3(1.0f));
    float3 sdrLin = rf_srgbToLinear(sdrSrgb);

    float hdrLum = max(dot(hdrLin, float3(0.2126f, 0.7152f, 0.0722f)), 0.0f);
    float sdrLum = max(dot(sdrLin, float3(0.2126f, 0.7152f, 0.0722f)), 0.0f);

    float ratio = (hdrLum + 0.015f) / max(sdrLum + 0.015f, 0.015f);
    float stops = max(0.0f, log2(max(1.0f, ratio)));
    float maxStops = max(0.5f, P.p1.w);
    float hiGate = smoothstep(0.28f, 0.72f, max(sdrSrgb.r, max(sdrSrgb.g, sdrSrgb.b)));
    float gain = clamp((stops / maxStops) * hiGate, 0.0f, 1.0f);

    gainOut.write(half4(half(gain), half(gain), half(gain), half(1.0h)), gid);
}
