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
 * Pass 2: Extract highlight energy from the unclamped RGBA16F graded base pass.
 * - RGB holds smooth specular energy for Bloom/Pro-Mist diffusion (includes >1.0 HDR excess)
 * - Alpha holds physical red-weighted linear halation energy:
 *     `dot(max(lin, 0.0), vec3(0.62, 0.28, 0.10))` combined with long-wavelength red emitter
 *     penetration + HDR excess above 1.0, so red/amber neon signs & quartz LED digits glow
 *     authentically while normal sunlit skin and mid-tones stay completely clean.
 */
export const HIGHLIGHT_EXTRACT_FRAG = `
precision highp float;
uniform sampler2D u_baseTex;
varying vec2 v_uv;

vec3 decodeLinearUnclamped(vec3 c) {
  vec3 v = max(c, vec3(0.0));
  vec3 base = min(v, vec3(1.0));
  vec3 low = base / 12.92;
  vec3 high = pow(max((base + 0.055) / 1.055, vec3(0.0)), vec3(2.4));
  vec3 linBase = mix(low, high, step(vec3(0.04045), base));
  // Preserve >1.0 HDR specular & emissive LED energy linearly above 1.0
  vec3 hdrTail = max(v - vec3(1.0), vec3(0.0)) * 2.2;
  return linBase + hdrTail;
}

void main() {
  vec3 c = max(texture2D(u_baseTex, v_uv).rgb, vec3(0.0));
  vec3 lin = decodeLinearUnclamped(c);
  float luma = dot(lin, vec3(0.2126, 0.7152, 0.0722));
  float peak = max(lin.r, max(lin.g, lin.b));

  // Soft knee for lens bloom / Pro-Mist diffusion (responds to HDR & bright speculars)
  float bloomSignal = max(luma, peak * 0.85);
  float bloomKnee = smoothstep(0.52, 1.05, bloomSignal) + max(0.0, bloomSignal - 1.0) * 0.65;
  vec3 bloomColor = min(c, vec3(2.5)) * bloomKnee * min(bloomKnee, 1.6);

  // Physical red-layer emulsion scatter: long-wavelength red light penetrates to film backing
  float redWeighted = dot(max(lin, vec3(0.0)), vec3(0.62, 0.28, 0.10));
  float redEmitter = max(lin.r - max(lin.g, lin.b) * 0.65, 0.0);
  float halSignal = max(redWeighted, lin.r * 0.82 + redEmitter * 0.28);
  float hdrExcess = max(0.0, redWeighted - 1.0) * 0.85;
  float halKnee = smoothstep(0.72, 1.05, halSignal);
  float halEnergy = halKnee * halKnee + hdrExcess;
  gl_FragColor = vec4(bloomColor, halEnergy);
}
`;

function decodeLinearUnclampedCPU(v: number): number {
  const c = Math.max(0, v);
  const base = Math.min(c, 1);
  const linBase = base <= 0.04045 ? base / 12.92 : ((base + 0.055) / 1.055) ** 2.4;
  return linBase + Math.max(0, c - 1) * 2.2;
}

/**
 * Pure TypeScript twin of `HIGHLIGHT_EXTRACT_FRAG` red-weighted halation energy extraction.
 * Accepts graded RGB in `[0, ∞)` (where values >1 represent RGBA16F HDR/emissive energy).
 */
export function computeHalationEnergyCPU(r: number, g: number, b: number): number {
  const lr = decodeLinearUnclampedCPU(r);
  const lg = decodeLinearUnclampedCPU(g);
  const lb = decodeLinearUnclampedCPU(b);
  const redWeighted = Math.max(0, lr) * 0.62 + Math.max(0, lg) * 0.28 + Math.max(0, lb) * 0.10;
  const redEmitter = Math.max(0, lr - Math.max(lg, lb) * 0.65);
  const halSignal = Math.max(redWeighted, lr * 0.82 + redEmitter * 0.28);
  const hdrExcess = Math.max(0, redWeighted - 1.0) * 0.85;
  const t = Math.max(0, Math.min(1, (halSignal - 0.72) / (1.05 - 0.72)));
  const halKnee = t * t * (3 - 2 * t);
  return halKnee * halKnee + hdrExcess;
}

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

