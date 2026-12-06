#include <metal_stdlib>
using namespace metal;

struct TrouvailleStillUniforms {
    float4 u0; // (outW, outH, seed, hasLut)
    float4 u1; // frameRect in GL convention: (x, 1 - y - h, w, h)
    float4 u2; // (vignette, ca, cornerSoftness, preGrainSoften)
    float4 u3; // (detail, skinFinish, halation, bloom)
    float4 u4; // (grain, grainSize, colorGrain, mono)
    float4 u5; // (ccdMode, flashFired, flashFalloffEV, hasMask)
    float4 u6; // (leakMode, leakStrength, flareMode, flareStrength)
    float4 u7; // (lensMode, lensStrength, lutSize, 0)
    float4 u8; // (smartLocalContrast, clarity, opticalToe, proToneStrength)
    float4 u9; // strip tiling: base=(srcY0, writeY0, rows, endY), composite=(stripY0, stripSrcH, dstY0, dstY1), full=(0,0,0,0)
};

static inline float4 sampleBaseGL(
    texture2d<half, access::sample> baseTex,
    texture2d<half, access::sample> fallbackTex,
    sampler s,
    float2 glUv,
    constant TrouvailleStillUniforms& U
) {
    if (U.u9.w < 0.5f) {
        return float4(baseTex.sample(s, float2(glUv.x, 1.0f - glUv.y)));
    }
    float globalH = max(U.u0.y, 1.0f);
    float stripY0 = U.u9.x;
    float stripSrcH = max(U.u9.y, 1.0f);
    float py = (1.0f - glUv.y) * globalH;
    float localPy = py - stripY0;
    bool aboveStrip = (stripY0 > 0.5f && localPy < 0.5f);
    bool belowStrip = (stripY0 + stripSrcH < globalH - 0.5f && localPy > stripSrcH - 0.5f);
    if (aboveStrip || belowStrip) {
        return float4(fallbackTex.sample(s, float2(glUv.x, 1.0f - glUv.y)));
    }
    float texH = max(float(baseTex.get_height()), 1.0f);
    float v = clamp(localPy, 0.5f, stripSrcH - 0.5f) / texH;
    return float4(baseTex.sample(s, float2(glUv.x, v)));
}

struct StillBlurParams {
    float4 p; // (dirX, dirY, step, 0)
};

static inline float glmod(float x, float y) {
    return x - y * floor(x / y);
}

static inline float4 sampleGL(texture2d<half, access::sample> t, sampler s, float2 glUv) {
    return float4(t.sample(s, float2(glUv.x, 1.0f - glUv.y)));
}

static inline float stillv3_srgbToLinearChan(float c) {
    float ac = abs(c);
    float lin = (ac <= 0.04045f) ? (ac / 12.92f) : pow((ac + 0.055f) / 1.055f, 2.4f);
    return copysign(lin, c);
}

static inline float3 stillv3_srgbToLinear(float3 rgb) {
    return float3(
        stillv3_srgbToLinearChan(rgb.x),
        stillv3_srgbToLinearChan(rgb.y),
        stillv3_srgbToLinearChan(rgb.z)
    );
}

static inline float stillv3_linearToSrgbChan(float c) {
    float ac = max(0.0f, c);
    return (ac <= 0.0031308f) ? (ac * 12.92f) : (1.055f * pow(ac, 1.0f / 2.4f) - 0.055f);
}

static inline float3 stillv3_linearToSrgb(float3 rgb) {
    return float3(
        stillv3_linearToSrgbChan(rgb.x),
        stillv3_linearToSrgbChan(rgb.y),
        stillv3_linearToSrgbChan(rgb.z)
    );
}

static inline float3 stillv3_p3LinearToSrgbGamutMapped(float3 p3) {
    float3 srgb = float3(
        1.2249401f * p3.x - 0.2249401f * p3.y,
        -0.0420569f * p3.x + 1.0420569f * p3.y,
        -0.0196376f * p3.x - 0.0786361f * p3.y + 1.0982737f * p3.z
    );
    float y = clamp(dot(srgb, float3(0.2126f, 0.7152f, 0.0722f)), 0.0f, 1.0f);
    float minC = min(srgb.x, min(srgb.y, srgb.z));
    float maxC = max(srgb.x, max(srgb.y, srgb.z));
    float sNeg = (minC < 0.0f) ? (y / max(y - minC, 1e-5f)) : 1.0f;
    float sPos = (maxC > 1.0f) ? ((1.0f - y) / max(maxC - y, 1e-5f)) : 1.0f;
    float s = clamp(min(sNeg, sPos), 0.0f, 1.0f);
    return clamp(float3(y) + (srgb - float3(y)) * s, float3(0.0f), float3(1.0f));
}

static inline float3 stillv3_srgbLinearToP3(float3 srgb) {
    return float3(
        0.8224621f * srgb.x + 0.1775379f * srgb.y,
        0.0331941f * srgb.x + 0.9668059f * srgb.y,
        0.0170827f * srgb.x + 0.0723974f * srgb.y + 0.9105199f * srgb.z
    );
}

static inline float3 stillv3_decodeLinearUnclamped(float3 c) {
    float3 v = max(c, float3(0.0f));
    float3 base = min(v, float3(1.0f));
    float3 low = base / 12.92f;
    float3 high = pow(max((base + 0.055f) / 1.055f, float3(0.0f)), float3(2.4f));
    float3 linBase = mix(low, high, step(float3(0.04045f), base));
    float3 hdrTail = max(v - float3(1.0f), float3(0.0f)) * 2.2f;
    return linBase + hdrTail;
}

static inline float skinHueWeight(float3 rgb) {
    float lum = dot(rgb, float3(0.2126f, 0.7152f, 0.0722f));
    float midWindow = smoothstep(0.14f, 0.30f, lum) * (1.0f - smoothstep(0.72f, 0.90f, lum));
    float orderMask = step(rgb.g, rgb.r) * step(rgb.b, rgb.g);
    float rbSpread = clamp((rgb.r - rgb.b) * 3.2f, 0.0f, 1.0f);
    float gbSpread = clamp((rgb.g - rgb.b) * 4.2f, 0.0f, 1.0f);
    float rgWindow = clamp(1.0f - abs((rgb.r - rgb.g) - 0.11f) * 4.0f, 0.0f, 1.0f);
    return orderMask * rbSpread * gbSpread * rgWindow * midWindow;
}

static inline float3 applySubjectXenonFlash(float3 linearColor, float mask, float falloffEV) {
    float m = clamp(mask, 0.0f, 1.0f);
    float bg = 1.0f - m;
    float bgGain = exp2(-falloffEV * bg);
    float3 bgTint = mix(float3(1.0f), float3(0.85f, 0.97f, 1.09f), bg * 0.70f);
    float3 outLin = linearColor * bgGain * bgTint;

    float lum = dot(outLin, float3(0.2126f, 0.7152f, 0.0722f));
    float order = step(outLin.g, outLin.r) * step(outLin.b, outLin.g);
    float chromaGate = clamp((outLin.r - outLin.b) * 4.5f, 0.0f, 1.0f);
    float midSkin = smoothstep(0.06f, 0.18f, lum) * (1.0f - smoothstep(0.58f, 0.90f, lum));
    float bounce = m * order * chromaGate * midSkin;
    outLin *= float3(1.0f + 0.065f * bounce, 1.0f + 0.014f * bounce, 1.0f - 0.045f * bounce);
    return outLin;
}

static inline float3 stillv3_fetchLut(texture3d<half, access::read> lut3d, int r, int g, int b) {
    return float3(lut3d.read(uint3(uint(r), uint(g), uint(b))).rgb);
}

static inline float3 stillv3_sampleLutTetrahedral(texture3d<half, access::read> lut3d, float3 rgb, int lutSize) {
    float lastF = float(max(2, lutSize) - 1);
    float3 pos = clamp(rgb, float3(0.0f), float3(1.0f)) * lastF;
    float3 i0f = min(floor(pos), float3(lastF - 1.0f));
    float3 f = pos - i0f;
    int r0 = int(i0f.x);
    int g0 = int(i0f.y);
    int b0 = int(i0f.z);
    float3 c000 = stillv3_fetchLut(lut3d, r0, g0, b0);
    float3 c111 = stillv3_fetchLut(lut3d, r0 + 1, g0 + 1, b0 + 1);
    if (f.x >= f.y) {
        if (f.y >= f.z) {
            float3 c100 = stillv3_fetchLut(lut3d, r0 + 1, g0, b0);
            float3 c110 = stillv3_fetchLut(lut3d, r0 + 1, g0 + 1, b0);
            return (1.0f - f.x) * c000 + (f.x - f.y) * c100 + (f.y - f.z) * c110 + f.z * c111;
        } else if (f.x >= f.z) {
            float3 c100 = stillv3_fetchLut(lut3d, r0 + 1, g0, b0);
            float3 c101 = stillv3_fetchLut(lut3d, r0 + 1, g0, b0 + 1);
            return (1.0f - f.x) * c000 + (f.x - f.z) * c100 + (f.z - f.y) * c101 + f.y * c111;
        } else {
            float3 c001 = stillv3_fetchLut(lut3d, r0, g0, b0 + 1);
            float3 c101 = stillv3_fetchLut(lut3d, r0 + 1, g0, b0 + 1);
            return (1.0f - f.z) * c000 + (f.z - f.x) * c001 + (f.x - f.y) * c101 + f.y * c111;
        }
    } else if (f.z > f.y) {
        float3 c001 = stillv3_fetchLut(lut3d, r0, g0, b0 + 1);
        float3 c011 = stillv3_fetchLut(lut3d, r0, g0 + 1, b0 + 1);
        return (1.0f - f.z) * c000 + (f.z - f.y) * c001 + (f.y - f.x) * c011 + f.x * c111;
    } else if (f.z > f.x) {
        float3 c010 = stillv3_fetchLut(lut3d, r0, g0 + 1, b0);
        float3 c011 = stillv3_fetchLut(lut3d, r0, g0 + 1, b0 + 1);
        return (1.0f - f.y) * c000 + (f.y - f.z) * c010 + (f.z - f.x) * c011 + f.x * c111;
    } else {
        float3 c010 = stillv3_fetchLut(lut3d, r0, g0 + 1, b0);
        float3 c110 = stillv3_fetchLut(lut3d, r0 + 1, g0 + 1, b0);
        return (1.0f - f.y) * c000 + (f.y - f.x) * c010 + (f.x - f.z) * c110 + f.z * c111;
    }
}

