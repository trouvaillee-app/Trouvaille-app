#include <metal_stdlib>
using namespace metal;

struct TrouvailleFilmUniforms {
    float2 srcSize;
    float2 dstSize;
    float4 cropTransform;   // x = scaleX, y = scaleY, z = offsetX, w = offsetY (in source UV space)
    float4 effectsA;        // x = vignette, y = halation, z = bloom, w = grain
    float4 effectsB;        // x = preGrainSoften, y = focusPeaking, z = focusPeakingThreshold, w = shutterFlickerEv
    float4 motionAndFlags;  // x = weaveX, y = weaveY, z = mirror (0/1), w = hasLut (0/1)
    float4 extra;           // x = frameSeed, y = lutSize (33), z = blurRadiusPx, w = ccdMode (0/1)
    float4 smartLight;      // x = smartEv, y = smartShadow, z = smartHighlight, w = organicClarity (0..0.45, still export)
    float4 finishB;         // x = userSharpenDetail (0..0.5), y = grainSizeRatio (1 = stock default), z = zebraThreshold, w = wideColor (0/1)
    float4 tonePad;         // x = tone (-100..100), y = warmth (-100..100), z = palette (-50..50), w = reserved
};

static inline float3 applyTonePad(float3 c, float4 tp) {
    float t = clamp(tp.x / 100.0f, -1.0f, 1.0f);
    float w = clamp(tp.y / 100.0f, -1.0f, 1.0f);
    float p = clamp(tp.z / 50.0f, -1.0f, 1.0f);
    if (abs(t) <= 0.004f && abs(w) <= 0.004f && abs(p) <= 0.004f) {
        return clamp(c, float3(0.0f), float3(1.0f));
    }

    float3 rgb = clamp(c, float3(0.0f), float3(1.0f));

    if (abs(t) > 0.004f) {
        float3 m = 4.0f * rgb * (1.0f - rgb);
        rgb = clamp(rgb + (t * 0.14f - t * 0.16f * (rgb - 0.5f)) * m, float3(0.0f), float3(1.0f));
    }

    if (abs(w) > 0.004f) {
        float lum = clamp(dot(rgb, float3(0.2126f, 0.7152f, 0.0722f)), 0.0f, 1.0f);
        float u = 2.0f * lum - 1.0f;
        float u2 = u * u;
        float wBell = max(0.0f, 1.0f - u2 * u2);
        float shift = w * wBell;
        rgb = clamp(rgb + float3(0.088f, 0.014f, -0.108f) * shift, float3(0.0f), float3(1.0f));
    }

    if (abs(p) > 0.004f) {
        float luma = dot(rgb, float3(0.2126f, 0.7152f, 0.0722f));
        float ch = max(rgb.r, max(rgb.g, rgb.b)) - min(rgb.r, min(rgb.g, rgb.b));
        float satScale = (p >= 0.0f)
            ? (1.0f + p * 0.36f * (1.0f - smoothstep(0.15f, 0.70f, ch) * 0.65f))
            : (1.0f + p * 0.42f);
        rgb = clamp(float3(luma) + (rgb - float3(luma)) * satScale, float3(0.0f), float3(1.0f));
    }

    return rgb;
}

// Display P3 / sRGB piecewise transfer functions preserving unclamped HDR headroom (> 1.0).
static inline float srgbToLinearChan(float c) {
    float ac = abs(c);
    float lin = (ac <= 0.04045f) ? (ac / 12.92f) : pow((ac + 0.055f) / 1.055f, 2.4f);
    return copysign(lin, c);
}

static inline float3 srgbToLinear(float3 rgb) {
    return float3(srgbToLinearChan(rgb.r), srgbToLinearChan(rgb.g), srgbToLinearChan(rgb.b));
}

static inline float linearToSrgbChan(float c) {
    float ac = max(0.0f, c);
    return (ac <= 0.0031308f) ? (ac * 12.92f) : (1.055f * pow(ac, 1.0f / 2.4f) - 0.055f);
}

static inline float3 linearToSrgb(float3 rgb) {
    return float3(linearToSrgbChan(rgb.r), linearToSrgbChan(rgb.g), linearToSrgbChan(rgb.b));
}

