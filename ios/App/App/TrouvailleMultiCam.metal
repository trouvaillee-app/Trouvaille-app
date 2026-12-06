#include <metal_stdlib>
using namespace metal;

struct TrouvailleMultiCamUniforms {
    float2 outSize;
    float2 rearSize;
    float2 frontSize;
    float4 lutAndFlags;    // x = hasLut (0/1), y = lutSize (33/64), z = wideColor (0/1), w = swapped (0/1)
    float4 layoutParams;   // x = layout (0=pip, 1=circle, 2=split), y = corner (0=tr, 1=tl, 2=br, 3=bl), z = borderWidthPx, w = cornerRadiusPx
    float4 tonePad;        // x = tone (-100..100), y = warmth (-100..100), z = palette (-50..50), w = vignette (0..1)
};

static inline float3 multicamApplyTonePad(float3 c, float4 tp) {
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

static inline float multicamSrgbToLinearChan(float c) {
    float ac = abs(c);
    float lin = (ac <= 0.04045f) ? (ac / 12.92f) : pow((ac + 0.055f) / 1.055f, 2.4f);
    return copysign(lin, c);
}

static inline float3 multicamSrgbToLinear(float3 rgb) {
    return float3(multicamSrgbToLinearChan(rgb.r), multicamSrgbToLinearChan(rgb.g), multicamSrgbToLinearChan(rgb.b));
}

static inline float multicamLinearToSrgbChan(float c) {
    float ac = max(0.0f, c);
    return (ac <= 0.0031308f) ? (ac * 12.92f) : (1.055f * pow(ac, 1.0f / 2.4f) - 0.055f);
}

static inline float3 multicamLinearToSrgb(float3 rgb) {
    return float3(multicamLinearToSrgbChan(rgb.r), multicamLinearToSrgbChan(rgb.g), multicamLinearToSrgbChan(rgb.b));
}

static inline float3 multicamP3ToSrgb(float3 p3) {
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

static inline float3 multicamSrgbToP3(float3 srgb) {
    return float3(
        0.8224621f * srgb.r + 0.1775379f * srgb.g,
        0.0331941f * srgb.r + 0.9668059f * srgb.g,
        0.0170827f * srgb.r + 0.0723974f * srgb.g + 0.9105199f * srgb.b
    );
}

static inline float2 multicamAspectFillUV(float2 uv, float2 srcSize, float2 targetSize) {
    float srcAspect = srcSize.x / max(srcSize.y, 1.0f);
    float dstAspect = targetSize.x / max(targetSize.y, 1.0f);
    float2 scale = float2(1.0f);
    if (srcAspect > dstAspect) {
        scale.x = dstAspect / max(srcAspect, 1e-4f);
    } else {
        scale.y = srcAspect / max(dstAspect, 1e-4f);
    }
    float2 centered = (uv - 0.5f) * scale + 0.5f;
    return clamp(centered, float2(0.0005f), float2(0.9995f));
}

static inline float3 multicamSampleGraded(
    texture2d<half, access::sample> tex,
    texture3d<half, access::sample> lutTex,
    float2 uv,
    float2 srcSize,
    float2 targetSize,
    constant TrouvailleMultiCamUniforms& u
) {
    constexpr sampler linearClamp(coord::normalized, address::clamp_to_edge, filter::linear);
    float2 sampleUV = multicamAspectFillUV(uv, srcSize, targetSize);
    float3 rgb = float3(tex.sample(linearClamp, sampleUV).rgb);

    if (u.lutAndFlags.x > 0.5f) {
        float lutSize = max(2.0f, u.lutAndFlags.y);
        float3 baseClamped = clamp(rgb, float3(0.0f), float3(1.0f));
        if (u.lutAndFlags.z > 0.5f) {
            baseClamped = clamp(
                multicamLinearToSrgb(multicamP3ToSrgb(multicamSrgbToLinear(baseClamped))),
                float3(0.0f),
                float3(1.0f)
            );
        }
        float3 lutCoord = (baseClamped * (lutSize - 1.0f) + 0.5f) / lutSize;
        rgb = float3(lutTex.sample(linearClamp, lutCoord).rgb);
        rgb = multicamApplyTonePad(rgb, u.tonePad);
        if (u.lutAndFlags.z > 0.5f) {
            rgb = clamp(
                multicamLinearToSrgb(max(multicamSrgbToP3(multicamSrgbToLinear(rgb)), float3(0.0f))),
                float3(0.0f),
                float3(1.0f)
            );
        }
    } else {
        rgb = multicamApplyTonePad(rgb, u.tonePad);
    }

    return clamp(rgb, float3(0.0f), float3(1.0f));
}

static inline float multicamRoundedRectSDF(float2 p, float2 halfSize, float radius) {
    float r = min(radius, min(halfSize.x, halfSize.y));
    float2 d = abs(p) - (halfSize - float2(r));
    return length(max(d, float2(0.0f))) + min(max(d.x, d.y), 0.0f) - r;
}

kernel void multicam_compose_grade(
    texture2d<half, access::sample> rearTex [[texture(0)]],
    texture2d<half, access::sample> frontTex [[texture(1)]],
    texture3d<half, access::sample> lutTex [[texture(2)]],
    texture2d<half, access::write> dstTex [[texture(3)]],
    constant TrouvailleMultiCamUniforms& u [[buffer(0)]],
    uint2 gid [[thread_position_in_grid]]
) {
    uint outW = dstTex.get_width();
    uint outH = dstTex.get_height();
    if (gid.x >= outW || gid.y >= outH) return;

    float2 outDims = float2(outW, outH);
    float2 px = float2(gid) + 0.5f;
    float2 uv = px / outDims;

    bool swapped = u.lutAndFlags.w > 0.5f;
    int layout = int(round(u.layoutParams.x));
    int corner = int(round(u.layoutParams.y));
    float borderW = max(1.0f, u.layoutParams.z);
    float cornerR = max(4.0f, u.layoutParams.w);

    texture2d<half, access::sample> primaryTex = swapped ? frontTex : rearTex;
    texture2d<half, access::sample> secondaryTex = swapped ? rearTex : frontTex;
    float2 primarySize = swapped ? u.frontSize : u.rearSize;
    float2 secondarySize = swapped ? u.rearSize : u.frontSize;

    float3 rgb;

    if (layout == 2) {
        // 50/50 horizontal split: top half = primary, bottom half = secondary.
        float2 halfDims = float2(outDims.x, outDims.y * 0.5f);
        if (uv.y < 0.5f) {
            float2 subUV = float2(uv.x, clamp(uv.y * 2.0f, 0.0f, 1.0f));
            rgb = multicamSampleGraded(primaryTex, lutTex, subUV, primarySize, halfDims, u);
        } else {
            float2 subUV = float2(uv.x, clamp((uv.y - 0.5f) * 2.0f, 0.0f, 1.0f));
            rgb = multicamSampleGraded(secondaryTex, lutTex, subUV, secondarySize, halfDims, u);
        }
        float seamDist = abs(px.y - outDims.y * 0.5f);
        if (seamDist < 1.25f) {
            float seamAlpha = 1.0f - smoothstep(0.5f, 1.25f, seamDist);
            rgb = mix(rgb, float3(0.06f, 0.06f, 0.07f), seamAlpha * 0.9f);
        }
    } else {
        rgb = multicamSampleGraded(primaryTex, lutTex, uv, primarySize, outDims, u);

        float xMargin = 0.045f * outDims.x;
        float topMargin = 0.135f * outDims.y;
        float bottomMargin = 0.215f * outDims.y;
        bool isLeft = (corner == 1 || corner == 3);
        bool isBottom = (corner == 2 || corner == 3);

        float2 boxSize;
        float2 center;
        float sdf;

        if (layout == 1) {
            // Circular PiP bubble.
            float radius = 0.165f * outDims.x;
            boxSize = float2(radius * 2.0f);
            float cx = isLeft ? (xMargin + radius) : (outDims.x - xMargin - radius);
            float cy = isBottom ? (outDims.y - bottomMargin - radius) : (topMargin + radius);
            center = float2(cx, cy);
            sdf = length(px - center) - radius;
        } else {
            // Rounded-rect PiP window.
            boxSize = float2(0.29f * outDims.x, 0.29f * outDims.y);
            float2 halfBox = boxSize * 0.5f;
            float cx = isLeft ? (xMargin + halfBox.x) : (outDims.x - xMargin - halfBox.x);
            float cy = isBottom ? (outDims.y - bottomMargin - halfBox.y) : (topMargin + halfBox.y);
            center = float2(cx, cy);
            sdf = multicamRoundedRectSDF(px - center, halfBox, cornerR);
        }

        // Soft drop shadow behind PiP frame.
        if (sdf > 0.0f && sdf < 18.0f) {
            float shadowAlpha = exp(-sdf * 0.22f) * 0.34f;
            rgb *= (1.0f - shadowAlpha);
        }

        // Secondary sample + clean border inside PiP region.
        if (sdf < 1.5f) {
            float2 relUV = (px - (center - boxSize * 0.5f)) / max(boxSize, float2(1.0f));
            relUV = clamp(relUV, float2(0.0f), float2(1.0f));
            float3 pipRgb = multicamSampleGraded(secondaryTex, lutTex, relUV, secondarySize, boxSize, u);

            // Crisp semi-translucent rim inside outer boundary.
            float borderInner = sdf + borderW;
            float borderMix = clamp(1.0f - smoothstep(-1.0f, 0.6f, -borderInner), 0.0f, 1.0f) * step(sdf, 0.8f);
            float3 pipFinal = mix(pipRgb, float3(0.98f, 0.97f, 0.95f), borderMix * 0.68f);

            float aaMask = 1.0f - smoothstep(-1.0f, 1.0f, sdf);
            rgb = mix(rgb, pipFinal, aaMask);
        }
    }

    float vigAmt = clamp(u.tonePad.w, 0.0f, 1.0f);
    if (vigAmt > 0.005f) {
        float2 centered = (uv - 0.5f) * 2.0f;
        float r2 = dot(centered, centered);
        float vig = clamp(1.0f - vigAmt * 0.42f * smoothstep(0.35f, 1.55f, r2), 0.15f, 1.0f);
        rgb *= vig;
    }

    dstTex.write(half4(half3(clamp(rgb, float3(0.0f), float3(1.0f))), half(1.0h)), gid);
}