// MARK: - Pass 0: Coarse 1/10-Res Log2-Luminance Extractor (for Smart Local Contrast + Clarity)
kernel void stillv3_luma_extract(
    texture2d<half, access::sample> srcTex [[texture(0)]],
    texture2d<half, access::write> dstTex [[texture(1)]],
    uint2 gid [[thread_position_in_grid]]
) {
    uint outW = dstTex.get_width();
    uint outH = dstTex.get_height();
    if (gid.x >= outW || gid.y >= outH) return;

    constexpr sampler linearClamp(coord::normalized, address::clamp_to_edge, filter::linear);
    float2 glUv = float2((float(gid.x) + 0.5f) / float(outW), 1.0f - (float(gid.y) + 0.5f) / float(outH));
    float3 src = clamp(sampleGL(srcTex, linearClamp, glUv).rgb, float3(0.0f), float3(1.0f));
    float3 lin = max(stillv3_srgbToLinear(src), float3(0.0f));
    float lum = max(dot(lin, float3(0.2126f, 0.7152f, 0.0722f)), 1e-4f);
    float enc = clamp((log2(lum) + 13.5f) / 14.0f, 0.0f, 1.0f);
    // R,G = log2-luma moments (SmartLocalContrast/Clarity); B,A = linear luma moments E[I], E[I^2] (Guided Filter)
    dstTex.write(half4(half(enc), half(enc * enc), half(lum), half(lum * lum)), gid);
}

// MARK: - Pass 1: Still V3 Base (Local Contrast/Clarity + Xenon flash mask + Tetrahedral 3D LUT + Skin Protect)
kernel void stillv3_base(
    texture2d<half, access::sample> srcTex [[texture(0)]],
    texture3d<half, access::read> lutTex [[texture(1)]],
    texture2d<half, access::sample> maskTex [[texture(2)]],
    texture2d<half, access::write> dstTex [[texture(3)]],
    texture2d<half, access::sample> lumaBlurTex [[texture(4)]],
    constant TrouvailleStillUniforms& U [[buffer(0)]],
    uint2 gid [[thread_position_in_grid]]
) {
    uint outW;
    float globalH;
    float globalY;
    uint2 writeCoord;
    if (U.u9.w > 0.5f) {
        outW = uint(U.u0.x + 0.5f);
        uint rows = uint(U.u9.z + 0.5f);
        if (gid.x >= outW || gid.y >= rows) return;
        globalH = max(U.u0.y, 1.0f);
        globalY = U.u9.x + float(gid.y);
        writeCoord = uint2(gid.x, uint(U.u9.y + 0.5f) + gid.y);
    } else {
        outW = dstTex.get_width();
        uint outH = dstTex.get_height();
        if (gid.x >= outW || gid.y >= outH) return;
        globalH = float(outH);
        globalY = float(gid.y);
        writeCoord = gid;
    }

    constexpr sampler linearClamp(coord::normalized, address::clamp_to_edge, filter::linear);
    float2 glUv = float2((float(gid.x) + 0.5f) / float(outW), 1.0f - (globalY + 0.5f) / globalH);

    float3 src = clamp(sampleGL(srcTex, linearClamp, glUv).rgb, float3(0.0f), float3(1.0f));
    float hasLut = U.u0.w;
    float flashFired = U.u5.y;
    float flashFalloffEV = U.u5.z;
    float hasMask = U.u5.w;
    int lutSize = int(U.u7.z + 0.5f);
    float smartLocalContrast = U.u8.x;
    float clarity = U.u8.y;
    float opticalToe = U.u8.z;
    float proToneStrength = U.u8.w;

    float mask = hasMask > 0.5f ? clamp(sampleGL(maskTex, linearClamp, glUv).r, 0.0f, 1.0f) : 0.0f;

    float3 workRgb = src;
    bool needsLocal = (smartLocalContrast > 0.001f || clarity > 0.001f);
    bool needsProTone = (proToneStrength > 0.001f);
    bool needsXenon = (flashFired > 0.5f && hasMask > 0.5f);
    if (needsLocal || needsProTone || needsXenon) {
        float3 lin = max(stillv3_srgbToLinear(workRgb), float3(0.0f));
        float4 lumaStats = (needsLocal || needsProTone)
            ? sampleGL(lumaBlurTex, linearClamp, glUv)
            : float4(0.0f);
        if (needsLocal) {
            float lum = max(dot(lin, float3(0.2126f, 0.7152f, 0.0722f)), 1e-5f);
            float logL = log2(lum);
            float encBlur = lumaStats.r;
            float blurLogL = encBlur * 14.0f - 13.5f;
            float detailLog = clamp(logL - blurLogL, -0.75f, 0.75f);
            float localGain = 0.0f;
            if (smartLocalContrast > 0.001f) {
                float shW = 1.0f - smoothstep(-6.4f, -1.5f, logL);
                localGain += detailLog * smartLocalContrast * shW;
            }
            if (clarity > 0.001f) {
                float midW = smoothstep(-8.0f, -4.0f, logL) * (1.0f - smoothstep(-1.2f, 0.0f, logL));
                localGain += detailLog * clarity * midW;
            }
            lin = max(lin * exp2(localGain), float3(0.0f));
        }
        if (needsProTone) {
            // He-Sun-Tang Edge-Aware Guided Filter local tone mapping (zero halo on backlight silhouettes)
            float lum = max(dot(lin, float3(0.2126f, 0.7152f, 0.0722f)), 1e-5f);
            float meanI = clamp(lumaStats.b, 1e-5f, 1.0f);
            float varI = max(0.0f, lumaStats.a - meanI * meanI);
            float a = varI / (varI + 0.018f);
            float guidedBase = a * lum + (1.0f - a) * meanI;
            float midGate = smoothstep(0.025f, 0.14f, lum) * (1.0f - smoothstep(0.75f, 0.96f, lum));
            float detailScale = clamp(1.0f + ((lum - guidedBase) / max(lum, 0.06f)) * 0.22f * proToneStrength * midGate, 0.85f, 1.22f);
            lin = max(lin * detailScale, float3(0.0f));

            // Chroma-preserving AgX highlight roll-off above 0.82 linear
            float peak = max(lin.r, max(lin.g, lin.b));
            if (peak > 0.82f) {
                float excess = peak - 0.82f;
                float rolledPeak = 0.82f + excess / (1.0f + excess * (1.25f * proToneStrength));
                float3 compressed = lin * (rolledPeak / max(peak, 1e-5f));
                float desatT = smoothstep(0.82f, 1.35f, peak) * 0.24f * proToneStrength;
                float cLum = dot(compressed, float3(0.2126f, 0.7152f, 0.0722f));
                lin = mix(compressed, float3(cLum), desatT);
            }
        }
        if (needsXenon) {
            lin = applySubjectXenonFlash(lin, mask, flashFalloffEV);
        }
        workRgb = clamp(stillv3_linearToSrgb(lin), float3(0.0f), float3(1.0f));
    }

    float3 graded = workRgb;
    if (hasLut > 0.5f) {
        if (U.u7.w > 0.5f) {
            float3 srgbIn = stillv3_linearToSrgb(stillv3_p3LinearToSrgbGamutMapped(stillv3_srgbToLinear(workRgb)));
            float3 srgbOut = stillv3_sampleLutTetrahedral(lutTex, srgbIn, lutSize);
            graded = clamp(stillv3_linearToSrgb(max(stillv3_srgbLinearToP3(stillv3_srgbToLinear(srgbOut)), float3(0.0f))), float3(0.0f), float3(1.0f));
        } else {
            graded = stillv3_sampleLutTetrahedral(lutTex, workRgb, lutSize);
        }
    }

    // Filmic Optical Shadow Toe: smooth logarithmic floor strictly below linear 0.035 (prevents black crush)
    if (opticalToe > 0.001f) {
        float3 gLin = max(stillv3_srgbToLinear(graded), float3(0.0f));
        float gLum = dot(gLin, float3(0.2126f, 0.7152f, 0.0722f));
        if (gLum < 0.035f) {
            float t = (0.035f - gLum) / 0.035f;
            float lift = t * t * 0.0085f * clamp(opticalToe, 0.0f, 1.0f);
            float chromaKeep = smoothstep(0.0005f, 0.008f, gLum);
            float3 scaled = gLin * ((gLum + lift) / max(gLum, 1e-4f));
            gLin = mix(gLin + float3(lift), scaled, chromaKeep);
            graded = clamp(stillv3_linearToSrgb(gLin), float3(0.0f), float3(1.0f));
        }
    }

    float skinW = 0.0f;
    if (hasMask > 0.5f) {
        skinW = mask * skinHueWeight(src);
        if (skinW > 0.001f) {
            float gLum = dot(graded, float3(0.2126f, 0.7152f, 0.0722f));
            float sLum = max(dot(src, float3(0.2126f, 0.7152f, 0.0722f)), 0.001f);
            float3 preserved = clamp(src * (gLum / sLum), float3(0.0f), float3(1.0f));
            graded = mix(graded, preserved, 0.35f * skinW);
        }
    }

    dstTex.write(half4(half3(max(graded, float3(0.0f))), half(clamp(skinW, 0.0f, 1.0f))), writeCoord);
}

// MARK: - Pass 2: Quarter-Res Unclamped Highlight Extraction (RGB = bloom, A = red-weighted halation)
kernel void stillv3_extract(
    texture2d<half, access::sample> baseTex [[texture(0)]],
    texture2d<half, access::write> dstTex [[texture(1)]],
    uint2 gid [[thread_position_in_grid]]
) {
    uint outW = dstTex.get_width();
    uint outH = dstTex.get_height();
    if (gid.x >= outW || gid.y >= outH) return;

    constexpr sampler linearClamp(coord::normalized, address::clamp_to_edge, filter::linear);
    float2 glUv = float2((float(gid.x) + 0.5f) / float(outW), 1.0f - (float(gid.y) + 0.5f) / float(outH));

    float3 c = max(sampleGL(baseTex, linearClamp, glUv).rgb, float3(0.0f));
    float3 lin = stillv3_decodeLinearUnclamped(c);
    float luma = dot(lin, float3(0.2126f, 0.7152f, 0.0722f));
    float peak = max(lin.r, max(lin.g, lin.b));

    float bloomSignal = max(luma, peak * 0.88f);
    float bloomKnee = smoothstep(0.40f, 0.96f, bloomSignal) + max(0.0f, bloomSignal - 0.96f) * 0.75f;
    float3 bloomColor = min(c, float3(2.5f)) * pow(max(bloomKnee, 0.0f), 1.32f);

    float redWeighted = dot(max(lin, float3(0.0f)), float3(0.62f, 0.28f, 0.10f));
    float redEmitter = max(lin.r - max(lin.g, lin.b) * 0.65f, 0.0f);
    float halSignal = max(redWeighted, lin.r * 0.82f + redEmitter * 0.28f);
    float hdrExcess = max(0.0f, redWeighted - 1.0f) * 0.85f;
    float halKnee = smoothstep(0.60f, 0.98f, halSignal);
    float halEnergy = halKnee * halKnee + hdrExcess;

    dstTex.write(half4(half3(bloomColor), half(halEnergy)), gid);
}