static inline float3 p3LinearToSrgbGamutMapped(float3 p3) {
    float3 srgb = float3(
        1.2249401f * p3.r - 0.2249401f * p3.g,
        -0.0420569f * p3.r + 1.0420569f * p3.g,
        -0.0196376f * p3.r - 0.0786361f * p3.g + 1.0982737f * p3.b
    );
    float y = clamp(dot(srgb, float3(0.2126f, 0.7152f, 0.0722f)), 0.0f, 1.0f);
    float minC = min(srgb.r, min(srgb.g, srgb.b));
    float maxC = max(srgb.r, max(srgb.g, srgb.b));
    float sNeg = (minC < 0.0f) ? (y / max(y - minC, 1e-5f)) : 1.0f;
    float sPos = (maxC > 1.0f) ? ((1.0f - y) / max(maxC - y, 1e-5f)) : 1.0f;
    float s = clamp(min(sNeg, sPos), 0.0f, 1.0f);
    return clamp(float3(y) + (srgb - float3(y)) * s, float3(0.0f), float3(1.0f));
}

static inline float3 srgbLinearToP3(float3 srgb) {
    return float3(
        0.8224621f * srgb.r + 0.1775379f * srgb.g,
        0.0331941f * srgb.r + 0.9668059f * srgb.g,
        0.0170827f * srgb.r + 0.0723974f * srgb.g + 0.9105199f * srgb.b
    );
}

// Fast, artifact-free spatial hash for organic silver-halide film grain.
static inline float hash12(float2 p) {
    float3 p3 = fract(float3(p.xyx) * 0.1031f);
    p3 += dot(p3, p3.yzx + 33.33f);
    return fract((p3.x + p3.y) * p3.z);
}

