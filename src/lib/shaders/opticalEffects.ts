/**
 * GPU Optical Effects Shaders for Engine v3:
 * 1. Highlight Extraction Pass (separates specular halation energy & bloom energy in linear space)
 * 2. Separable 9-tap Gaussian Blur Pass (smooth, artifact-free GPU halation & Pro-Mist bloom)
 * 3. Domain-Warped FBM Emulsion Light Leaks (physical spectral absorption: red penetrates deepest,
 *    core overexposes to warm ivory, reacts organically to underlying scene exposure)
 * 4. Scene-Driven Optical Flares (anamorphic streak, Pro-Mist veil, optical ghost reflection,
 *    star diffraction — computed from the real highlight texture, zero pasted ellipses)
 */

export const FULLSCREEN_VERT = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

export const VIDEO_VERT = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  v_uv.y = 1.0 - v_uv.y;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

/**
 * Pass 2: Extract highlight energy from the graded base pass.
 * - RGB holds smooth specular energy for Bloom/Pro-Mist diffusion (threshold ~0.58)
 * - Alpha holds extreme specular energy for red-orange Film Halation (threshold ~0.76)
 */
export const HIGHLIGHT_EXTRACT_FRAG = `
precision highp float;
uniform sampler2D u_baseTex;
varying vec2 v_uv;

void main() {
  vec3 c = texture2D(u_baseTex, v_uv).rgb;
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  // Soft knee for lens bloom / Pro-Mist diffusion
  float bloomKnee = smoothstep(0.60, 0.98, luma);
  vec3 bloomColor = c * bloomKnee * bloomKnee;
  // Tighter threshold for anti-halation backing reflection
  float halKnee = smoothstep(0.72, 0.98, luma);
  float halEnergy = halKnee * halKnee;
  gl_FragColor = vec4(bloomColor, halEnergy);
}
`;

/**
 * Pass 3 & 4: Separable 9-tap Gaussian blur (run H then V for Halation & Bloom).
 */
export const BLUR_PASS_FRAG = `
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_dir; // (radius/width, 0) or (0, radius/height)
varying vec2 v_uv;

void main() {
  vec4 sum = texture2D(u_tex, v_uv) * 0.2270270270;
  sum += texture2D(u_tex, v_uv + u_dir * 1.3846153846) * 0.3162162162;
  sum += texture2D(u_tex, v_uv - u_dir * 1.3846153846) * 0.3162162162;
  sum += texture2D(u_tex, v_uv + u_dir * 3.2307692308) * 0.0702702703;
  sum += texture2D(u_tex, v_uv - u_dir * 3.2307692308) * 0.0702702703;
  gl_FragColor = sum;
}
`;

/**
 * GLSL snippet included in the final composite shader for:
 * - Organic FBM Emulsion Light Leaks (modes 1..10)
 * - Scene-Driven Optical Flares (modes 1..10)
 */