// MARK: - Pass 3 / 4 / 4b: Separable 9-Tap Gaussian Blur (matching BLUR_PASS_FRAG)
kernel void stillv3_blur(
    texture2d<half, access::sample> srcTex [[texture(0)]],
    texture2d<half, access::write> dstTex [[texture(1)]],
    constant StillBlurParams& B [[buffer(1)]],
    uint2 gid [[thread_position_in_grid]]
) {
    uint outW = dstTex.get_width();
    uint outH = dstTex.get_height();
    if (gid.x >= outW || gid.y >= outH) return;

    constexpr sampler linearClamp(coord::normalized, address::clamp_to_edge, filter::linear);
    float2 glUv = float2((float(gid.x) + 0.5f) / float(outW), 1.0f - (float(gid.y) + 0.5f) / float(outH));
    float2 dir = B.p.xy * B.p.z;

    float4 sum = sampleGL(srcTex, linearClamp, glUv) * 0.2270270270f;
    sum += sampleGL(srcTex, linearClamp, clamp(glUv + dir * 1.3846153846f, float2(0.0f), float2(1.0f))) * 0.3162162162f;
    sum += sampleGL(srcTex, linearClamp, clamp(glUv - dir * 1.3846153846f, float2(0.0f), float2(1.0f))) * 0.3162162162f;
    sum += sampleGL(srcTex, linearClamp, clamp(glUv + dir * 3.2307692308f, float2(0.0f), float2(1.0f))) * 0.0702702703f;
    sum += sampleGL(srcTex, linearClamp, clamp(glUv - dir * 3.2307692308f, float2(0.0f), float2(1.0f))) * 0.0702702703f;

    dstTex.write(half4(sum), gid);
}

// MARK: - Organic Multi-Scale Log-Density Silver-Halide Film Grain & CCD Readout Noise
static inline float3 stillv3_hash33(float3 p3) {
    p3 = fract(p3 * float3(0.1031f, 0.1030f, 0.0973f));
    p3 += dot(p3, p3.yxz + 33.33f);
    return fract((p3.xxy + p3.yxx) * p3.zyx);
}

static inline float stillv3_valueNoise3D(float3 p) {
    float3 i = floor(p);
    float3 f = fract(p);
    f = f * f * (3.0f - 2.0f * f);

    float n000 = stillv3_hash33(i + float3(0.0f, 0.0f, 0.0f)).x;
    float n100 = stillv3_hash33(i + float3(1.0f, 0.0f, 0.0f)).x;
    float n010 = stillv3_hash33(i + float3(0.0f, 1.0f, 0.0f)).x;
    float n110 = stillv3_hash33(i + float3(1.0f, 1.0f, 0.0f)).x;
    float n001 = stillv3_hash33(i + float3(0.0f, 0.0f, 1.0f)).x;
    float n101 = stillv3_hash33(i + float3(1.0f, 0.0f, 1.0f)).x;
    float n011 = stillv3_hash33(i + float3(0.0f, 1.0f, 1.0f)).x;
    float n111 = stillv3_hash33(i + float3(1.0f, 1.0f, 1.0f)).x;

    float nx00 = mix(n000, n100, f.x);
    float nx10 = mix(n010, n110, f.x);
    float nx01 = mix(n001, n101, f.x);
    float nx11 = mix(n011, n111, f.x);

    float nxy0 = mix(nx00, nx10, f.y);
    float nxy1 = mix(nx01, nx11, f.y);
    return mix(nxy0, nxy1, f.z) * 2.0f - 1.0f;
}

static inline float3 applyOrganicFilmGrain(
    float3 color,
    float2 uv,
    float2 resolution,
    float intensity,
    float grainSize,
    float colorGrainRatio,
    float seed
) {
    if (intensity <= 0.001f) return color;
    float scale = max(0.50f, grainSize);
    float shortEdge = max(1.0f, min(resolution.x, resolution.y));
    float2 p = (uv * resolution / shortEdge) * (900.0f / scale);

    float2x2 rotA = float2x2(float2(0.80f, 0.60f), float2(-0.60f, 0.80f));
    float2x2 rotB = float2x2(float2(0.54f, -0.84f), float2(0.84f, 0.54f));
    float z = glmod(seed, 997.0f) * 0.37f;

    float halide = stillv3_valueNoise3D(float3(rotA * p * 2.15f, z + 5.0f));
    float fine = stillv3_valueNoise3D(float3(p, z));
    float coarse = stillv3_valueNoise3D(float3(rotB * p * 0.46f + float2(17.3f, 9.1f), z + 11.7f));
    float clumpMod = 0.82f + 0.36f * abs(coarse);
    float lumaGrain = (halide * 0.44f + fine * 0.34f + coarse * 0.22f) * clumpMod;

    float3 grain = float3(lumaGrain);
    if (colorGrainRatio > 0.001f) {
        float2 pc = rotA * p * 0.74f;
        float rChroma = stillv3_valueNoise3D(float3(pc + float2(31.7f, 5.4f), z + 3.1f));
        float gChroma = stillv3_valueNoise3D(float3(pc + float2(12.2f, 41.9f), z + 7.3f));
        float bChroma = stillv3_valueNoise3D(float3(pc + float2(53.1f, 22.8f), z + 13.9f));
        float3 dyeCloud = float3(rChroma, gChroma, bChroma);
        grain = mix(float3(lumaGrain), dyeCloud, clamp(colorGrainRatio, 0.0f, 0.45f));
    }

    float luma = dot(color, float3(0.2126f, 0.7152f, 0.0722f));
    float mid = clamp(4.0f * luma * (1.0f - luma), 0.0f, 1.0f);
    float shadowBias = 1.0f + 0.16f * (1.0f - smoothstep(0.10f, 0.55f, luma));
    float w = (0.14f + 0.86f * pow(mid, 0.78f)) * shadowBias;
    float amp = intensity * 0.3800f * w;

    float3 densityMod = color * (float3(1.0f) + grain * amp * 1.45f);
    float3 additive = color + grain * amp;
    float3 outCol = mix(additive, densityMod, smoothstep(0.06f, 0.40f, luma) * 0.52f);
    return clamp(outCol, float3(0.0f), float3(1.0f));
}

static inline float3 applyCcdSensorNoise(
    float3 color,
    float2 uv,
    float2 resolution,
    float intensity,
    float seed
) {
    if (intensity <= 0.001f) return color;
    float shortEdge = max(1.0f, min(resolution.x, resolution.y));
    float2 cell = floor((uv * resolution / shortEdge) * 1120.0f);
    float z = glmod(seed, 997.0f) * 0.41f;
    float3 rnd = stillv3_hash33(float3(cell, z)) * 2.0f - 1.0f;
    float lumaN = dot(rnd, float3(0.30f, 0.55f, 0.15f));
    float3 ccdNoise = mix(float3(lumaN), rnd * float3(1.08f, 0.82f, 1.24f), 0.48f);
    float luma = dot(color, float3(0.2126f, 0.7152f, 0.0722f));
    float shadowWeight = 0.42f + 0.58f * (1.0f - smoothstep(0.08f, 0.78f, luma));
    float amp = intensity * 0.14f * shadowWeight;
    return clamp(color + ccdNoise * amp, float3(0.0f), float3(1.0f));
}

// MARK: - GPU Optical Effects (Light Leaks, Optical Flares, Lenses, Gels & Dust)
static inline float stillv3_hash21(float2 p) {
    p = fract(p * float2(123.34f, 456.21f));
    p += dot(p, p + 45.32f);
    return fract(p.x * p.y);
}