static inline float valueNoise2D(float2 p) {
    float2 i = floor(p);
    float2 f = fract(p);
    float2 u = f * f * (3.0f - 2.0f * f);
    float a = hash12(i);
    float b = hash12(i + float2(1.0f, 0.0f));
    float c = hash12(i + float2(0.0f, 1.0f));
    float d = hash12(i + float2(1.0f, 1.0f));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// Dual-octave organic grain approximating scanned 35mm dye-cloud clumping.
static inline float organicFilmGrain(float2 px, float seed) {
    float2 jitter = float2(fract(seed * 0.3183099f) * 257.0f, fract(seed * 0.7548777f) * 313.0f);
    float fine = valueNoise2D(px * 0.85f + jitter);
    float clump = valueNoise2D(px * 0.38f - jitter * 0.63f);
    return (fine * 0.62f + clump * 0.38f) * 2.0f - 1.0f;
}

// Soft filmic shoulder keeping warm specular halation roll-off instead of hard clipping.
static inline float3 softHighlightShoulder(float3 rgb) {
    float3 over = max(rgb - float3(0.92f), float3(0.0f));
    return min(rgb, float3(0.92f)) + over / (1.0f + over * 1.15f);
}

// Pre-LUT linear highlight shoulder above 0.90 linear (protects skies/whites during adaptive shadow lift).
static inline float softSmartShoulderChan(float v) {
    return (v > 0.90f) ? (0.90f + (v - 0.90f) / (1.0f + (v - 0.90f) * 2.2f)) : v;
}

static inline float3 softSmartShoulder(float3 rgb) {
    return float3(
        softSmartShoulderChan(rgb.r),
        softSmartShoulderChan(rgb.g),
        softSmartShoulderChan(rgb.b)
    );
}

// Skin hue protection weight matching WebGL2 `skinHueWeight` in v3Pipeline.ts.
static inline float skinHueWeight(float3 rgb) {
    float lum = dot(rgb, float3(0.2126f, 0.7152f, 0.0722f));
    float midWindow = smoothstep(0.14f, 0.30f, lum) * (1.0f - smoothstep(0.72f, 0.90f, lum));
    float orderMask = step(rgb.g, rgb.r) * step(rgb.b, rgb.g);
    float rbSpread = clamp((rgb.r - rgb.b) * 3.2f, 0.0f, 1.0f);
    float gbSpread = clamp((rgb.g - rgb.b) * 4.2f, 0.0f, 1.0f);
    float rgWindow = clamp(1.0f - abs((rgb.r - rgb.g) - 0.11f) * 4.0f, 0.0f, 1.0f);
    return orderMask * rbSpread * gbSpread * rgWindow * midWindow;
}

// MARK: - Pass 1: Crop/Scale/Mirror/Weave + Unclamped 3D LUT in rgba16Float
kernel void trouvaille_base_grade(
    texture2d<half, access::sample> srcTex [[texture(0)]],
    texture3d<half, access::sample> lutTex [[texture(1)]],
    texture2d<half, access::write> dstTex [[texture(2)]],
    constant TrouvailleFilmUniforms& u [[buffer(0)]],
    uint2 gid [[thread_position_in_grid]]
) {
    uint outW = dstTex.get_width();
    uint outH = dstTex.get_height();
    if (gid.x >= outW || gid.y >= outH) return;

    constexpr sampler linearClamp(coord::normalized, address::clamp_to_edge, filter::linear);

    float2 uv = (float2(gid) + 0.5f) / float2(outW, outH);
    if (u.motionAndFlags.z > 0.5f) {
        uv.x = 1.0f - uv.x;
    }

    // Apply aspect-fill crop, residual zoom, and subtle analog gate weave.
    float2 srcUV = uv * u.cropTransform.xy + u.cropTransform.zw + u.motionAndFlags.xy;
    srcUV = clamp(srcUV, float2(0.0005f), float2(0.9995f));

    float3 rgb = float3(srcTex.sample(linearClamp, srcUV).rgb);

    // Pre-LUT linear tone pass: optional shutter flicker + Smart Scene-Aware Adaptive Light.
    float smartEv = u.smartLight.x;
    float smartShadow = u.smartLight.y;
    float smartHighlight = u.smartLight.z;
    bool hasSmartLight = (abs(smartEv) > 0.0005f || abs(smartShadow) > 0.0005f || abs(smartHighlight) > 0.0005f);
    bool hasFlicker = (abs(u.effectsB.w) > 0.0001f);

    if (hasSmartLight || hasFlicker) {
        float3 lin = max(srgbToLinear(rgb), float3(0.0f));
        if (hasFlicker) {
            lin *= exp2(u.effectsB.w);
        }
        if (hasSmartLight) {
            float lum = dot(lin, float3(0.2126f, 0.7152f, 0.0722f));
            float logL = log2(max(lum, 1e-5f));
            float shW = 1.0f - smoothstep(-6.4f, -1.5f, logL);
            float toeGuard = smoothstep(-10.2f, -7.2f, logL);
            float hiW = smoothstep(-1.4f, 0.0f, logL);
            float gainEV = smartEv + smartShadow * shW * toeGuard + smartHighlight * hiW;
            lin *= exp2(gainEV);

            // Shadow chroma noise guard inside strongly lifted shadows.
            float liftAmt = clamp((gainEV - smartEv) / 1.6f, 0.0f, 1.0f) * shW;
            if (liftAmt > 0.001f) {
                float lumaAfter = dot(lin, float3(0.2126f, 0.7152f, 0.0722f));
                lin = mix(float3(lumaAfter), lin, 1.0f - 0.14f * liftAmt);
            }

            // Soft highlight shoulder above 0.90 linear before 3D LUT lookup.
            lin = softSmartShoulder(lin);
        }
        rgb = linearToSrgb(lin);
    }

    // Sample 33^3 hardware 3D LUT with half-texel alignment strictly within calibrated SDR Display P3 [0, 1].
    if (u.motionAndFlags.w > 0.5f) {
        float lutSize = max(2.0f, u.extra.y);
        float3 baseClamped = clamp(rgb, float3(0.0f), float3(1.0f));
        if (u.finishB.w > 0.5f) {
            baseClamped = clamp(linearToSrgb(p3LinearToSrgbGamutMapped(srgbToLinear(baseClamped))), float3(0.0f), float3(1.0f));
        }
        float3 lutCoord = (baseClamped * (lutSize - 1.0f) + 0.5f) / lutSize;
        rgb = float3(lutTex.sample(linearClamp, lutCoord).rgb);
        rgb = applyTonePad(rgb, u.tonePad);
        if (u.finishB.w > 0.5f) {
            rgb = clamp(linearToSrgb(max(srgbLinearToP3(srgbToLinear(rgb)), float3(0.0f))), float3(0.0f), float3(1.0f));
        }
    } else {
        rgb = applyTonePad(rgb, u.tonePad);
    }

    dstTex.write(half4(half3(rgb), half(1.0h)), gid);
}

// MARK: - Pass 2A: Quarter-Res Unclamped Red-Weighted Halation + Bloom Extraction
kernel void trouvaille_extract_glow(
    texture2d<half, access::sample> baseTex [[texture(0)]],
    texture2d<half, access::write> glowTex [[texture(1)]],
    constant TrouvailleFilmUniforms& u [[buffer(0)]],
    uint2 gid [[thread_position_in_grid]]
) {
    uint outW = glowTex.get_width();
    uint outH = glowTex.get_height();
    if (gid.x >= outW || gid.y >= outH) return;

    constexpr sampler linearClamp(coord::normalized, address::clamp_to_edge, filter::linear);
    float2 invSize = 1.0f / float2(outW, outH);
    float2 uv = (float2(gid) + 0.5f) * invSize;
    float2 o = invSize * 0.25f;

    // 4-tap box downsample prevents sub-pixel highlight aliasing.
    float3 c0 = float3(baseTex.sample(linearClamp, uv + float2(-o.x, -o.y)).rgb);
    float3 c1 = float3(baseTex.sample(linearClamp, uv + float2( o.x, -o.y)).rgb);
    float3 c2 = float3(baseTex.sample(linearClamp, uv + float2(-o.x,  o.y)).rgb);
    float3 c3 = float3(baseTex.sample(linearClamp, uv + float2( o.x,  o.y)).rgb);
    float3 srgb = (c0 + c1 + c2 + c3) * 0.25f;
    float3 lin = max(srgbToLinear(srgb), float3(0.0f));

    float halationAmt = clamp(u.effectsA.y, 0.0f, 1.0f);
    float bloomAmt = clamp(u.effectsA.z, 0.0f, 1.0f);

    float3 glowLin = float3(0.0f);

    // Physical red-weighted linear halation (red neon [1,0,0] scores 0.62 -> triggers authentic glow).
    if (halationAmt > 0.005f) {
        float redRad = dot(lin, float3(0.62f, 0.28f, 0.10f));
        float redPeak = max(redRad, lin.r * 0.85f);
        float knee = smoothstep(0.48f, 0.92f, redPeak);
        float excess = max(redPeak - 0.52f, 0.0f);
        float energy = (knee * 0.55f + excess * 0.95f) * halationAmt;
        // Red-orange scatter through film base into red & partial green emulsion layers.
        glowLin += float3(1.00f, 0.27f, 0.06f) * energy * 0.72f;
    }

    // Pearlescent optical specular bloom.
    if (bloomAmt > 0.005f) {
        float luma = dot(lin, float3(0.2126f, 0.7152f, 0.0722f));
        float peak = max(luma, max(lin.r, max(lin.g, lin.b)) * 0.85f);
        float bloomKnee = smoothstep(0.62f, 1.05f, peak) + max(peak - 0.95f, 0.0f) * 0.75f;
        glowLin += lin * bloomKnee * bloomAmt * 0.45f;
    }

    glowTex.write(half4(half3(glowLin), half(1.0h)), gid);
}

// MARK: - Pass 2B: Horizontal Separable 9-Tap Gaussian Blur
kernel void trouvaille_blur_h(
    texture2d<half, access::sample> srcTex [[texture(0)]],
    texture2d<half, access::write> dstTex [[texture(1)]],
    constant TrouvailleFilmUniforms& u [[buffer(0)]],
    uint2 gid [[thread_position_in_grid]]
) {
    uint outW = dstTex.get_width();
    uint outH = dstTex.get_height();
    if (gid.x >= outW || gid.y >= outH) return;

    constexpr sampler linearClamp(coord::normalized, address::clamp_to_edge, filter::linear);
    float2 uv = (float2(gid) + 0.5f) / float2(outW, outH);
    float stepX = max(1.0f, u.extra.z) / float(outW);

    const float weights[5] = { 0.227027f, 0.1945946f, 0.1216216f, 0.054054f, 0.016216f };
    float3 acc = float3(srcTex.sample(linearClamp, uv).rgb) * weights[0];
    for (int i = 1; i < 5; ++i) {
        float dx = stepX * float(i) * 1.35f;
        acc += float3(srcTex.sample(linearClamp, uv + float2( dx, 0.0f)).rgb) * weights[i];
        acc += float3(srcTex.sample(linearClamp, uv + float2(-dx, 0.0f)).rgb) * weights[i];
    }
    dstTex.write(half4(half3(acc), half(1.0h)), gid);
}

// MARK: - Pass 2C: Vertical Separable 9-Tap Gaussian Blur
kernel void trouvaille_blur_v(
    texture2d<half, access::sample> srcTex [[texture(0)]],
    texture2d<half, access::write> dstTex [[texture(1)]],
    constant TrouvailleFilmUniforms& u [[buffer(0)]],
    uint2 gid [[thread_position_in_grid]]
) {
    uint outW = dstTex.get_width();
    uint outH = dstTex.get_height();
    if (gid.x >= outW || gid.y >= outH) return;

    constexpr sampler linearClamp(coord::normalized, address::clamp_to_edge, filter::linear);
    float2 uv = (float2(gid) + 0.5f) / float2(outW, outH);
    float stepY = max(1.0f, u.extra.z) / float(outH);

    const float weights[5] = { 0.227027f, 0.1945946f, 0.1216216f, 0.054054f, 0.016216f };
    float3 acc = float3(srcTex.sample(linearClamp, uv).rgb) * weights[0];
    for (int i = 1; i < 5; ++i) {
        float dy = stepY * float(i) * 1.35f;
        acc += float3(srcTex.sample(linearClamp, uv + float2(0.0f,  dy)).rgb) * weights[i];
        acc += float3(srcTex.sample(linearClamp, uv + float2(0.0f, -dy)).rgb) * weights[i];
    }
    dstTex.write(half4(half3(acc), half(1.0h)), gid);
}

// MARK: - Pass 3: Pre-Grain 0.45px Softening + Halation/Bloom + Log-Density Grain + Vignette + Focus Peaking
kernel void trouvaille_composite_finish(
    texture2d<half, access::sample> baseTex [[texture(0)]],
    texture2d<half, access::sample> glowTex [[texture(1)]],
    texture2d<half, access::write> dstTex [[texture(2)]],
    constant TrouvailleFilmUniforms& u [[buffer(0)]],
    uint2 gid [[thread_position_in_grid]]
) {
    uint outW = dstTex.get_width();
    uint outH = dstTex.get_height();
    if (gid.x >= outW || gid.y >= outH) return;

    constexpr sampler linearClamp(coord::normalized, address::clamp_to_edge, filter::linear);
    float2 texel = 1.0f / float2(outW, outH);
    float2 uv = (float2(gid) + 0.5f) * texel;

    float3 base = float3(baseTex.sample(linearClamp, uv).rgb);

    // Subtle pre-grain digital ISP edge softening (~0.45px kernel) only when film grain is active.
    float grainAmt = clamp(u.effectsA.w, 0.0f, 1.0f);
    float soften = clamp(u.effectsB.x, 0.0f, 1.0f);
    if (grainAmt > 0.005f && soften > 0.001f) {
        float2 off = texel * (0.45f * soften);
        float3 n = float3(baseTex.sample(linearClamp, uv + float2(0.0f, -off.y)).rgb);
        float3 s = float3(baseTex.sample(linearClamp, uv + float2(0.0f,  off.y)).rgb);
        float3 e = float3(baseTex.sample(linearClamp, uv + float2( off.x, 0.0f)).rgb);
        float3 w = float3(baseTex.sample(linearClamp, uv + float2(-off.x, 0.0f)).rgb);
        float3 avg = (n + s + e + w) * 0.25f;
        base = mix(base, avg, soften * 0.32f);
    }

    // Gentle 1px ISP oversharpening halo guard for all 0-grain graded stocks (Dramatic, clean cinema, B&W).
    if (u.motionAndFlags.w > 0.5f && grainAmt <= 0.005f) {
        float3 n1 = float3(baseTex.sample(linearClamp, uv + float2(0.0f, -texel.y)).rgb);
        float3 s1 = float3(baseTex.sample(linearClamp, uv + float2(0.0f,  texel.y)).rgb);
        float3 e1 = float3(baseTex.sample(linearClamp, uv + float2( texel.x, 0.0f)).rgb);
        float3 w1 = float3(baseTex.sample(linearClamp, uv + float2(-texel.x, 0.0f)).rgb);
        float3 avg1 = (n1 + s1 + e1 + w1) * 0.25f;
        float haloW = smoothstep(0.025f, 0.12f, length(base - avg1)) * 0.22f;
        base = mix(base, avg1, haloW);
    }

    // Organic film micro-contrast (resolution-scaled 3px clarity) driven by per-stock organicClarity.
    float clarityAmt = clamp(u.smartLight.w, 0.0f, 0.45f);
    if (clarityAmt > 0.001f) {
        float shortEdgeC = max(1.0f, min(float(outW), float(outH)));
        float rMid = max(2.0f, (shortEdgeC / 1080.0f) * 2.6f);
        float2 dMid = texel * rMid;
        float3 m0 = float3(baseTex.sample(linearClamp, uv + float2(-dMid.x, -dMid.y)).rgb);
        float3 m1 = float3(baseTex.sample(linearClamp, uv + float2( dMid.x, -dMid.y)).rgb);
        float3 m2 = float3(baseTex.sample(linearClamp, uv + float2(-dMid.x,  dMid.y)).rgb);
        float3 m3 = float3(baseTex.sample(linearClamp, uv + float2( dMid.x,  dMid.y)).rgb);
        float3 midAvg = (m0 + m1 + m2 + m3) * 0.25f;

        float3 lumaWC = float3(0.2126f, 0.7152f, 0.0722f);
        float lumC = clamp(dot(base, lumaWC), 0.0f, 1.0f);
        float lumM = clamp(dot(midAvg, lumaWC), 0.0f, 1.0f);
        float bell = 4.0f * lumC * (1.0f - lumC);
        float delta = clamp(lumC - lumM, -0.10f, 0.10f) * clarityAmt * (0.35f + 0.65f * bell);
        base = max(base + float3(delta), float3(0.0f));
    }

    // User edge-aware micro-detail / sharpen parity with WebGL2 (attenuated on skin hues).
    float sharpenAmt = clamp(u.finishB.x, 0.0f, 0.5f);
    if (sharpenAmt > 0.001f) {
        float3 bN = clamp(float3(baseTex.sample(linearClamp, uv + float2(0.0f, -texel.y)).rgb), float3(0.0f), float3(1.0f));
        float3 bS = clamp(float3(baseTex.sample(linearClamp, uv + float2(0.0f,  texel.y)).rgb), float3(0.0f), float3(1.0f));
        float3 bE = clamp(float3(baseTex.sample(linearClamp, uv + float2( texel.x, 0.0f)).rgb), float3(0.0f), float3(1.0f));
        float3 bW = clamp(float3(baseTex.sample(linearClamp, uv + float2(-texel.x, 0.0f)).rgb), float3(0.0f), float3(1.0f));
        float3 blur4 = (bN + bS + bE + bW) * 0.25f;
        float3 d = base - blur4;
        d = sign(d) * max(abs(d) - float3(0.012f), float3(0.0f));
        float3 delta = clamp(d, float3(-0.08f), float3(0.08f));
        float skinA = skinHueWeight(base);
        base = clamp(base + delta * sharpenAmt * 1.45f * (1.0f - 0.72f * skinA), float3(0.0f), float3(1.0f));
    }

    // Composite linear halation + bloom energy before returning to Display P3 gamma.
    float3 lin = max(srgbToLinear(base), float3(0.0f));
    if (u.effectsA.y > 0.005f || u.effectsA.z > 0.005f) {
        float3 glow = max(float3(glowTex.sample(linearClamp, uv).rgb), float3(0.0f));
        lin += glow;
    }

    // Optional CCD sensor micro-optics (vertical specular smear + peripheral purple/cyan fringe).
    if (u.extra.w > 0.5f) {
        float3 up = srgbToLinear(float3(baseTex.sample(linearClamp, uv + float2(0.0f, -texel.y * 5.0f)).rgb));
        float3 dn = srgbToLinear(float3(baseTex.sample(linearClamp, uv + float2(0.0f,  texel.y * 5.0f)).rgb));
        float smear = max(0.0f, max(dot(up, float3(0.33f)), dot(dn, float3(0.33f))) - 0.86f);
        lin += float3(0.85f, 0.90f, 1.0f) * smear * 0.35f;
    }

    float3 rgb = softHighlightShoulder(linearToSrgb(lin));

    // Organic log-density silver-halide grain (strongest in midtones/shadows, gentle in pure blacks/highlights).
    if (grainAmt > 0.005f) {
        float shortEdge = max(1.0f, min(float(outW), float(outH)));
        float2 grainCoord = float2(gid) * (1080.0f / shortEdge) / max(0.4f, u.finishB.y);
        float seed = u.extra.x;
        float gL = organicFilmGrain(grainCoord, seed);
        float gR = organicFilmGrain(grainCoord + float2(1.7f, 0.9f), seed + 17.0f);
        float gB = organicFilmGrain(grainCoord - float2(1.3f, 2.1f), seed + 31.0f);
        float3 dyeGrain = float3(
            gL * 0.76f + gR * 0.24f,
            gL * 0.86f + (gR + gB) * 0.07f,
            gL * 0.74f + gB * 0.26f
        );
        float lum = clamp(dot(rgb, float3(0.2126f, 0.7152f, 0.0722f)), 0.0f, 1.0f);
        float densityWeight = (0.32f + 0.68f * (4.0f * lum * (1.0f - lum)));
        float strength = grainAmt * 0.095f * densityWeight;
        rgb = clamp(rgb + dyeGrain * strength, float3(0.0f), float3(1.0f));
    }

    // Smooth radial optical vignette.
    float vigAmt = clamp(u.effectsA.x, 0.0f, 1.0f);
    if (vigAmt > 0.001f) {
        float2 d = (uv - 0.5f) * 2.0f;
        float r2 = dot(d, d);
        float falloff = clamp(1.0f - vigAmt * 0.42f * r2 * (0.65f + 0.35f * r2), 0.18f, 1.0f);
        rgb *= falloff;
    }

    // Optional live highlight clipping zebra stripes (live viewfinder only; finishB.z = threshold, 0 = off).
    if (u.finishB.z > 0.001f) {
        float zLum = dot(rgb, float3(0.2126f, 0.7152f, 0.0722f));
        if (zLum >= u.finishB.z && fract(float(gid.x + gid.y) / 12.0f) < 0.5f) {
            rgb = mix(rgb, float3(1.0f, 0.25f, 0.85f), 0.55f);
        }
    }

    // Optional Sobel Amber Focus Peaking overlay (live viewfinder only).
    if (u.effectsB.y > 0.5f) {
        float3 lumaW = float3(0.2126f, 0.7152f, 0.0722f);
        float tl = dot(float3(baseTex.sample(linearClamp, uv + float2(-texel.x, -texel.y)).rgb), lumaW);
        float tc = dot(float3(baseTex.sample(linearClamp, uv + float2(    0.0f, -texel.y)).rgb), lumaW);
        float tr = dot(float3(baseTex.sample(linearClamp, uv + float2( texel.x, -texel.y)).rgb), lumaW);
        float ml = dot(float3(baseTex.sample(linearClamp, uv + float2(-texel.x,     0.0f)).rgb), lumaW);
        float mr = dot(float3(baseTex.sample(linearClamp, uv + float2( texel.x,     0.0f)).rgb), lumaW);
        float bl = dot(float3(baseTex.sample(linearClamp, uv + float2(-texel.x,  texel.y)).rgb), lumaW);
        float bc = dot(float3(baseTex.sample(linearClamp, uv + float2(    0.0f,  texel.y)).rgb), lumaW);
        float br = dot(float3(baseTex.sample(linearClamp, uv + float2( texel.x,  texel.y)).rgb), lumaW);

        float gx = -tl - 2.0f * ml - bl + tr + 2.0f * mr + br;
        float gy = -tl - 2.0f * tc - tr + bl + 2.0f * bc + br;
        float edge = sqrt(gx * gx + gy * gy);
        float thresh = max(0.06f, u.effectsB.z);
        float peakAlpha = smoothstep(thresh, thresh * 1.9f, edge) * 0.88f;
        float3 amber = float3(1.0f, 0.62f, 0.11f);
        rgb = mix(rgb, amber, peakAlpha);
    }

    dstTex.write(half4(half3(clamp(rgb, float3(0.0f), float3(1.0f))), half(1.0h)), gid);
}