export const GPU_OPTICS_GLSL = `
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm3(vec2 p) {
  float v = 0.0;
  float a = 0.55;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 3; i++) {
    v += a * vnoise2(p);
    p = rot * p * 2.03 + vec2(7.1, 3.7);
    a *= 0.48;
  }
  return v;
}

/**
 * Physical film emulsion light leak:
 * Domain-warped FBM density field where red penetrates deepest through film backing,
 * green follows at medium exposure, and blue/ivory appears only at the hottest core.
 */
vec3 applyGpuLightLeak(vec3 color, vec2 uv, int leakMode, float strength, float seed) {
  if (leakMode <= 0 || strength <= 0.001) return color;
  float s = mod(seed, 97.0) * 0.13;
  vec2 warp = vec2(
    fbm3(uv * 2.6 + vec2(s, s * 0.7)),
    fbm3(uv * 2.6 + vec2(s * 1.4 + 4.2, -s + 1.9))
  );
  vec2 wuv = uv + (warp - 0.5) * 0.18;

  float field = 0.0;
  vec3 deepTint = vec3(0.92, 0.24, 0.07);
  vec3 coreTint = vec3(1.0, 0.86, 0.62);

  if (leakMode == 1) {
    // edge-leak: soft amber seep along left gate
    float edge = smoothstep(0.42, 0.0, wuv.x);
    float ribbon = smoothstep(0.05, 0.55, fbm3(vec2(wuv.y * 3.1 + s, wuv.x * 2.2)));
    field = edge * edge * (0.55 + 0.65 * ribbon);
  } else if (leakMode == 2) {
    // rose-leak: muted rose/vermilion upper-right emulsion bleed
    float d = length((wuv - vec2(0.88, 0.12)) * vec2(1.15, 0.85));
    field = smoothstep(0.62, 0.02, d) * (0.65 + 0.55 * warp.x);
    deepTint = vec3(0.82, 0.18, 0.34);
    coreTint = vec3(1.0, 0.76, 0.70);
  } else if (leakMode == 3) {
    // cool-edge: subtle coastal cyan/indigo right-edge wash
    float edge = smoothstep(0.38, 0.0, 1.0 - wuv.x);
    field = edge * edge * (0.55 + 0.65 * warp.y);
    deepTint = vec3(0.12, 0.42, 0.68);
    coreTint = vec3(0.68, 0.90, 0.96);
  } else if (leakMode == 4) {
    // gate-fog: warm pale fog rising from bottom film gate
    float edge = smoothstep(0.44, 0.0, 1.0 - wuv.y);
    field = edge * (0.45 + 0.55 * warp.x) * 0.78;
    deepTint = vec3(0.76, 0.56, 0.40);
    coreTint = vec3(1.0, 0.92, 0.80);
  } else if (leakMode == 5) {
    // window-veil: soft diagonal afternoon sunbeam (Sunlit / Manoel reference)
    float diag = wuv.x * 0.72 + wuv.y * 0.68;
    float beam = smoothstep(0.68, 0.05, diag) * smoothstep(0.0, 0.35, 1.0 - abs(wuv.x - wuv.y * 1.15));
    field = beam * (0.65 + 0.45 * warp.x);
    deepTint = vec3(0.95, 0.62, 0.28);
    coreTint = vec3(1.0, 0.93, 0.76);
  } else if (leakMode == 6) {
    // split-gate: warm left + cool right opposing emulsion bleed
    float leftF = smoothstep(0.36, 0.0, wuv.x) * (0.6 + 0.5 * warp.x);
    float rightF = smoothstep(0.34, 0.0, 1.0 - wuv.x) * (0.6 + 0.5 * warp.y);
    vec3 warmE = mix(vec3(0.88, 0.24, 0.12), vec3(1.0, 0.78, 0.52), leftF) * leftF;
    vec3 coolE = mix(vec3(0.10, 0.44, 0.54), vec3(0.58, 0.88, 0.92), rightF) * rightF;
    vec3 leak = (warmE + coolE) * strength * 0.78;
    return 1.0 - (1.0 - color) * (1.0 - clamp(leak, 0.0, 0.92));
  } else if (leakMode == 7) {
    // frame-seam: organic vertical light-leak slash off-center (Instagram film-burn reference)
    float cx = 0.54 + (warp.y - 0.5) * 0.07;
    float band = smoothstep(0.20, 0.0, abs(wuv.x - cx));
    float vertical = 0.55 + 0.45 * fbm3(vec2(wuv.y * 4.2 + s, wuv.x * 3.0));
    field = band * band * vertical * 1.15;
    deepTint = vec3(0.94, 0.26, 0.08);
    coreTint = vec3(1.0, 0.90, 0.68);
  } else if (leakMode == 8) {
    // leader-flash: bright warm roll-leader exposure sweeping up from lower corner
    float d = length((wuv - vec2(0.68, 1.04)) * vec2(0.9, 1.25));
    field = smoothstep(0.68, 0.02, d) * (0.7 + 0.45 * warp.y);
    deepTint = vec3(0.96, 0.42, 0.10);
    coreTint = vec3(1.0, 0.94, 0.78);
  } else if (leakMode == 9) {
    // film-burn: intense crimson-vermilion right-edge burn with pale overexposed core
    float edge = smoothstep(0.48, 0.0, 1.0 - wuv.x);
    float flare = fbm3(vec2(wuv.y * 3.8 + s, wuv.x * 2.5));
    field = edge * edge * (0.62 + 0.68 * flare) * 1.2;
    deepTint = vec3(0.88, 0.14, 0.07);
    coreTint = vec3(1.0, 0.84, 0.56);
  } else {
    // perforation: subtle rhythmic emulsion fogging along right sprocket edge (no sharp boxes)
    float edge = smoothstep(0.28, 0.0, 1.0 - wuv.x);
    float rhythm = 0.58 + 0.42 * sin(wuv.y * 34.0 + warp.x * 2.5);
    field = edge * edge * rhythm * (0.65 + 0.45 * warp.y);
    deepTint = vec3(0.86, 0.18, 0.16);
    coreTint = vec3(1.0, 0.74, 0.44);
  }

  // Emulsion spectral response: red responds first, green second, blue at peak core
  float e = clamp(field * strength, 0.0, 1.35);
  vec3 spectral = vec3(
    smoothstep(0.02, 0.85, e),
    smoothstep(0.18, 1.05, e),
    smoothstep(0.45, 1.28, e)
  );
  vec3 leakCol = mix(deepTint * spectral.r, coreTint, spectral.b * 0.75 + spectral.g * 0.25) * min(1.0, e * 0.92);

  // Photochemical screen + gentle emulsion density lift (never muddy or pasted)
  vec3 screened = 1.0 - (1.0 - color) * (1.0 - clamp(leakCol, 0.0, 0.94));
  return mix(color, screened, clamp(strength * 0.95, 0.0, 1.0));
}

/**
 * Scene-driven GPU Optical Flares computed from the downsampled highlight texture (u_bloomTex).
 * Zero fixed-coordinate ellipses: streaks, diffraction, ghosts, and mist follow real bright lights.
 */
vec3 computeGpuOpticalFlare(sampler2D bloomTex, vec2 uv, int flareMode, float strength) {
  if (flareMode <= 0 || strength <= 0.001) return vec3(0.0);
  vec4 b = texture2D(bloomTex, uv);

  if (flareMode == 1) {
    // diffusion (Pro-Mist 1/4): creamy neutral-warm veiling glow around highlights
    return b.rgb * vec3(1.02, 0.99, 0.94) * strength * 0.72;
  } else if (flareMode == 2) {
    // highlight-halo (Cinema Halation boost): deep red-amber specular fringe
    return vec3(1.0, 0.28, 0.09) * (b.a * 1.15 + dot(b.rgb, vec3(0.33)) * 0.35) * strength * 0.85;
  } else if (flareMode == 3) {
    // soft-mist (Pro-Mist 1/2 dreamy backlit haze)
    vec3 wide = (
      texture2D(bloomTex, uv + vec2(0.035, 0.025)).rgb +
      texture2D(bloomTex, uv - vec2(0.035, 0.025)).rgb +
      texture2D(bloomTex, uv + vec2(-0.035, 0.025)).rgb +
      texture2D(bloomTex, uv - vec2(-0.035, 0.025)).rgb
    ) * 0.25;
    return mix(b.rgb, wide, 0.6) * vec3(1.0, 0.98, 0.95) * strength * 0.92;
  } else if (flareMode == 4) {
    // sun-glare: warm backlit veil + gentle opposing lens ghost
    vec2 ghostUv = vec2(1.0) - uv;
    vec3 ghost = texture2D(bloomTex, mix(uv, ghostUv, 0.65)).rgb * vec3(1.0, 0.82, 0.56);
    return (b.rgb * vec3(1.05, 0.88, 0.66) * 0.85 + ghost * 0.28) * strength;
  } else if (flareMode == 5 || flareMode == 6) {
    // lens-ghost (5) & prism-glass (6): real mirrored optical ghost reflections across lens center
    vec2 inv = vec2(1.0) - uv;
    vec2 g1 = mix(vec2(0.5), inv, 0.55);
    vec2 g2 = mix(vec2(0.5), inv, 0.95);
    vec2 g3 = mix(vec2(0.5), inv, 1.32);
    float edgeMask = smoothstep(0.75, 0.08, length(uv - 0.5));
    vec3 c1 = texture2D(bloomTex, clamp(g1, 0.0, 1.0)).rgb;
    vec3 c2 = texture2D(bloomTex, clamp(g2, 0.0, 1.0)).rgb;
    vec3 c3 = texture2D(bloomTex, clamp(g3, 0.0, 1.0)).rgb;
    if (flareMode == 6) {
      // Spectral prism dispersion
      vec3 prism = vec3(
        texture2D(bloomTex, clamp(g2 + vec2(0.014, 0.0), 0.0, 1.0)).r,
        c2.g,
        texture2D(bloomTex, clamp(g2 - vec2(0.014, 0.0), 0.0, 1.0)).b
      );
      return (c1 * vec3(0.72, 0.88, 1.0) * 0.42 + prism * 0.55 + c3 * vec3(1.0, 0.72, 0.58) * 0.28 + b.rgb * 0.25) * edgeMask * strength;
    }
    return (c1 * vec3(0.96, 0.82, 0.62) * 0.40 + c2 * vec3(0.68, 0.86, 0.80) * 0.36 + c3 * vec3(0.96, 0.68, 0.52) * 0.24 + b.rgb * 0.25) * edgeMask * strength;
  } else if (flareMode == 7 || flareMode == 8 || flareMode == 10) {
    // blue-streak (7), gold-streak (8), tungsten-trail (10): true multi-tap horizontal/angled anamorphic streak
    vec2 axis = flareMode == 10 ? vec2(0.96, -0.26) : vec2(1.0, 0.0);
    vec3 streak = vec3(0.0);
    for (int i = -5; i <= 5; i++) {
      float fi = float(i);
      float w = exp(-abs(fi) * 0.38);
      vec2 suv = clamp(uv + axis * fi * 0.032, 0.0, 1.0);
      streak += texture2D(bloomTex, suv).rgb * w;
    }
    streak *= 0.14;
    vec3 tint = flareMode == 7
      ? vec3(0.56, 0.78, 1.0)
      : flareMode == 8
        ? vec3(1.0, 0.76, 0.44)
        : vec3(1.0, 0.54, 0.28);
    return (streak * tint + b.rgb * tint * 0.22) * strength;
  } else {
    // star-filter (9): 4-point cross diffraction rays from bright highlights
    vec3 rays = vec3(0.0);
    vec2 d1 = vec2(0.707, 0.707);
    vec2 d2 = vec2(0.707, -0.707);
    for (int i = -4; i <= 4; i++) {
      float fi = float(i);
      float w = exp(-abs(fi) * 0.48);
      rays += texture2D(bloomTex, clamp(uv + d1 * fi * 0.022, 0.0, 1.0)).rgb * w;
      rays += texture2D(bloomTex, clamp(uv + d2 * fi * 0.022, 0.0, 1.0)).rgb * w;
    }
    return (rays * 0.075 * vec3(1.0, 0.92, 0.78) + b.rgb * 0.22) * strength;
  }
}

/**
 * Physical screw-on optical lenses, negative dust specks, and xenon flash-gel falloff.
 */
vec3 sampleLensBase(
  sampler2D baseTex,
  vec2 screenUv,
  vec2 frameUv,
  vec4 frameRect,
  int lensMode,
  float strength,
  float ca
) {
  vec2 centered = frameUv - 0.5;
  float r2 = dot(centered, centered);
  vec2 sampleFrameUv = frameUv;

  if (lensMode == 3 && strength > 0.001) {
    // fisheye / Wide 0.6x barrel curve
    float k = 0.22 * strength;
    sampleFrameUv = 0.5 + centered * (1.0 + k * r2 * 2.2) / (1.0 + k * 0.55);
  }

  vec2 uv = frameRect.xy + clamp(sampleFrameUv, 0.0, 1.0) * frameRect.zw;
  vec2 radialDir = centered;
  float edge = smoothstep(0.08, 0.55, r2);
  float caAmt = ca + (lensMode == 1 ? 0.42 * strength : lensMode == 3 ? 0.26 * strength : 0.0);

  vec3 c;
  if (caAmt > 0.001) {
    vec2 shift = radialDir * r2 * caAmt * 0.016 * frameRect.zw;
    float r = texture2D(baseTex, clamp(uv + shift, 0.0, 1.0)).r;
    float g = texture2D(baseTex, clamp(uv, 0.0, 1.0)).g;
    float b = texture2D(baseTex, clamp(uv - shift, 0.0, 1.0)).b;
    c = vec3(r, g, b);
  } else {
    c = texture2D(baseTex, clamp(uv, 0.0, 1.0)).rgb;
  }

  if (lensMode == 1 && strength > 0.001) {
    // holga: plastic-lens peripheral radial smear keeping center sharp
    vec2 smear = radialDir * edge * 0.022 * strength * frameRect.zw;
    vec3 s1 = texture2D(baseTex, clamp(uv + smear * 0.5, 0.0, 1.0)).rgb;
    vec3 s2 = texture2D(baseTex, clamp(uv - smear * 0.5, 0.0, 1.0)).rgb;
    vec3 s3 = texture2D(baseTex, clamp(uv + smear, 0.0, 1.0)).rgb;
    c = mix(c, (c + s1 + s2 + s3) * 0.25, clamp(edge * strength * 0.85, 0.0, 0.92));
    c *= 1.0 - smoothstep(0.18, 0.72, r2) * 0.34 * strength;
  } else if (lensMode == 2 && strength > 0.001) {
    // prism-lens: crisp multi-facet refractive ghosting from baseTex
    vec2 facetA = clamp(uv + vec2(0.055, -0.032) * strength * frameRect.zw, 0.0, 1.0);
    vec2 facetB = clamp(uv + vec2(-0.048, 0.038) * strength * frameRect.zw, 0.0, 1.0);
    vec3 gA = vec3(
      texture2D(baseTex, clamp(facetA + vec2(0.008, 0.0) * frameRect.zw, 0.0, 1.0)).r,
      texture2D(baseTex, facetA).g,
      texture2D(baseTex, clamp(facetA - vec2(0.008, 0.0) * frameRect.zw, 0.0, 1.0)).b
    );
    vec3 gB = texture2D(baseTex, facetB).rgb;
    float prismMask = smoothstep(0.04, 0.45, r2) * 0.44 * strength;
    c = mix(c, max(c, (gA * 0.65 + gB * 0.55)), prismMask);
  }
  return c;
}

vec3 applyGpuFlashAndDust(
  vec3 c,
  vec2 frameUv,
  int lensMode,
  float strength,
  float flashFired,
  float seed
) {
  vec2 centered = frameUv - 0.5;
  float r2 = dot(centered, centered);

  // Authentic direct-flash hotspot + inverse-square cool perimeter falloff
  float flashAmt = flashFired > 0.5 ? 0.52 : 0.0;
  int gelMode = 0;
  if (lensMode >= 5 && lensMode <= 7 && strength > 0.001) {
    flashAmt = max(flashAmt, strength * 0.85);
    gelMode = lensMode - 4;
  }
  if (flashAmt > 0.001) {
    float centerHot = exp(-r2 * 4.4);
    float edgeCool = smoothstep(0.14, 0.68, r2);
    vec3 hotTint = gelMode == 2
      ? vec3(1.16, 0.94, 0.90)
      : gelMode == 3
        ? vec3(0.86, 1.02, 1.22)
        : vec3(1.14, 1.06, 0.96);
    vec3 falloffTint = gelMode == 2
      ? vec3(0.76, 0.92, 0.98)
      : gelMode == 3
        ? vec3(0.74, 0.80, 1.06)
        : vec3(0.82, 0.90, 0.96);
    c *= mix(vec3(1.0), hotTint, centerHot * flashAmt * 0.55);
    c *= mix(vec3(1.0), falloffTint * (1.0 - 0.36 * flashAmt), edgeCool * flashAmt);
  }

  // dust-specks (mode 4): sparse crisp white negative dust specks & micro lint
  if (lensMode == 4 && strength > 0.001) {
    float s = mod(seed, 53.0) * 0.19;
    vec2 cell = floor(frameUv * vec2(26.0, 34.0) + vec2(s, s * 1.3));
    vec2 local = fract(frameUv * vec2(26.0, 34.0) + vec2(s, s * 1.3)) - 0.5;
    float rnd = hash21(cell);
    if (rnd > 0.965) {
      vec2 jitter = vec2(hash21(cell + 3.1) - 0.5, hash21(cell + 7.7) - 0.5) * 0.55;
      float d = length(local - jitter);
      float speck = smoothstep(0.085, 0.02, d);
      c = mix(c, vec3(0.96, 0.95, 0.92), speck * 0.72 * strength);
    }
  }
  return c;
}
`;