static inline float stillv3_vnoise2(float2 p) {
    float2 i = floor(p);
    float2 f = fract(p);
    f = f * f * (3.0f - 2.0f * f);
    float a = stillv3_hash21(i);
    float b = stillv3_hash21(i + float2(1.0f, 0.0f));
    float c = stillv3_hash21(i + float2(0.0f, 1.0f));
    float d = stillv3_hash21(i + float2(1.0f, 1.0f));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

static inline float stillv3_fbm3(float2 p) {
    float v = 0.0f;
    float a = 0.55f;
    float2x2 rot = float2x2(float2(0.80f, 0.60f), float2(-0.60f, 0.80f));
    for (int i = 0; i < 3; i++) {
        v += a * stillv3_vnoise2(p);
        p = rot * p * 2.03f + float2(7.1f, 3.7f);
        a *= 0.48f;
    }
    return v;
}

static inline float3 stillv3_hsv2rgb(float3 c) {
    float3 p = abs(fract(c.xxx + float3(1.0f, 2.0f / 3.0f, 1.0f / 3.0f)) * 6.0f - 3.0f);
    return c.z * mix(float3(1.0f), clamp(p - float3(1.0f), float3(0.0f), float3(1.0f)), c.y);
}

static inline float2 stillv3_flareSource(float seed) {
    float sx = mix(0.22f, 0.78f, step(0.5f, fract(seed * 0.137f)));
    float sy = 0.86f - 0.08f * fract(seed * 0.071f);
    return float2(sx, sy);
}

static inline float3 stillv3_proceduralGhostDisc(float2 uv, float2 pos, float2 aspect, float rad, float3 tint) {
    float gd = length((uv - pos) * aspect);
    float body = 1.0f - smoothstep(rad * 0.45f, rad, gd);
    float rimT = (gd - rad * 0.84f) / max(rad * 0.18f, 0.004f);
    float rim = exp(-(rimT * rimT));
    return tint * (body * 0.10f + rim * 0.06f);
}

static inline float3 stillv3_proceduralGhostChain(float2 uv, float2 src, float2 aspect) {
    float2 inv = float2(1.0f) - src;
    float3 g = float3(0.0f);
    g += stillv3_proceduralGhostDisc(uv, mix(src, inv, 0.35f), aspect, 0.026f, float3(0.48f, 0.88f, 1.0f));
    g += stillv3_proceduralGhostDisc(uv, mix(src, inv, 0.70f), aspect, 0.044f, float3(1.0f, 0.76f, 0.54f));
    g += stillv3_proceduralGhostDisc(uv, mix(src, inv, 1.05f), aspect, 0.034f, float3(0.54f, 0.94f, 0.72f));
    g += stillv3_proceduralGhostDisc(uv, mix(src, inv, 1.40f), aspect, 0.058f, float3(0.58f, 0.84f, 1.0f));
    return g;
}

static inline float3 applyGpuLightLeak(float3 color, float2 uv, int leakMode, float strength, float seed) {
    if (leakMode <= 0 || strength <= 0.001f) return color;
    float s = glmod(seed, 97.0f) * 0.13f;
    float2 warp = float2(
        stillv3_fbm3(uv * 2.6f + float2(s, s * 0.7f)),
        stillv3_fbm3(uv * 2.6f + float2(s * 1.4f + 4.2f, -s + 1.9f))
    );
    float2 wuv = uv + (warp - 0.5f) * 0.18f;

    float field = 0.0f;
    float3 deepTint = float3(0.92f, 0.24f, 0.07f);
    float3 coreTint = float3(1.0f, 0.86f, 0.62f);

    if (leakMode == 1) {
        float edge = 1.0f - smoothstep(0.0f, 0.42f, wuv.x);
        float ribbon = smoothstep(0.05f, 0.55f, stillv3_fbm3(float2(wuv.y * 3.1f + s, wuv.x * 2.2f)));
        field = edge * edge * (0.55f + 0.65f * ribbon);
    } else if (leakMode == 2) {
        float d = length((wuv - float2(0.88f, 0.88f)) * float2(1.15f, 0.85f));
        field = (1.0f - smoothstep(0.02f, 0.62f, d)) * (0.65f + 0.55f * warp.x);
        deepTint = float3(0.82f, 0.18f, 0.34f);
        coreTint = float3(1.0f, 0.76f, 0.70f);
    } else if (leakMode == 3) {
        float edge = 1.0f - smoothstep(0.0f, 0.44f, 1.0f - wuv.x);
        field = edge * edge * (0.62f + 0.65f * warp.y);
        deepTint = float3(0.06f, 0.22f, 0.78f);
        coreTint = float3(0.62f, 0.82f, 1.0f);
    } else if (leakMode == 4) {
        float edge = 1.0f - smoothstep(0.0f, 0.44f, 1.0f - wuv.y);
        field = edge * (0.45f + 0.55f * warp.x) * 0.78f;
        deepTint = float3(0.76f, 0.56f, 0.40f);
        coreTint = float3(1.0f, 0.92f, 0.80f);
    } else if (leakMode == 5) {
        float diag = wuv.x * 0.72f + wuv.y * 0.68f;
        float beam = (1.0f - smoothstep(0.05f, 0.68f, diag)) * smoothstep(0.0f, 0.35f, 1.0f - abs(wuv.x - wuv.y * 1.15f));
        field = beam * (0.65f + 0.45f * warp.x);
        deepTint = float3(0.95f, 0.62f, 0.28f);
        coreTint = float3(1.0f, 0.93f, 0.76f);
    } else if (leakMode == 6) {
        float leftF = (1.0f - smoothstep(0.0f, 0.36f, wuv.x)) * (0.6f + 0.5f * warp.x);
        float rightF = (1.0f - smoothstep(0.0f, 0.34f, 1.0f - wuv.x)) * (0.6f + 0.5f * warp.y);
        float3 warmE = mix(float3(0.88f, 0.24f, 0.12f), float3(1.0f, 0.78f, 0.52f), leftF) * leftF;
        float3 coolE = mix(float3(0.10f, 0.44f, 0.54f), float3(0.58f, 0.88f, 0.92f), rightF) * rightF;
        float3 leak = (warmE + coolE) * strength * 0.78f;
        return float3(1.0f) - (float3(1.0f) - color) * (float3(1.0f) - clamp(leak, float3(0.0f), float3(0.92f)));
    } else if (leakMode == 7) {
        float cx = 0.54f + (warp.y - 0.5f) * 0.07f;
        float band = 1.0f - smoothstep(0.0f, 0.20f, abs(wuv.x - cx));
        float vertical = 0.55f + 0.45f * stillv3_fbm3(float2(wuv.y * 4.2f + s, wuv.x * 3.0f));
        field = band * band * vertical * 1.15f;
        deepTint = float3(0.94f, 0.26f, 0.08f);
        coreTint = float3(1.0f, 0.90f, 0.68f);
    } else if (leakMode == 8) {
        float d = length((wuv - float2(0.68f, 1.04f)) * float2(0.9f, 1.25f));
        field = (1.0f - smoothstep(0.02f, 0.68f, d)) * (0.7f + 0.45f * warp.y);
        deepTint = float3(0.96f, 0.42f, 0.10f);
        coreTint = float3(1.0f, 0.94f, 0.78f);
    } else if (leakMode == 9) {
        float edge = 1.0f - smoothstep(0.0f, 0.48f, 1.0f - wuv.x);
        float flare = stillv3_fbm3(float2(wuv.y * 3.8f + s, wuv.x * 2.5f));
        field = edge * edge * (0.62f + 0.68f * flare) * 1.2f;
        deepTint = float3(0.88f, 0.14f, 0.07f);
        coreTint = float3(1.0f, 0.84f, 0.56f);
    } else if (leakMode == 10) {
        float edge = 1.0f - smoothstep(0.0f, 0.28f, 1.0f - wuv.x);
        float rhythm = 0.58f + 0.42f * sin(wuv.y * 34.0f + warp.x * 2.5f);
        field = edge * edge * rhythm * (0.65f + 0.45f * warp.y);
        deepTint = float3(0.86f, 0.18f, 0.16f);
        coreTint = float3(1.0f, 0.74f, 0.44f);
    } else if (leakMode == 11) {
        float t = dot(wuv, normalize(float2(0.8f, 0.6f)));
        float bt = (t - 0.28f) / 0.22f;
        float band = exp(-(bt * bt)) * (0.58f + 0.52f * stillv3_fbm3(wuv * 3.4f + float2(s, -s)));
        float3 rainbow = stillv3_hsv2rgb(float3(fract(t * 1.6f + s * 0.1f), 0.75f, 1.0f));
        float3 leak = clamp(rainbow * band * strength * 0.95f, float3(0.0f), float3(0.92f));
        return float3(1.0f) - (float3(1.0f) - color) * (float3(1.0f) - leak);
    } else if (leakMode == 12) {
        float d = length((wuv - float2(0.14f, 0.92f)) * float2(1.05f, 0.90f));
        field = (1.0f - smoothstep(0.02f, 0.68f, d)) * (0.65f + 0.55f * warp.x);
        deepTint = float3(0.10f, 0.52f, 0.30f);
        coreTint = float3(0.72f, 0.96f, 0.80f);
    } else if (leakMode == 13) {
        float edge = 1.0f - smoothstep(0.0f, 0.48f, wuv.x);
        float flare = stillv3_fbm3(float2(wuv.y * 3.8f + s, wuv.x * 2.5f));
        field = edge * edge * (0.62f + 0.68f * flare) * 1.2f;
        deepTint = float3(0.42f, 0.10f, 0.78f);
        coreTint = float3(0.96f, 0.78f, 1.0f);
    } else if (leakMode == 14) {
        float topF = (1.0f - smoothstep(0.0f, 0.14f, abs(wuv.y - 0.12f))) * (0.60f + 0.50f * warp.x);
        float botF = (1.0f - smoothstep(0.0f, 0.14f, abs(wuv.y - 0.88f))) * (0.60f + 0.50f * warp.y);
        float3 warmS = mix(float3(0.96f, 0.48f, 0.12f), float3(1.0f, 0.90f, 0.68f), topF) * topF;
        float3 coolS = mix(float3(0.14f, 0.56f, 0.86f), float3(0.72f, 0.94f, 1.0f), botF) * botF;
        float3 leak = clamp((warmS + coolS) * strength * 0.92f, float3(0.0f), float3(0.92f));
        return float3(1.0f) - (float3(1.0f) - color) * (float3(1.0f) - leak);
    }

    float e = clamp(field * strength, 0.0f, 1.35f);
    float3 spectral = float3(
        smoothstep(0.02f, 0.85f, e),
        smoothstep(0.18f, 1.05f, e),
        smoothstep(0.45f, 1.28f, e)
    );
    float3 leakCol = mix(deepTint * spectral.r, coreTint, spectral.b * 0.75f + spectral.g * 0.25f) * min(1.0f, e * 0.92f);

    float3 screened = float3(1.0f) - (float3(1.0f) - color) * (float3(1.0f) - clamp(leakCol, float3(0.0f), float3(0.94f)));
    return mix(color, screened, clamp(strength * 0.95f, 0.0f, 1.0f));
}

static inline float3 computeGpuOpticalFlare(
    texture2d<half, access::sample> halTex,
    texture2d<half, access::sample> bloomTex,
    sampler s,
    float2 uv,
    int flareMode,
    float strength,
    float seed,
    float2 res
) {
    if (flareMode <= 0 || strength <= 0.001f) return float3(0.0f);
    float4 h = sampleGL(halTex, s, uv);
    float4 b = sampleGL(bloomTex, s, uv);
    float2 aspect = float2(res.x / max(res.y, 1.0f), 1.0f);
    float2 src = stillv3_flareSource(seed);
    float d = length((uv - src) * aspect);

    if (flareMode == 1) {
        float3 wide = (
            sampleGL(bloomTex, s, clamp(uv + float2(0.032f, 0.024f), float2(0.0f), float2(1.0f))).rgb +
            sampleGL(bloomTex, s, clamp(uv - float2(0.032f, 0.024f), float2(0.0f), float2(1.0f))).rgb +
            sampleGL(bloomTex, s, clamp(uv + float2(-0.032f, 0.024f), float2(0.0f), float2(1.0f))).rgb +
            sampleGL(bloomTex, s, clamp(uv - float2(-0.032f, 0.024f), float2(0.0f), float2(1.0f))).rgb
        ) * 0.25f;
        float3 mist = mix(b.rgb, wide, 0.48f) * 1.18f + h.rgb * 0.34f;
        return mist * float3(1.04f, 0.99f, 0.93f) * strength * 0.92f;
    } else if (flareMode == 2) {
        float coreE = max(h.a * 1.15f, dot(h.rgb, float3(0.55f, 0.30f, 0.15f)) * 0.72f);
        float tailE = max(b.a * 1.25f, dot(b.rgb, float3(0.55f, 0.30f, 0.15f)) * 0.85f);
        float3 coreCol = float3(1.0f, 0.34f, 0.09f) * coreE * 0.78f;
        float3 tailCol = float3(0.98f, 0.14f, 0.05f) * tailE * 0.95f;
        return (coreCol + tailCol) * strength;
    } else if (flareMode == 3) {
        float3 wide = (
            sampleGL(bloomTex, s, clamp(uv + float2(0.040f, 0.030f), float2(0.0f), float2(1.0f))).rgb +
            sampleGL(bloomTex, s, clamp(uv - float2(0.040f, 0.030f), float2(0.0f), float2(1.0f))).rgb +
            sampleGL(bloomTex, s, clamp(uv + float2(-0.040f, 0.030f), float2(0.0f), float2(1.0f))).rgb +
            sampleGL(bloomTex, s, clamp(uv - float2(-0.040f, 0.030f), float2(0.0f), float2(1.0f))).rgb
        ) * 0.25f;
        return mix(b.rgb, wide, 0.62f) * float3(1.02f, 0.98f, 0.94f) * strength * 1.12f;
    } else if (flareMode == 4) {
        float3 sunBurst = (exp(-d * d * 26.0f) * 0.82f + exp(-d * 5.8f) * 0.22f) * float3(1.0f, 0.92f, 0.78f);
        float3 ghosts = stillv3_proceduralGhostChain(uv, src, aspect);
        float2 ghostUv = float2(1.0f) - uv;
        float3 sceneGhost = sampleGL(bloomTex, s, mix(uv, ghostUv, 0.65f)).rgb * float3(1.0f, 0.82f, 0.56f);
        float3 sceneVeil = b.rgb * float3(1.05f, 0.88f, 0.66f) * 0.65f + sceneGhost * 0.24f;
        return (sunBurst + ghosts + sceneVeil) * strength;
    } else if (flareMode == 5 || flareMode == 6) {
        float2 inv = float2(1.0f) - uv;
        float2 g1 = mix(float2(0.5f), inv, 0.52f);
        float2 g2 = mix(float2(0.5f), inv, 0.92f);
        float2 g3 = mix(float2(0.5f), inv, 1.30f);
        float edgeMask = 1.0f - smoothstep(0.06f, 0.78f, length(uv - 0.5f));
        float3 c1 = sampleGL(bloomTex, s, clamp(g1, float2(0.0f), float2(1.0f))).rgb;
        float3 c2 = sampleGL(bloomTex, s, clamp(g2, float2(0.0f), float2(1.0f))).rgb;
        float3 c3 = sampleGL(bloomTex, s, clamp(g3, float2(0.0f), float2(1.0f))).rgb;
        if (flareMode == 6) {
            float3 prism = float3(
                sampleGL(bloomTex, s, clamp(g2 + float2(0.016f, 0.0f), float2(0.0f), float2(1.0f))).r,
                c2.g,
                sampleGL(bloomTex, s, clamp(g2 - float2(0.016f, 0.0f), float2(0.0f), float2(1.0f))).b
            );
            return (c1 * float3(0.72f, 0.88f, 1.0f) * 0.58f + prism * 0.72f + c3 * float3(1.0f, 0.72f, 0.58f) * 0.42f + b.rgb * 0.28f) * edgeMask * strength;
        }
        float3 sceneGhosts = (
            c1 * float3(1.0f, 0.80f, 0.54f) * 0.64f +
            c2 * float3(0.52f, 0.88f, 0.84f) * 0.58f +
            c3 * float3(0.94f, 0.58f, 0.76f) * 0.44f +
            b.rgb * float3(0.96f, 0.90f, 0.84f) * 0.24f
        ) * edgeMask;
        float3 procGhosts = stillv3_proceduralGhostChain(uv, src, aspect) * 0.78f;
        return (sceneGhosts + procGhosts) * strength;
    } else if (flareMode == 7 || flareMode == 8 || flareMode == 10) {
        float2 axis = flareMode == 10 ? float2(0.96f, -0.26f) : float2(1.0f, 0.0f);
        float3 streak = float3(0.0f);
        for (int i = -6; i <= 6; i++) {
            float fi = float(i);
            float w = exp(-abs(fi) * 0.24f);
            float2 suv = clamp(uv + axis * fi * 0.042f, float2(0.0f), float2(1.0f));
            float3 sh = sampleGL(halTex, s, suv).rgb;
            float3 sb = sampleGL(bloomTex, s, suv).rgb;
            float peakS = max(sh.r, max(sh.g, sh.b));
            float gate = smoothstep(0.18f, 0.72f, peakS);
            streak += (sh * (0.75f + 0.55f * gate) + sb * 0.45f) * w;
        }
        streak *= 0.145f;
        float3 tint = flareMode == 7
            ? float3(0.46f, 0.76f, 1.0f)
            : flareMode == 8
                ? float3(1.0f, 0.76f, 0.44f)
                : float3(1.0f, 0.54f, 0.28f);
        float3 core = h.rgb * float3(0.88f, 0.95f, 1.0f) * 0.24f;
        return (streak * tint + core + b.rgb * tint * 0.26f) * strength;
    } else if (flareMode == 9) {
        float3 rays = float3(0.0f);
        float2 d1 = float2(0.707f, 0.707f) / aspect;
        float2 d2 = float2(0.707f, -0.707f) / aspect;
        for (int i = -6; i <= 6; i++) {
            float fi = float(i);
            float w = exp(-abs(fi) * 0.30f);
            float2 uv1 = clamp(uv + d1 * fi * 0.022f, float2(0.0f), float2(1.0f));
            float2 uv2 = clamp(uv + d2 * fi * 0.022f, float2(0.0f), float2(1.0f));
            float3 p1 = sampleGL(halTex, s, uv1).rgb;
            float3 p2 = sampleGL(halTex, s, uv2).rgb;
            float g1 = smoothstep(0.22f, 0.78f, max(p1.r, max(p1.g, p1.b)));
            float g2 = smoothstep(0.22f, 0.78f, max(p2.r, max(p2.g, p2.b)));
            rays += (p1 * g1 + p2 * g2) * w;
        }
        float3 rayTint = float3(1.0f, 0.95f, 0.84f);
        return (rays * 0.135f * rayTint + h.rgb * 0.22f * rayTint) * strength;
    } else if (flareMode == 11) {
        float rt = (d - 0.22f) / 0.025f;
        float ring = exp(-(rt * rt));
        float hue = clamp((d - 0.22f) / 0.06f + 0.5f, 0.0f, 1.0f);
        float3 spectral = stillv3_hsv2rgb(float3(hue * 0.85f, 0.85f, 1.0f));
        float3 core = exp(-d * d * 24.0f) * float3(1.0f, 0.94f, 0.84f) * 0.42f;
        return (spectral * ring * 0.85f + core + b.rgb * 0.22f) * strength;
    } else if (flareMode == 12) {
        float3 orbs = float3(0.0f);
        for (int i = 0; i < 7; i++) {
            float fi = float(i);
            float rx = stillv3_hash21(float2(fi * 1.7f + 0.3f, seed * 0.13f + 1.1f));
            float ry = stillv3_hash21(float2(fi * 2.9f + 5.1f, seed * 0.19f + 3.7f));
            float rr = stillv3_hash21(float2(fi * 4.3f + 2.7f, seed * 0.23f + 7.3f));
            float2 pos = float2(0.08f + rx * 0.84f, 0.38f + ry * 0.54f);
            float rad = 0.042f + rr * 0.060f;
            float od = length((uv - pos) * aspect);
            float fill = 1.0f - smoothstep(rad * 0.72f, rad, od);
            float rt = (od - rad * 0.88f) / (rad * 0.16f);
            float rim = exp(-(rt * rt));
            float disc = fill * 0.65f + rim * 0.55f;
            float p = glmod(fi, 4.0f);
            float3 col = float3(0.42f, 0.86f, 1.0f);
            if (p > 0.5f && p < 1.5f) col = float3(1.0f, 0.46f, 0.82f);
            else if (p >= 1.5f && p < 2.5f) col = float3(1.0f, 0.76f, 0.36f);
            else if (p >= 2.5f) col = float3(0.68f, 0.50f, 1.0f);
            orbs += col * disc * 0.19f;
        }
        return (orbs + b.rgb * 0.22f) * strength;
    }
    return float3(0.0f);
}

static inline float3 sampleLensBase(
    texture2d<half, access::sample> baseTex,
    texture2d<half, access::sample> fallbackTex,
    sampler s,
    float2 screenUv,
    float2 frameUv,
    float4 frameRect,
    int lensMode,
    float strength,
    float ca,
    constant TrouvailleStillUniforms& U
) {
    float2 centered = frameUv - 0.5f;
    float r2 = dot(centered, centered);
    float2 sampleFrameUv = frameUv;

    if (lensMode == 3 && strength > 0.001f) {
        float k = 0.22f * strength;
        sampleFrameUv = 0.5f + centered * (1.0f + k * r2 * 2.2f) / (1.0f + k * 0.55f);
    }

    float2 uv = screenUv + (sampleFrameUv - frameUv) * frameRect.zw;
    float2 radialDir = centered;
    float edge = smoothstep(0.06f, 0.52f, r2);
    float caAmt = ca + (lensMode == 1 ? 0.68f * strength : lensMode == 3 ? 0.26f * strength : lensMode == 8 ? 0.16f * strength : 0.0f);

    float3 c;
    if (caAmt > 0.001f) {
        float2 shift = radialDir * r2 * caAmt * 0.018f * frameRect.zw;
        float r = sampleBaseGL(baseTex, fallbackTex, s, clamp(uv + shift, float2(0.0f), float2(1.0f)), U).r;
        float g = sampleBaseGL(baseTex, fallbackTex, s, clamp(uv, float2(0.0f), float2(1.0f)), U).g;
        float b = sampleBaseGL(baseTex, fallbackTex, s, clamp(uv - shift, float2(0.0f), float2(1.0f)), U).b;
        c = float3(r, g, b);
    } else {
        c = sampleBaseGL(baseTex, fallbackTex, s, clamp(uv, float2(0.0f), float2(1.0f)), U).rgb;
    }

    if (lensMode == 1 && strength > 0.001f) {
        float2 tang = float2(-centered.y, centered.x);
        float2 smearR = radialDir * edge * 0.036f * strength * frameRect.zw;
        float2 smearT = tang * edge * 0.016f * strength * frameRect.zw;
        float3 s1 = sampleBaseGL(baseTex, fallbackTex, s, clamp(uv + smearR * 0.5f + smearT * 0.5f, float2(0.0f), float2(1.0f)), U).rgb;
        float3 s2 = sampleBaseGL(baseTex, fallbackTex, s, clamp(uv - smearR * 0.5f - smearT * 0.5f, float2(0.0f), float2(1.0f)), U).rgb;
        float3 s3 = sampleBaseGL(baseTex, fallbackTex, s, clamp(uv + smearR - smearT * 0.5f, float2(0.0f), float2(1.0f)), U).rgb;
        float3 s4 = sampleBaseGL(baseTex, fallbackTex, s, clamp(uv - smearR + smearT * 0.5f, float2(0.0f), float2(1.0f)), U).rgb;
        float3 blurred = (c + s1 + s2 + s3 + s4) * 0.20f;
        c = mix(c, blurred, clamp(edge * strength * 0.92f, 0.0f, 0.94f));
        c *= 1.0f - smoothstep(0.12f, 0.62f, r2) * 0.52f * strength;
    } else if (lensMode == 2 && strength > 0.001f) {
        float2 facetA = clamp(uv + float2(0.052f, -0.030f) * strength * frameRect.zw, float2(0.0f), float2(1.0f));
        float2 facetB = clamp(uv + float2(-0.044f, 0.034f) * strength * frameRect.zw, float2(0.0f), float2(1.0f));
        float3 gA = float3(
            sampleBaseGL(baseTex, fallbackTex, s, clamp(facetA + float2(0.007f, 0.0f) * frameRect.zw, float2(0.0f), float2(1.0f)), U).r,
            sampleBaseGL(baseTex, fallbackTex, s, facetA, U).g,
            sampleBaseGL(baseTex, fallbackTex, s, clamp(facetA - float2(0.007f, 0.0f) * frameRect.zw, float2(0.0f), float2(1.0f)), U).b
        );
        float3 gB = sampleBaseGL(baseTex, fallbackTex, s, facetB, U).rgb;
        float gAL = dot(gA, float3(0.2126f, 0.7152f, 0.0722f));
        gA = mix(float3(gAL), gA, 0.84f);
        float prismMask = smoothstep(0.05f, 0.46f, r2) * 0.42f * strength;
        c = mix(c, max(c, (gA * 0.64f + gB * 0.52f)), prismMask);
    } else if (lensMode == 8 && strength > 0.001f) {
        float swirlW = smoothstep(0.055f, 0.54f, r2) * strength;
        float2 tang = float2(-centered.y, centered.x);
        float rLen = max(0.001f, length(centered));
        float2 tangUnit = tang / rLen;
        float2 radUnit = centered / rLen;
        float2 arcStep = tangUnit * (0.014f + 0.028f * swirlW) * frameRect.zw;
        float2 radStep = radUnit * (0.004f * swirlW) * frameRect.zw;
        float3 t1 = sampleBaseGL(baseTex, fallbackTex, s, clamp(uv + arcStep * 0.55f + radStep, float2(0.0f), float2(1.0f)), U).rgb;
        float3 t2 = sampleBaseGL(baseTex, fallbackTex, s, clamp(uv - arcStep * 0.55f + radStep, float2(0.0f), float2(1.0f)), U).rgb;
        float3 t3 = sampleBaseGL(baseTex, fallbackTex, s, clamp(uv + arcStep * 1.15f - radStep * 0.5f, float2(0.0f), float2(1.0f)), U).rgb;
        float3 t4 = sampleBaseGL(baseTex, fallbackTex, s, clamp(uv - arcStep * 1.15f - radStep * 0.5f, float2(0.0f), float2(1.0f)), U).rgb;
        float3 swirled = (c * 0.24f + (t1 + t2) * 0.23f + (t3 + t4) * 0.15f);
        c = mix(c, swirled, clamp(swirlW * 0.88f, 0.0f, 0.90f));
        float lumH = dot(swirled, float3(0.2126f, 0.7152f, 0.0722f));
        float pearl = smoothstep(0.54f, 0.95f, lumH) * 0.14f * strength;
        c = clamp(c + float3(1.03f, 0.98f, 0.90f) * pearl, float3(0.0f), float3(1.0f));
        c *= 1.0f - smoothstep(0.18f, 0.72f, r2) * 0.18f * strength;
    }
    return c;
}

static inline float stillv3_sdDustSegment(float2 p, float2 a, float2 b) {
    float2 pa = p - a;
    float2 ba = b - a;
    float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-5f), 0.0f, 1.0f);
    return length(pa - ba * h);
}