vec3 hsv2rgb(vec3 c) {
  vec3 p = abs(fract(c.xxx + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
  return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
}

vec2 flareSource(float seed) {
  float sx = mix(0.22, 0.78, step(0.5, fract(seed * 0.137)));
  float sy = 0.14 + 0.08 * fract(seed * 0.071);
  return vec2(sx, sy);
}

vec3 proceduralGhostDisc(vec2 uv, vec2 pos, vec2 aspect, float rad, vec3 tint) {
  float gd = length((uv - pos) * aspect);
  float body = 1.0 - smoothstep(rad * 0.45, rad, gd);
  float rim = exp(-pow((gd - rad * 0.84) / max(rad * 0.18, 0.004), 2.0));
  return tint * (body * 0.10 + rim * 0.06);
}

vec3 proceduralGhostChain(vec2 uv, vec2 src, vec2 aspect) {
  vec2 inv = vec2(1.0) - src;
  vec3 g = vec3(0.0);
  g += proceduralGhostDisc(uv, mix(src, inv, 0.35), aspect, 0.026, vec3(0.48, 0.88, 1.0));
  g += proceduralGhostDisc(uv, mix(src, inv, 0.70), aspect, 0.044, vec3(1.0, 0.76, 0.54));
  g += proceduralGhostDisc(uv, mix(src, inv, 1.05), aspect, 0.034, vec3(0.54, 0.94, 0.72));
  g += proceduralGhostDisc(uv, mix(src, inv, 1.40), aspect, 0.058, vec3(0.58, 0.84, 1.0));
  return g;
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
    float edge = 1.0 - smoothstep(0.0, 0.42, wuv.x);
    float ribbon = smoothstep(0.05, 0.55, fbm3(vec2(wuv.y * 3.1 + s, wuv.x * 2.2)));
    field = edge * edge * (0.55 + 0.65 * ribbon);
  } else if (leakMode == 2) {
    // rose-leak: muted rose/vermilion upper-right emulsion bleed
    float d = length((wuv - vec2(0.88, 0.12)) * vec2(1.15, 0.85));
    field = (1.0 - smoothstep(0.02, 0.62, d)) * (0.65 + 0.55 * warp.x);
    deepTint = vec3(0.82, 0.18, 0.34);
    coreTint = vec3(1.0, 0.76, 0.70);
  } else if (leakMode == 3) {
    // cool-edge: deep coastal cobalt right-edge wash
    float edge = 1.0 - smoothstep(0.0, 0.44, 1.0 - wuv.x);
    field = edge * edge * (0.62 + 0.65 * warp.y);
    deepTint = vec3(0.06, 0.22, 0.78);
    coreTint = vec3(0.62, 0.82, 1.0);
  } else if (leakMode == 4) {
    // gate-fog: warm pale fog rising from bottom film gate
    float edge = 1.0 - smoothstep(0.0, 0.44, 1.0 - wuv.y);
    field = edge * (0.45 + 0.55 * warp.x) * 0.78;
    deepTint = vec3(0.76, 0.56, 0.40);
    coreTint = vec3(1.0, 0.92, 0.80);
  } else if (leakMode == 5) {
    // window-veil: soft diagonal afternoon sunbeam (Sunlit / Manoel reference)
    float diag = wuv.x * 0.72 + wuv.y * 0.68;
    float beam = (1.0 - smoothstep(0.05, 0.68, diag)) * smoothstep(0.0, 0.35, 1.0 - abs(wuv.x - wuv.y * 1.15));
    field = beam * (0.65 + 0.45 * warp.x);
    deepTint = vec3(0.95, 0.62, 0.28);
    coreTint = vec3(1.0, 0.93, 0.76);
  } else if (leakMode == 6) {
    // split-gate: warm left + cool right opposing emulsion bleed
    float leftF = (1.0 - smoothstep(0.0, 0.36, wuv.x)) * (0.6 + 0.5 * warp.x);
    float rightF = (1.0 - smoothstep(0.0, 0.34, 1.0 - wuv.x)) * (0.6 + 0.5 * warp.y);
    vec3 warmE = mix(vec3(0.88, 0.24, 0.12), vec3(1.0, 0.78, 0.52), leftF) * leftF;
    vec3 coolE = mix(vec3(0.10, 0.44, 0.54), vec3(0.58, 0.88, 0.92), rightF) * rightF;
    vec3 leak = (warmE + coolE) * strength * 0.78;
    return 1.0 - (1.0 - color) * (1.0 - clamp(leak, 0.0, 0.92));
  } else if (leakMode == 7) {
    // frame-seam: organic vertical light-leak slash off-center (Instagram film-burn reference)
    float cx = 0.54 + (warp.y - 0.5) * 0.07;
    float band = 1.0 - smoothstep(0.0, 0.20, abs(wuv.x - cx));
    float vertical = 0.55 + 0.45 * fbm3(vec2(wuv.y * 4.2 + s, wuv.x * 3.0));
    field = band * band * vertical * 1.15;
    deepTint = vec3(0.94, 0.26, 0.08);
    coreTint = vec3(1.0, 0.90, 0.68);
  } else if (leakMode == 8) {
    // leader-flash: bright warm roll-leader exposure sweeping up from lower corner
    float d = length((wuv - vec2(0.68, 1.04)) * vec2(0.9, 1.25));
    field = (1.0 - smoothstep(0.02, 0.68, d)) * (0.7 + 0.45 * warp.y);
    deepTint = vec3(0.96, 0.42, 0.10);
    coreTint = vec3(1.0, 0.94, 0.78);
  } else if (leakMode == 9) {
    // film-burn: intense crimson-vermilion right-edge burn with pale overexposed core
    float edge = 1.0 - smoothstep(0.0, 0.48, 1.0 - wuv.x);
    float flare = fbm3(vec2(wuv.y * 3.8 + s, wuv.x * 2.5));
    field = edge * edge * (0.62 + 0.68 * flare) * 1.2;
    deepTint = vec3(0.88, 0.14, 0.07);
    coreTint = vec3(1.0, 0.84, 0.56);
  } else if (leakMode == 10) {
    // perforation: subtle rhythmic emulsion fogging along right sprocket edge (no sharp boxes)
    float edge = 1.0 - smoothstep(0.0, 0.28, 1.0 - wuv.x);
    float rhythm = 0.58 + 0.42 * sin(wuv.y * 34.0 + warp.x * 2.5);
    field = edge * edge * rhythm * (0.65 + 0.45 * warp.y);
    deepTint = vec3(0.86, 0.18, 0.16);
    coreTint = vec3(1.0, 0.74, 0.44);
  } else if (leakMode == 11) {
    // rainbow-leak: diagonal spectral emulsion rainbow band
    float t = dot(wuv, normalize(vec2(0.8, 0.6)));
    float band = exp(-pow((t - 0.28) / 0.22, 2.0)) * (0.58 + 0.52 * fbm3(wuv * 3.4 + vec2(s, -s)));
    vec3 rainbow = hsv2rgb(vec3(fract(t * 1.6 + s * 0.1), 0.75, 1.0));
    vec3 leak = clamp(rainbow * band * strength * 0.95, 0.0, 0.92);
    return 1.0 - (1.0 - color) * (1.0 - leak);
  } else if (leakMode == 12) {
    // green-fog: bottom-left radial emerald emulsion fog
    float d = length((wuv - vec2(0.14, 0.92)) * vec2(1.05, 0.90));
    field = (1.0 - smoothstep(0.02, 0.68, d)) * (0.65 + 0.55 * warp.x);
    deepTint = vec3(0.10, 0.52, 0.30);
    coreTint = vec3(0.72, 0.96, 0.80);
  } else if (leakMode == 13) {
    // violet-burn: electric ultraviolet left-edge burn
    float edge = 1.0 - smoothstep(0.0, 0.48, wuv.x);
    float flare = fbm3(vec2(wuv.y * 3.8 + s, wuv.x * 2.5));
    field = edge * edge * (0.62 + 0.68 * flare) * 1.2;
    deepTint = vec3(0.42, 0.10, 0.78);
    coreTint = vec3(0.96, 0.78, 1.0);
  } else if (leakMode == 14) {
    // double-strip: warm top + cool bottom opposing horizontal strips
    float topF = (1.0 - smoothstep(0.0, 0.14, abs(wuv.y - 0.12))) * (0.60 + 0.50 * warp.x);
    float botF = (1.0 - smoothstep(0.0, 0.14, abs(wuv.y - 0.88))) * (0.60 + 0.50 * warp.y);
    vec3 warmS = mix(vec3(0.96, 0.48, 0.12), vec3(1.0, 0.90, 0.68), topF) * topF;
    vec3 coolS = mix(vec3(0.14, 0.56, 0.86), vec3(0.72, 0.94, 1.0), botF) * botF;
    vec3 leak = clamp((warmS + coolS) * strength * 0.92, 0.0, 0.92);
    return 1.0 - (1.0 - color) * (1.0 - leak);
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
vec3 computeGpuOpticalFlare(sampler2D bloomTex, vec2 uv, int flareMode, float strength, float seed, vec2 res) {
  if (flareMode <= 0 || strength <= 0.001) return vec3(0.0);
  vec4 b = texture2D(bloomTex, uv);
  vec2 aspect = vec2(res.x / max(res.y, 1.0), 1.0);
  vec2 src = flareSource(seed);
  float d = length((uv - src) * aspect);

  if (flareMode == 1) {
    // diffusion (Pro-Mist 1/4): creamy neutral-warm veiling glow around highlights
    return b.rgb * vec3(1.02, 0.99, 0.94) * strength * 0.90;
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
    // sun-glare (Sun Flare): procedural warm sun burst + 4-disc ghost chain + scene veil
    vec3 sunBurst = (exp(-d * d * 28.0) * 1.10 + exp(-d * 6.0) * 0.25) * vec3(1.0, 0.92, 0.78);
    vec3 ghosts = proceduralGhostChain(uv, src, aspect);
    vec2 ghostUv = vec2(1.0) - uv;
    vec3 sceneGhost = texture2D(bloomTex, mix(uv, ghostUv, 0.65)).rgb * vec3(1.0, 0.82, 0.56);
    vec3 sceneVeil = b.rgb * vec3(1.05, 0.88, 0.66) * 0.65 + sceneGhost * 0.24;
    return (sunBurst + ghosts + sceneVeil) * strength;
  } else if (flareMode == 5 || flareMode == 6) {
    // lens-ghost (5) & prism-glass (6): real mirrored optical ghost reflections + subtle procedural chain
    vec2 inv = vec2(1.0) - uv;
    vec2 g1 = mix(vec2(0.5), inv, 0.55);
    vec2 g2 = mix(vec2(0.5), inv, 0.95);
    vec2 g3 = mix(vec2(0.5), inv, 1.32);
    float edgeMask = 1.0 - smoothstep(0.08, 0.75, length(uv - 0.5));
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
    vec3 sceneGhosts = (c1 * vec3(0.96, 0.82, 0.62) * 0.40 + c2 * vec3(0.68, 0.86, 0.80) * 0.36 + c3 * vec3(0.96, 0.68, 0.52) * 0.24 + b.rgb * 0.25) * edgeMask;
    vec3 procGhosts = proceduralGhostChain(uv, src, aspect) * 0.55;
    return (sceneGhosts + procGhosts) * strength;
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
  } else if (flareMode == 9) {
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
  } else if (flareMode == 11) {
    // rainbow-ring (11): prismatic spectral halo ring around flare source
    float ring = exp(-pow((d - 0.22) / 0.025, 2.0));
    float hue = clamp((d - 0.22) / 0.06 + 0.5, 0.0, 1.0);
    vec3 spectral = hsv2rgb(vec3(hue * 0.85, 0.85, 1.0));
    vec3 core = exp(-d * d * 24.0) * vec3(1.0, 0.94, 0.84) * 0.42;
    return (spectral * ring * 0.85 + core + b.rgb * 0.22) * strength;
  } else if (flareMode == 12) {
    // bokeh-orbs (12): 7 soft multi-color floating bokeh discs biased to upper frame
    vec3 orbs = vec3(0.0);
    for (int i = 0; i < 7; i++) {
      float fi = float(i);
      float rx = hash21(vec2(fi * 1.7 + 0.3, seed * 0.13 + 1.1));
      float ry = hash21(vec2(fi * 2.9 + 5.1, seed * 0.19 + 3.7));
      float rr = hash21(vec2(fi * 4.3 + 2.7, seed * 0.23 + 7.3));
      vec2 pos = vec2(0.08 + rx * 0.84, 0.08 + ry * 0.54);
      float rad = 0.04 + rr * 0.06;
      float od = length((uv - pos) * aspect);
      float fill = 1.0 - smoothstep(rad * 0.72, rad, od);
      float rim = exp(-pow((od - rad * 0.88) / (rad * 0.16), 2.0));
      float disc = fill * 0.65 + rim * 0.55;
      float p = mod(fi, 4.0);
      vec3 col = vec3(0.42, 0.86, 1.0);
      if (p > 0.5 && p < 1.5) col = vec3(1.0, 0.46, 0.82);
      else if (p >= 1.5 && p < 2.5) col = vec3(1.0, 0.76, 0.36);
      else if (p >= 2.5) col = vec3(0.68, 0.50, 1.0);
      orbs += col * disc * 0.18;
    }
    return (orbs + b.rgb * 0.20) * strength;
  }
  return vec3(0.0);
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

  vec2 uv = screenUv + (sampleFrameUv - frameUv) * frameRect.zw;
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

vec3 applyGpuGelAndDust(
  vec3 c,
  vec2 frameUv,
  int lensMode,
  float strength,
  float seed
) {
  vec2 centered = frameUv - 0.5;
  float r2 = dot(centered, centered);

  // A radial effect is intentional only when the photographer chooses a stylized gel.
  if (lensMode >= 5 && lensMode <= 7 && strength > 0.001) {
    float flashAmt = strength * 0.85;
    int gelMode = lensMode - 4;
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
      float speck = 1.0 - smoothstep(0.02, 0.085, d);
      c = mix(c, vec3(0.96, 0.95, 0.92), speck * 0.72 * strength);
    }
  }
  return c;
}
`;