static inline float3 applyGpuGelAndDust(
    float3 c,
    float2 frameUv,
    int lensMode,
    float strength,
    float seed
) {
    float2 centered = frameUv - 0.5f;
    float r2 = dot(centered, centered);

    if (lensMode >= 5 && lensMode <= 7 && strength > 0.001f) {
        float flashAmt = strength * 0.85f;
        int gelMode = lensMode - 4;
        float centerHot = exp(-r2 * 4.4f);
        float edgeCool = smoothstep(0.14f, 0.68f, r2);
        float3 hotTint = gelMode == 2
            ? float3(1.16f, 0.94f, 0.90f)
            : gelMode == 3
                ? float3(0.86f, 1.02f, 1.22f)
                : float3(1.14f, 1.06f, 0.96f);
        float3 falloffTint = gelMode == 2
            ? float3(0.76f, 0.92f, 0.98f)
            : gelMode == 3
                ? float3(0.74f, 0.80f, 1.06f)
                : float3(0.82f, 0.90f, 0.96f);
        c *= mix(float3(1.0f), hotTint, centerHot * flashAmt * 0.55f);
        c *= mix(float3(1.0f), falloffTint * (1.0f - 0.36f * flashAmt), edgeCool * flashAmt);
    }

    if (lensMode == 4 && strength > 0.001f) {
        float s = glmod(seed, 53.0f) * 0.19f;

        float2 g1 = frameUv * float2(15.0f, 20.0f) + float2(s, s * 1.3f);
        float2 c1 = floor(g1);
        float2 l1 = fract(g1) - 0.5f;
        float r1 = stillv3_hash21(c1);
        if (r1 > 0.915f) {
            float2 j1 = float2(stillv3_hash21(c1 + 3.1f) - 0.5f, stillv3_hash21(c1 + 7.7f) - 0.5f) * 0.60f;
            float size1 = 0.042f + 0.040f * stillv3_hash21(c1 + 11.3f);
            float d1 = length((l1 - j1) * float2(1.0f, 1.25f));
            float sp1 = 1.0f - smoothstep(size1 * 0.35f, size1, d1);
            bool dark1 = stillv3_hash21(c1 + 19.7f) > 0.80f;
            float3 dustCol1 = dark1 ? float3(0.06f, 0.05f, 0.05f) : float3(0.99f, 0.97f, 0.93f);
            c = mix(c, dustCol1, sp1 * (dark1 ? 0.62f : 0.86f) * strength);
        }

        float2 g2 = frameUv * float2(32.0f, 42.0f) + float2(s * 1.7f + 9.2f, s * 0.9f + 4.1f);
        float2 c2 = floor(g2);
        float2 l2 = fract(g2) - 0.5f;
        float r2h = stillv3_hash21(c2 + 23.1f);
        if (r2h > 0.935f) {
            float2 j2 = float2(stillv3_hash21(c2 + 5.3f) - 0.5f, stillv3_hash21(c2 + 8.9f) - 0.5f) * 0.62f;
            float d2 = length(l2 - j2);
            float sp2 = 1.0f - smoothstep(0.024f, 0.082f, d2);
            c = mix(c, float3(0.97f, 0.95f, 0.91f), sp2 * 0.72f * strength);
        }

        float2 g3 = frameUv * float2(8.0f, 11.0f) + float2(s * 0.6f + 2.7f, s * 1.1f + 6.4f);
        float2 c3 = floor(g3);
        float2 l3 = fract(g3) - 0.5f;
        float r3 = stillv3_hash21(c3 + 41.3f);
        float edgeBias = smoothstep(0.04f, 0.24f, r2);
        if (r3 > 0.962f && edgeBias > 0.15f) {
            float ang = stillv3_hash21(c3 + 53.7f) * 6.28318f;
            float2 dir = float2(cos(ang), sin(ang));
            float2 perp = float2(-dir.y, dir.x);
            float2 mid = float2(stillv3_hash21(c3 + 61.1f) - 0.5f, stillv3_hash21(c3 + 71.9f) - 0.5f) * 0.30f;
            float halfLen = 0.08f + 0.08f * stillv3_hash21(c3 + 83.3f);
            float along = dot(l3 - mid, dir) / max(halfLen, 0.01f);
            float2 curvedP = l3 - perp * (along * along * 0.032f * (stillv3_hash21(c3 + 91.1f) - 0.5f) * 2.0f);
            float dl = stillv3_sdDustSegment(curvedP, mid - dir * halfLen, mid + dir * halfLen);
            float lint = 1.0f - smoothstep(0.003f, 0.013f, dl);
            c = mix(c, float3(0.97f, 0.95f, 0.90f), lint * 0.58f * edgeBias * strength);
        }
    }
    return c;
}

static inline float stillv3_ditherHash12(float2 p) {
    float3 p3 = fract(float3(p.xyx) * 0.1031f);
    p3 += dot(p3, p3.yzx + 33.33f);
    return fract((p3.x + p3.y) * p3.z);
}

// MARK: - Pass 5: Full WebGL v3Pipeline COMPOSITE_FRAG parity (blocks 1..15)
kernel void stillv3_composite(
    texture2d<half, access::sample> u_baseTex [[texture(0)]],
    texture2d<half, access::sample> u_halTex [[texture(1)]],
    texture2d<half, access::sample> u_bloomTex [[texture(2)]],
    texture2d<half, access::sample> u_skinBlurTex [[texture(3)]],
    texture2d<half, access::write> dstTex [[texture(4)]],
    texture2d<half, access::sample> u_baseFallbackTex [[texture(5)]],
    constant TrouvailleStillUniforms& U [[buffer(0)]],
    uint2 gid [[thread_position_in_grid]]
) {
    uint outW = dstTex.get_width();
    uint outH = dstTex.get_height();
    uint globalY = (U.u9.w > 0.5f) ? (uint(U.u9.z + 0.5f) + gid.y) : gid.y;
    uint dstYLimit = (U.u9.w > 0.5f) ? min(outH, uint(U.u9.w + 0.5f)) : outH;
    if (gid.x >= outW || globalY >= dstYLimit) return;
    uint2 writeCoord = uint2(gid.x, globalY);

    constexpr sampler linearClamp(coord::normalized, address::clamp_to_edge, filter::linear);

    float2 u_resolution = U.u0.xy;
    float u_seed = U.u0.z;
    float4 u_frameRect = U.u1;
    float u_vignette = U.u2.x;
    float u_ca = U.u2.y;
    float u_cornerSoftness = U.u2.z;
    float u_preGrainSoften = U.u2.w;
    float u_detail = U.u3.x;
    float u_skinFinish = U.u3.y;
    float u_halation = U.u3.z;
    float u_bloom = U.u3.w;
    float u_grain = U.u4.x;
    float u_grainSize = U.u4.y;
    float u_colorGrain = U.u4.z;
    float u_mono = U.u4.w;
    float u_ccdMode = U.u5.x;
    float u_flashFired = U.u5.y;
    int u_leakMode = int(U.u6.x + 0.5f);
    float u_leakStrength = U.u6.y;
    int u_flareMode = int(U.u6.z + 0.5f);
    float u_flareStrength = U.u6.w;
    int u_lensMode = int(U.u7.x + 0.5f);
    float u_lensStrength = U.u7.y;

    float2 v_uv = float2((float(gid.x) + 0.5f) / float(outW), 1.0f - (float(globalY) + 0.5f) / float(outH));
    float2 glFragCoord = float2(float(gid.x) + 0.5f, float(outH) - (float(globalY) + 0.5f));

    float2 frameUv = (v_uv - u_frameRect.xy) / max(u_frameRect.zw, float2(0.001f));
    float2 centered = frameUv - 0.5f;
    float r2 = dot(centered, centered);
    float2 outside = max(abs(centered) - 0.5f, float2(0.0f));
    float frameWeight = 1.0f - smoothstep(0.0f, 0.04f, max(outside.x, outside.y));
    float shortEdge = max(1.0f, min(u_resolution.x, u_resolution.y));
    float2 normPx = float2(max(1.0f, shortEdge / 1200.0f)) / max(u_resolution, float2(1.0f));

    // 1. Base Sample + Optical Lens Attachment (Holga/Prism/Fisheye/Swirl) + Lateral CA
    float4 baseSample = sampleBaseGL(u_baseTex, u_baseFallbackTex, linearClamp, v_uv, U);
    float3 c = clamp(baseSample.rgb, float3(0.0f), float3(1.0f));
    float skinW = baseSample.a;
    if (frameWeight > 0.0f && (u_ca > 0.001f || (((u_lensMode >= 1 && u_lensMode <= 3) || u_lensMode == 8) && u_lensStrength > 0.001f))) {
        float3 lens = clamp(sampleLensBase(u_baseTex, u_baseFallbackTex, linearClamp, v_uv, frameUv, u_frameRect, u_lensMode, u_lensStrength, u_ca, U), float3(0.0f), float3(1.0f));
        c = mix(c, lens, frameWeight);
    }

    // 2. Radial corner MTF softness
    if (u_cornerSoftness > 0.001f && frameWeight > 0.0f) {
        float cornerW = smoothstep(0.16f, 0.68f, r2) * u_cornerSoftness * frameWeight;
        if (cornerW > 0.002f) {
            float2 tang = float2(-centered.y, centered.x);
            float2 offA = (centered * 1.6f + tang * 0.9f) * normPx * 3.2f;
            float2 offB = (centered * 1.6f - tang * 0.9f) * normPx * 3.2f;
            float3 mtf = (
                clamp(sampleBaseGL(u_baseTex, u_baseFallbackTex, linearClamp, clamp(v_uv + offA, float2(0.0f), float2(1.0f)), U).rgb, float3(0.0f), float3(1.0f)) +
                clamp(sampleBaseGL(u_baseTex, u_baseFallbackTex, linearClamp, clamp(v_uv - offA, float2(0.0f), float2(1.0f)), U).rgb, float3(0.0f), float3(1.0f)) +
                clamp(sampleBaseGL(u_baseTex, u_baseFallbackTex, linearClamp, clamp(v_uv + offB, float2(0.0f), float2(1.0f)), U).rgb, float3(0.0f), float3(1.0f)) +
                clamp(sampleBaseGL(u_baseTex, u_baseFallbackTex, linearClamp, clamp(v_uv - offB, float2(0.0f), float2(1.0f)), U).rgb, float3(0.0f), float3(1.0f))
            ) * 0.25f;
            c = mix(c, mtf, clamp(cornerW * 0.65f, 0.0f, 0.65f));
        }
    }

    // 3. Pre-grain ~0.45px ISP edge de-sharpening
    if (u_preGrainSoften > 0.001f) {
        float2 sp = normPx * 0.48f;
        float3 soft4 = (
            clamp(sampleBaseGL(u_baseTex, u_baseFallbackTex, linearClamp, clamp(v_uv + float2( sp.x,  sp.y), float2(0.0f), float2(1.0f)), U).rgb, float3(0.0f), float3(1.0f)) +
            clamp(sampleBaseGL(u_baseTex, u_baseFallbackTex, linearClamp, clamp(v_uv + float2(-sp.x,  sp.y), float2(0.0f), float2(1.0f)), U).rgb, float3(0.0f), float3(1.0f)) +
            clamp(sampleBaseGL(u_baseTex, u_baseFallbackTex, linearClamp, clamp(v_uv + float2( sp.x, -sp.y), float2(0.0f), float2(1.0f)), U).rgb, float3(0.0f), float3(1.0f)) +
            clamp(sampleBaseGL(u_baseTex, u_baseFallbackTex, linearClamp, clamp(v_uv + float2(-sp.x, -sp.y), float2(0.0f), float2(1.0f)), U).rgb, float3(0.0f), float3(1.0f))
        ) * 0.25f;
        c = mix(c, soft4, clamp(u_preGrainSoften * 0.42f, 0.0f, 0.45f));
    }

    // 4. Resolution-normalized edge-aware micro-detail / crispness
    if (u_detail > 0.001f) {
        float3 blur4 = (
            clamp(sampleBaseGL(u_baseTex, u_baseFallbackTex, linearClamp, clamp(v_uv + float2( normPx.x, 0.0f), float2(0.0f), float2(1.0f)), U).rgb, float3(0.0f), float3(1.0f)) +
            clamp(sampleBaseGL(u_baseTex, u_baseFallbackTex, linearClamp, clamp(v_uv - float2( normPx.x, 0.0f), float2(0.0f), float2(1.0f)), U).rgb, float3(0.0f), float3(1.0f)) +
            clamp(sampleBaseGL(u_baseTex, u_baseFallbackTex, linearClamp, clamp(v_uv + float2(0.0f,  normPx.y), float2(0.0f), float2(1.0f)), U).rgb, float3(0.0f), float3(1.0f)) +
            clamp(sampleBaseGL(u_baseTex, u_baseFallbackTex, linearClamp, clamp(v_uv - float2(0.0f,  normPx.y), float2(0.0f), float2(1.0f)), U).rgb, float3(0.0f), float3(1.0f))
        ) * 0.25f;
        float3 d = c - blur4;
        d = sign(d) * max(abs(d) - float3(0.012f), float3(0.0f));
        float3 delta = clamp(d, float3(-0.08f), float3(0.08f));
        float skinA = max(skinW, skinHueWeight(c));
        c = clamp(c + delta * u_detail * 1.45f * (1.0f - 0.72f * skinA), float3(0.0f), float3(1.0f));
    }

    // 5. Edge-preserving subject skin finish + frequency-separated skin chroma denoise
    float u_proToneStrength = U.u8.w;
    if (skinW > 0.001f && (u_skinFinish > 0.001f || u_proToneStrength > 0.001f)) {
        float3 blurred = clamp(sampleGL(u_skinBlurTex, linearClamp, v_uv).rgb, float3(0.0f), float3(1.0f));
        float edgePreserve = 1.0f - clamp(length(c - blurred) * 6.0f, 0.0f, 1.0f);
        if (u_proToneStrength > 0.001f) {
            // Preserve high-frequency luma pores while smoothing low-frequency high-ISO chroma blotches
            float yC = dot(c, float3(0.2126f, 0.7152f, 0.0722f));
            float yB = dot(blurred, float3(0.2126f, 0.7152f, 0.0722f));
            float3 chromaC = c - float3(yC);
            float3 chromaB = blurred - float3(yB);
            float chromaW = clamp(0.42f * u_proToneStrength * skinW * edgePreserve, 0.0f, 0.45f);
            c = clamp(float3(yC) + mix(chromaC, chromaB, chromaW), float3(0.0f), float3(1.0f));
        }
        if (u_skinFinish > 0.001f) {
            c = mix(c, blurred, 0.5f * u_skinFinish * skinW * edgePreserve);
        }
    }

    // 6. Dual-Scale Red-Layer Halation Pass
    if (u_halation > 0.001f) {
        float halCore = sampleGL(u_halTex, linearClamp, v_uv).a;
        float halWide = sampleGL(u_bloomTex, linearClamp, v_uv).a;
        float selfCore = smoothstep(0.84f, 0.99f, dot(c, float3(0.2126f, 0.7152f, 0.0722f))) * 0.55f;
        float coreSpill = max(0.0f, halCore - selfCore);
        float wideSpill = max(0.0f, halWide - selfCore * 0.35f);
        float3 coreTint = u_mono > 0.5f ? float3(0.75f) : float3(1.0f, 0.28f, 0.07f);
        float3 tailTint = u_mono > 0.5f ? float3(0.55f) : float3(1.0f, 0.12f, 0.04f);
        float3 halGlow = (coreTint * coreSpill * 0.78f + tailTint * wideSpill * 0.68f) * u_halation * 1.15f;
        c = float3(1.0f) - (float3(1.0f) - c) * (float3(1.0f) - clamp(halGlow, float3(0.0f), float3(0.85f)));
    }

    // 7. GPU Bloom / Pro-Mist Lens Diffusion Pass
    float effBloom = u_bloom + (u_flashFired > 0.5f ? 0.14f : 0.0f);
    if (effBloom > 0.001f) {
        float3 bloomCol = sampleGL(u_bloomTex, linearClamp, v_uv).rgb;
        float3 bloomTint = u_mono > 0.5f
            ? float3(1.0f)
            : u_flashFired > 0.5f
                ? float3(1.04f, 1.01f, 0.97f)
                : float3(1.03f, 0.99f, 0.94f);
        float3 veil = bloomCol * bloomTint * effBloom * 0.66f;
        c = float3(1.0f) - (float3(1.0f) - c) * (float3(1.0f) - clamp(veil, float3(0.0f), float3(0.74f)));
    }

    // 8. Early-2000s CCD Sensor Physics
    if (u_ccdMode > 0.5f) {
        float smear = 0.0f;
        smear += sampleGL(u_halTex, linearClamp, clamp(v_uv + float2(0.0f, 0.025f), float2(0.0f), float2(1.0f))).a * 0.40f;
        smear += sampleGL(u_halTex, linearClamp, clamp(v_uv - float2(0.0f, 0.025f), float2(0.0f), float2(1.0f))).a * 0.40f;
        smear += sampleGL(u_halTex, linearClamp, clamp(v_uv + float2(0.0f, 0.060f), float2(0.0f), float2(1.0f))).a * 0.28f;
        smear += sampleGL(u_halTex, linearClamp, clamp(v_uv - float2(0.0f, 0.060f), float2(0.0f), float2(1.0f))).a * 0.28f;
        smear += sampleGL(u_halTex, linearClamp, clamp(v_uv + float2(0.0f, 0.110f), float2(0.0f), float2(1.0f))).a * 0.16f;
        smear += sampleGL(u_halTex, linearClamp, clamp(v_uv - float2(0.0f, 0.110f), float2(0.0f), float2(1.0f))).a * 0.16f;
        float smearEnergy = max(0.0f, smear - 0.58f) * 0.36f;
        float3 smearCol = float3(0.92f, 0.88f, 1.0f) * smearEnergy;

        float halEdge = sampleGL(u_halTex, linearClamp, v_uv).a;
        float baseLumCcd = dot(c, float3(0.2126f, 0.7152f, 0.0722f));
        float purpleFringe = max(0.0f, halEdge - smoothstep(0.75f, 0.96f, baseLumCcd) * 0.85f) * 0.42f;
        float3 fringeCol = float3(0.54f, 0.14f, 0.86f) * purpleFringe;

        c = float3(1.0f) - (float3(1.0f) - c) * (float3(1.0f) - clamp(smearCol + fringeCol, float3(0.0f), float3(0.55f)));
    }

    // 9. Scene-Reactive GPU Optical Flare
    if (u_flareMode > 0 && u_flareStrength > 0.001f) {
        float3 flare = computeGpuOpticalFlare(u_halTex, u_bloomTex, linearClamp, v_uv, u_flareMode, u_flareStrength, u_seed, u_resolution);
        c = float3(1.0f) - (float3(1.0f) - c) * (float3(1.0f) - clamp(flare, float3(0.0f), float3(0.92f)));
    }

    // 10. Creative flash gels + negative dust specks
    if (frameWeight > 0.0f) {
        float3 gelAndDust = applyGpuGelAndDust(c, clamp(frameUv, float2(0.0f), float2(1.0f)), u_lensMode, u_lensStrength, u_seed);
        c = mix(c, gelAndDust, frameWeight);
    }

    // 11. Radial direct-flash falloff before film grain
    if (u_flashFired > 0.5f) {
        float flashFalloff = 1.0f - 0.08f * smoothstep(0.18f, 0.95f, r2);
        c *= mix(1.0f, flashFalloff, frameWeight);
    }

    // 12. Constituent Log-Density Film Grain (or CCD electronic read noise)
    if (u_ccdMode > 0.5f) {
        c = applyCcdSensorNoise(c, v_uv, u_resolution, u_grain, u_seed);
    } else {
        c = applyOrganicFilmGrain(c, v_uv, u_resolution, u_grain, u_grainSize, u_colorGrain, u_seed);
    }

    // 13. Optical Vignette locked to frameRect
    if (u_vignette > 0.001f) {
        float vig = 1.0f - smoothstep(0.10f, 0.80f, r2) * u_vignette * 0.70f;
        c *= mix(1.0f, vig, frameWeight);
    }

    // 14. GPU Organic FBM Emulsion Light Leak locked to frameRect
    if (u_leakMode > 0 && u_leakStrength > 0.001f && frameWeight > 0.0f) {
        float3 leaked = applyGpuLightLeak(c, clamp(frameUv, float2(0.0f), float2(1.0f)), u_leakMode, u_leakStrength, u_seed);
        c = mix(c, leaked, frameWeight);
    }

    // 15. Triangular-PDF dithering to eliminate 8-bit banding
    float dither = (stillv3_ditherHash12(glFragCoord + u_seed) - stillv3_ditherHash12(glFragCoord + float2(17.3f, 41.1f) + u_seed)) / 255.0f;
    c += dither;

    dstTex.write(half4(half3(clamp(c, float3(0.0f), float3(1.0f))), half(1.0h)), writeCoord);
}

// MARK: - Phase C2: True Optical Depth & Subject Disc-of-Confusion Bokeh (Vogel 48-Tap Linear Gather)
struct OpticalBokehUniforms {
    float4 p0; // (imgW, imgH, focusX, focusY) -- focusX, focusY in top-down UI [0..1]
    float4 p1; // (apertureStrength, maxRadiusPx, subjectMode, 0)
};

kernel void stillv3_optical_bokeh(
    texture2d<half, access::sample> srcTex [[texture(0)]],
    texture2d<half, access::sample> depthTex [[texture(1)]],
    texture2d<half, access::write> dstTex [[texture(2)]],
    constant OpticalBokehUniforms& B [[buffer(0)]],
    uint2 gid [[thread_position_in_grid]]
) {
    uint outW = dstTex.get_width();
    uint outH = dstTex.get_height();
    if (gid.x >= outW || gid.y >= outH) return;

    constexpr sampler linClamp(coord::normalized, address::clamp_to_edge, filter::linear);
    float2 invSize = float2(1.0f / float(outW), 1.0f / float(outH));
    float2 uv = (float2(gid) + 0.5f) * invSize;
    float4 centerPx = float4(srcTex.sample(linClamp, uv));

    float strength = clamp(B.p1.x, 0.0f, 1.0f);
    float maxRadiusPx = max(0.0f, B.p1.y);
    bool isSubjectMode = (B.p1.z > 0.5f);
    if (strength <= 0.002f || maxRadiusPx < 0.75f) {
        dstTex.write(half4(centerPx), gid);
        return;
    }

    float centerDepth = float(depthTex.sample(linClamp, uv).r);
    float focusDepth = 1.0f;
    float dz = 0.045f * (1.0f - 0.55f * strength);
    float coc = 0.0f;

    if (isSubjectMode) {
        // Vision foreground subject mask: 1.0 = sharp subject, 0.0 = background bokeh
        float bgFactor = clamp(1.0f - centerDepth, 0.0f, 1.0f);
        coc = smoothstep(0.08f, 0.82f, bgFactor) * strength;
    } else {
        // CoreImage -> Metal texture row 0 is bottom of image, so top-down UI focusY maps to (1 - focusY).
        float2 focusUv = float2(clamp(B.p0.z, 0.0f, 1.0f), 1.0f - clamp(B.p0.w, 0.0f, 1.0f));
        float2 fStep = float2(0.008f, 0.008f);
        focusDepth = (
            float(depthTex.sample(linClamp, focusUv).r) * 2.0f +
            float(depthTex.sample(linClamp, clamp(focusUv + float2( fStep.x, 0.0f), float2(0.0f), float2(1.0f))).r) +
            float(depthTex.sample(linClamp, clamp(focusUv + float2(-fStep.x, 0.0f), float2(0.0f), float2(1.0f))).r) +
            float(depthTex.sample(linClamp, clamp(focusUv + float2(0.0f,  fStep.y), float2(0.0f), float2(1.0f))).r) +
            float(depthTex.sample(linClamp, clamp(focusUv + float2(0.0f, -fStep.y), float2(0.0f), float2(1.0f))).r)
        ) / 6.0f;
        float diff = abs(centerDepth - focusDepth);
        coc = smoothstep(dz, 0.46f, diff) * strength;
    }

    if (coc < 0.008f) {
        dstTex.write(half4(centerPx), gid);
        return;
    }

    float radiusPx = maxRadiusPx * coc;
    float3 centerLin = max(stillv3_srgbToLinear(clamp(centerPx.rgb, float3(0.0f), float3(1.0f))), float3(0.0f));
    float3 sumLin = centerLin * 0.65f;
    float sumW = 0.65f;

    constexpr int kTaps = 48;
    constexpr float kGoldenAngle = 2.39996323f;

    for (int i = 0; i < kTaps; i++) {
        float fi = float(i);
        float rNorm = sqrt((fi + 0.5f) / float(kTaps));
        float theta = fi * kGoldenAngle;
        float2 offsetPx = float2(cos(theta), sin(theta)) * (rNorm * radiusPx);
        float2 sUv = clamp(uv + offsetPx * invSize, float2(0.0f), float2(1.0f));

        float tapDepth = float(depthTex.sample(linClamp, sUv).r);
        float w = 1.0f;
        if (isSubjectMode) {
            // Prevent sharp foreground subject edges from halo-bleeding into blurred background
            float tapBg = clamp(1.0f - tapDepth, 0.0f, 1.0f);
            float tapCoc = smoothstep(0.08f, 0.82f, tapBg) * strength;
            if (tapDepth > 0.55f) {
                w *= 0.05f;
            } else {
                w *= mix(0.25f, 1.0f, smoothstep(0.0f, 0.25f, tapCoc));
            }
        } else {
            float tapDiff = abs(tapDepth - focusDepth);
            float tapCoc = smoothstep(dz, 0.46f, tapDiff) * strength;

            // Thin-lens occlusion guard: prevent sharp in-focus foreground subjects from bleeding into blurred background
            bool tapCloserThanCenter = (tapDepth > centerDepth + 0.055f);
            bool tapInFocus = (tapDiff < dz + 0.04f);
            if (tapCloserThanCenter && tapInFocus) {
                w *= 0.06f;
            } else if (!tapCloserThanCenter) {
                w *= mix(0.25f, 1.0f, smoothstep(0.0f, 0.20f, tapCoc));
            }
        }

        float3 tapRgb = clamp(float3(srcTex.sample(linClamp, sUv).rgb), float3(0.0f), float3(1.0f));
        float3 tapLin = max(stillv3_srgbToLinear(tapRgb), float3(0.0f));

        // Luminous circular aperture discs on bright specular highlights (fairy lights, streetlamps, reflections)
        float tapLum = dot(tapLin, float3(0.2126f, 0.7152f, 0.0722f));
        float specBoost = 1.0f + 0.48f * smoothstep(0.70f, 1.25f, tapLum) * coc;
        float effW = w * specBoost;

        sumLin += tapLin * effW;
        sumW += effW;
    }

    float3 outRgb = clamp(stillv3_linearToSrgb(sumLin / max(sumW, 1e-4f)), float3(0.0f), float3(1.0f));
    dstTex.write(half4(half3(outRgb), half(1.0h)), gid);
}
