import { scanFields, type ScanPatina } from "./scanPatinaFields";
import type { FilmOptics } from "./filmOptics";
import type { OpticsFrame } from "./filmOpticsRenderer";
import { analyzeOpticLight, blurLightMask, smoothstep, type OpticLight } from "./opticsScene";

type RGB = [number, number, number];

export interface OpticsSource extends OpticsFrame {
  image: CanvasImageSource;
}

type Edge = "left" | "right" | "bottom" | "top";
interface Leak {
  edge: Edge;
  tint: RGB;
  core: RGB;
  reach: number;
  strength: number;
  center: number;
  spread: number;
  slant?: number;
  breaks?: number;
  dye?: number;
}

const leaks: Record<string, Leak[]> = {
  "edge-leak": [{ edge: "left", tint: [223, 91, 28], core: [255, 211, 149], reach: .29, strength: .71, center: .63, spread: .47 }],
  "rose-leak": [{ edge: "top", tint: [183, 55, 100], core: [255, 174, 162], reach: .35, strength: .80, center: .75, spread: .36, slant: .08, dye: .35 }],
  "cool-edge": [{ edge: "right", tint: [34, 101, 156], core: [164, 224, 241], reach: .25, strength: .61, center: .43, spread: .51, dye: .19 }],
  "gate-fog": [{ edge: "bottom", tint: [173, 132, 102], core: [255, 232, 192], reach: .34, strength: .65, center: .28, spread: .61 }],
  "window-veil": [{ edge: "left", tint: [193, 128, 74], core: [255, 223, 178], reach: .44, strength: .71, center: .30, spread: .41, slant: .34, dye: .17 }],
  "split-gate": [
    { edge: "left", tint: [183, 53, 34], core: [246, 158, 102], reach: .27, strength: .60, center: .76, spread: .30 },
    { edge: "right", tint: [28, 100, 117], core: [126, 202, 206], reach: .24, strength: .57, center: .22, spread: .28 },
  ],
  "frame-seam": [{ edge: "left", tint: [187, 66, 44], core: [255, 181, 89], reach: .115, strength: .86, center: .50, spread: .70, breaks: 1.1 }],
  "leader-flash": [{ edge: "bottom", tint: [235, 112, 32], core: [255, 239, 200], reach: .39, strength: .98, center: .63, spread: .48, slant: -.16 }],
  "film-burn": [{ edge: "right", tint: [205, 39, 22], core: [255, 221, 151], reach: .46, strength: 1, center: .40, spread: .70, breaks: .58, dye: .27 }],
  "perforation": [{ edge: "right", tint: [189, 36, 41], core: [255, 175, 99], reach: .25, strength: .93, center: .51, spread: .60, breaks: 6.4 }],
  "rainbow-leak": [{ edge: "left", tint: [88, 178, 245], core: [255, 198, 134], reach: .42, strength: .88, center: .36, spread: .52, slant: .28, dye: .22 }],
  "green-fog": [{ edge: "bottom", tint: [26, 133, 76], core: [184, 245, 204], reach: .42, strength: .84, center: .22, spread: .54 }],
  "violet-burn": [{ edge: "left", tint: [108, 26, 199], core: [245, 199, 255], reach: .46, strength: .96, center: .46, spread: .68, breaks: .52, dye: .28 }],
  "double-strip": [
    { edge: "top", tint: [245, 122, 31], core: [255, 230, 173], reach: .22, strength: .86, center: .50, spread: .75 },
    { edge: "bottom", tint: [36, 143, 219], core: [184, 240, 255], reach: .22, strength: .86, center: .50, spread: .75 },
  ],
};

interface Flare {
  tint: RGB;
  radius: number;
  gain: number;
  streak?: [length: number, height: number, angle: number];
  ghost?: "ring" | "prism";
  glare?: number;
  rim?: boolean;
  star?: boolean;
}

const flares: Record<string, Flare> = {
  diffusion: { tint: [248, 245, 235], radius: .056, gain: 1.06 },
  "highlight-halo": { tint: [248, 92, 52], radius: .031, gain: 1.25, rim: true },
  "soft-mist": { tint: [238, 237, 231], radius: .115, gain: 1.23 },
  "sun-glare": { tint: [255, 217, 171], radius: .087, gain: 1.27, glare: .42 },
  "lens-ghost": { tint: [240, 215, 182], radius: .035, gain: .90, ghost: "ring" },
  "prism-glass": { tint: [198, 220, 247], radius: .032, gain: .83, ghost: "prism" },
  "blue-streak": { tint: [126, 184, 255], radius: .038, gain: .82, streak: [.51, .014, 0] },
  "gold-streak": { tint: [255, 185, 105], radius: .044, gain: .96, streak: [.41, .019, 0], ghost: "ring" },
  "star-filter": { tint: [255, 232, 195], radius: .028, gain: .85, star: true },
  "tungsten-trail": { tint: [255, 132, 69], radius: .053, gain: .91, streak: [.35, .026, -.12], glare: .17 },
  "rainbow-ring": { tint: [180, 224, 255], radius: .048, gain: .96, ghost: "prism", glare: .32 },
  "bokeh-orbs": { tint: [192, 212, 255], radius: .062, gain: .92, ghost: "ring" },
};

interface Patina {
  dust?: number;
  dark?: number;
  grain?: number;
  edge?: number;
  fade?: number;
  fibers?: number;
  wear?: number;
  bands?: number;
  scan?: ScanPatina;
}

const patinas: Record<string, Patina> = {
  "silver-scan": { scan: "silver-scan", dust: 8 },
  "edge-mark": { scan: "edge-mark", dust: 12 },
  "fiber-paper": { scan: "fiber-paper" },
  "scan-dust": { dust: 43 },
  "negative-dust": { dust: 52, dark: .91 },
  hairline: { dust: 24, fibers: 5 },
  "paper-fiber": { dust: 33, dark: .58, grain: .29, fibers: 8 },
  "matte-print": { dust: 22, grain: .24, edge: .07, fade: .25 },
  "corner-burn": { edge: .54 },
  "contact-print": { dust: 49, grain: .36, edge: .32, fibers: 4 },
  "archive-print": { dust: 57, grain: .22, edge: .31, fade: .36, wear: 5 },
  "film-scuffs": { dust: 29, dark: .36, fibers: 6, wear: 9, edge: .11 },
  "scan-lines": { dust: 30, grain: .13, fibers: 4, bands: 8 },
};

function randomGenerator(seed: number) {
  let value = seed >>> 0;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function fillEllipse(
  ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number,
  tint: RGB, opacity: number, angle = 0, ring = false,
) {
  if (opacity <= .002) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(width, height);
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  const color = (weight: number) => "rgba(" + tint.join(",") + "," + Math.min(1, opacity * weight) + ")";
  gradient.addColorStop(0, color(ring ? .08 : 1));
  gradient.addColorStop(.35, color(ring ? .14 : .47));
  gradient.addColorStop(.70, color(ring ? .72 : .07));
  gradient.addColorStop(.86, color(ring ? .28 : .012));
  gradient.addColorStop(1, color(0));
  ctx.fillStyle = gradient;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

const textures = new Map<string, HTMLCanvasElement>();

function makeTextureLayer(
  document: Document, id: string, frame: OpticsFrame, seed: number, paint: (ctx: CanvasRenderingContext2D) => void,
) {
  const scale = 384 / Math.max(frame.width, frame.height);
  const width = Math.max(1, Math.round(frame.width * scale));
  const height = Math.max(1, Math.round(frame.height * scale));
  const key = [id, width, height, seed].join(":");
  const cached = textures.get(key);
  if (cached) {
    textures.delete(key);
    textures.set(key, cached);
    return cached;
  }
  const layer = document.createElement("canvas");
  layer.width = width;
  layer.height = height;
  const ctx = layer.getContext("2d");
  if (!ctx) return undefined;
  paint(ctx);
  if (textures.size >= 36) textures.delete(textures.keys().next().value!);
  textures.set(key, layer);
  return layer;
}

function hsvToRgb255(h: number, s: number, v: number): RGB {
  const hue = ((h % 1) + 1) % 1;
  const i = Math.floor(hue * 6);
  const f = hue * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  let r = v;
  let g = t;
  let b = p;
  if (i % 6 === 1) { r = q; g = v; b = p; }
  else if (i % 6 === 2) { r = p; g = v; b = t; }
  else if (i % 6 === 3) { r = p; g = q; b = v; }
  else if (i % 6 === 4) { r = t; g = p; b = v; }
  else if (i % 6 === 5) { r = v; g = p; b = q; }
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

const SUPPORTED_LENSES = new Set([
  "swirl-soft",
  "holga",
  "prism-lens",
  "dust-specks",
  "fisheye",
  "flash-gel-warm",
  "flash-gel-party",
  "flash-gel-cyber",
]);

function paintLeaks(ctx: CanvasRenderingContext2D, presetId: string, profiles: Leak[], seed: number) {
  const { width, height } = ctx.canvas;
  const random = randomGenerator(seed + 17);
  const drift = (random() - .5) * .17;
  const phase = random() * Math.PI * 2;
  const image = ctx.createImageData(width, height);
  if (presetId === "rainbow-leak") {
    const shift = (seed % 97) * 0.013;
    for (let y = 0; y < height; y++) {
      const v = (y + .5) / height;
      for (let x = 0; x < width; x++) {
        const u = (x + .5) / width;
        const wave = Math.sin(u * 9 + v * 7 + phase) * 0.045 + Math.sin(v * 14 - phase) * 0.025;
        const t = u * 0.8 + v * 0.6 + wave;
        const band = Math.exp(-(((t - (0.30 + drift * 0.35)) / 0.22) ** 2)) * (0.68 + 0.32 * Math.sin(v * 8 + phase));
        const alpha = Math.min(0.88, band * 0.86);
        if (alpha < 0.004) continue;
        const [rr, gg, bb] = hsvToRgb255(t * 1.55 + shift, 0.78, 1);
        const pixel = (y * width + x) * 4;
        image.data[pixel] = rr;
        image.data[pixel + 1] = gg;
        image.data[pixel + 2] = bb;
        image.data[pixel + 3] = alpha * 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    return;
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = (x + .5) / width;
      const v = (y + .5) / height;
      let opacity = 0;
      let r = 0;
      let g = 0;
      let b = 0;
      for (const profile of profiles) {
        const sideways = profile.edge === "left" || profile.edge === "right";
        const along = sideways ? v : u;
        const fromEdge = profile.edge === "left" ? u : profile.edge === "right" ? 1 - u : profile.edge === "top" ? v : 1 - v;
        const wave = Math.sin(along * 17 + phase) * .10 + Math.sin(along * 8 - phase) * .16;
        const distance = Math.max(0, fromEdge + (along - profile.center) * (profile.slant ?? 0));
        const run = Math.pow(Math.max(0, 1 - Math.abs(along - profile.center - drift) / profile.spread), .60);
        const travel = distance / (profile.reach * (1 + wave));
        const feather = 1 - smoothstep(.025, 1, travel);
        const burn = (1 - smoothstep(0, .54, travel)) * (.38 + run * .62);
        const breakup = profile.breaks ? .42 + .58 * smoothstep(-.65, .9, Math.sin(along * Math.PI * 2 * profile.breaks + phase)) : 1;
        const alpha = feather * feather * run * breakup * profile.strength * (.87 + random() * .13);
        opacity += alpha;
        r += alpha * (profile.tint[0] + burn * (profile.core[0] - profile.tint[0]));
        g += alpha * (profile.tint[1] + burn * (profile.core[1] - profile.tint[1]));
        b += alpha * (profile.tint[2] + burn * (profile.core[2] - profile.tint[2]));
      }
      const pixel = (y * width + x) * 4;
      if (opacity < .001) continue;
      image.data[pixel] = r / opacity;
      image.data[pixel + 1] = g / opacity;
      image.data[pixel + 2] = b / opacity;
      image.data[pixel + 3] = Math.min(1, opacity) * 255;
    }
  }
  ctx.putImageData(image, 0, 0);
}

function paintScan(ctx: CanvasRenderingContext2D, scan: ScanPatina, seed: number) {
  const map = ctx.canvas.ownerDocument.createElement("canvas");
  map.width = map.height = 64;
  const surface = map.getContext("2d")!;
  const rgba = surface.createImageData(64, 64);
  const field = atob(scanFields[scan]);
  for (let i = 0; i < field.length; i++) {
    const value = field.charCodeAt(i) - 128;
    const pixel = i * 4;
    const base = value < 0 ? 17 : 231;
    rgba.data[pixel] = base;
    rgba.data[pixel + 1] = base;
    rgba.data[pixel + 2] = base;
    rgba.data[pixel + 3] = Math.min(98, Math.abs(value) * (scan === "silver-scan" ? .52 : .82));
  }
  surface.putImageData(rgba, 0, 0);
  const { width, height } = ctx.canvas;
  ctx.save();
  if (seed % 2 === 0) {
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(map, 0, 0, width, height);
  ctx.restore();
}

function paintPatina(ctx: CanvasRenderingContext2D, profile: Patina, seed: number) {
  const { width, height } = ctx.canvas;
  const unit = Math.min(width, height);
  const random = randomGenerator(seed + 91);
  if (profile.scan) paintScan(ctx, profile.scan, seed);
  if (profile.grain || profile.edge || profile.fade) {
    const pixels = ctx.createImageData(width, height);
    const phase = random() * 6;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const u = (x + .5) / width;
        const v = (y + .5) / height;
        const radius = Math.hypot((u - .51) * 1.32, (v - .49) * 1.32);
        const edge = smoothstep(.43, .96, radius);
        const grain = (random() - .5) * (profile.grain ?? 0) * .38;
        const stain = smoothstep(.73, .99, radius + .042 * Math.sin(v * 19 + u * 8 + phase)) * (profile.fade ?? 0);
        const offset = (y * width + x) * 4;
        const paper = grain + stain - edge * (profile.edge ?? 0);
        pixels.data[offset] = paper > 0 ? 232 : 23;
        pixels.data[offset + 1] = paper > 0 ? 220 : 21;
        pixels.data[offset + 2] = paper > 0 ? 201 : 20;
        pixels.data[offset + 3] = Math.min(.8, Math.abs(paper)) * 255;
      }
    }
    ctx.putImageData(pixels, 0, 0);
  }

  for (let i = 0; i < (profile.dust ?? 0); i++) {
    const u = random();
    const v = random();
    const margin = Math.max(Math.abs(u - .5), Math.abs(v - .5)) * 2;
    const large = random() > .84 && margin > .55;
    const radius = (.0014 + (large ? .006 : .0025) * random()) * unit;
    const alpha = (.08 + random() * (large ? .32 : .22)) * (.35 + margin * .65);
    ctx.fillStyle = (random() < (profile.dark ?? .29) ? "rgba(19,17,16," : "rgba(240,233,217,") + alpha + ")";
    ctx.beginPath();
    ctx.ellipse(u * width, v * height, radius, radius * (.45 + random() * .65), random() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }

  for (let i = 0; i < (profile.fibers ?? 0) + (profile.wear ?? 0); i++) {
    const scuff = i >= (profile.fibers ?? 0);
    const x = (i % 2 ? .04 + random() * .16 : .80 + random() * .16) * width;
    const y = random() * height;
    const length = unit * (scuff ? .025 + random() * .085 : .04 + random() * .14);
    const offsetX = (random() - .46) * length * (scuff ? 1.3 : .11);
    const alpha = .09 + random() * (scuff ? .15 : .11);
    const ink = ctx.createLinearGradient(x, y, x + offsetX, y + length);
    ink.addColorStop(0, "rgba(241,229,207,0)");
    ink.addColorStop(.27, "rgba(241,229,207," + alpha + ")");
    ink.addColorStop(.72, "rgba(241,229,207," + alpha * .66 + ")");
    ink.addColorStop(1, "rgba(241,229,207,0)");
    ctx.strokeStyle = ink;
    ctx.lineWidth = unit * (scuff ? .0020 : .0012);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + offsetX * .38 + (random() - .5) * 4, y + length * .52, x + offsetX, y + length);
    ctx.stroke();
  }

  for (let i = 0; i < (profile.bands ?? 0); i++) {
    const x = random() * width * .65;
    const y = random() * height;
    const length = Math.min(width - x, width * (.20 + random() * .41));
    const gradient = ctx.createLinearGradient(x, 0, x + length, 0);
    gradient.addColorStop(0, "rgba(249,246,234,0)");
    gradient.addColorStop(.45, "rgba(249,246,234,.16)");
    gradient.addColorStop(1, "rgba(249,246,234,0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(x, y, length, .65 + random());
  }
}

const sceneBuffers = new WeakMap<Document, { sample: HTMLCanvasElement; glow: HTMLCanvasElement }>();

function getSceneBuffers(document: Document) {
  let buffers = sceneBuffers.get(document);
  if (!buffers) {
    buffers = { sample: document.createElement("canvas"), glow: document.createElement("canvas") };
    sceneBuffers.set(document, buffers);
  }
  return buffers;
}

function drawGhosts(ctx: CanvasRenderingContext2D, light: OpticLight, frame: OpticsFrame, spectral: boolean) {
  const unit = Math.min(frame.width, frame.height);
  const distance = Math.hypot(light.x - .5, light.y - .5);
  if (distance < .035) return;
  const lensAxis = Math.atan2(.5 - light.y, .5 - light.x);
  const tints: RGB[] = spectral ? [[111, 177, 244], [175, 218, 191], [237, 151, 120]] : [[226, 190, 131], [134, 178, 165], [220, 154, 117]];
  [1.14, 1.52, 1.81].forEach((t, i) => {
    const x = (light.x + (.5 - light.x) * t) * frame.width;
    const y = (light.y + (.5 - light.y) * t) * frame.height;
    const radius = unit * [.071, .031, .097][i];
    fillEllipse(ctx, x, y, radius, radius * (spectral ? .78 : .99), tints[i], light.strength * (spectral ? .31 : .25), lensAxis, i !== 1);
  });
}

function drawFlare(
  ctx: CanvasRenderingContext2D, frame: OpticsFrame, source: OpticsSource, profile: Flare, presetId: string, seed: number,
) {
  const { sample, glow } = getSceneBuffers(ctx.canvas.ownerDocument);
  const scale = Math.min(1, 128 / Math.max(frame.width, frame.height));
  const width = Math.max(1, Math.round(frame.width * scale));
  const height = Math.max(1, Math.round(frame.height * scale));
  if (sample.width !== width) sample.width = width;
  if (sample.height !== height) sample.height = height;
  const sampleContext = sample.getContext("2d", { willReadFrequently: true });
  if (!sampleContext) return;
  sampleContext.clearRect(0, 0, width, height);
  sampleContext.drawImage(source.image, source.x, source.y, source.width, source.height, 0, 0, width, height);
  const { mask, lights, average } = analyzeOpticLight(sampleContext.getImageData(0, 0, width, height).data, width, height);
  const unit = Math.min(frame.width, frame.height);
  const radius = Math.max(1, Math.round(Math.min(width, height) * profile.radius));
  const spread = blurLightMask(blurLightMask(mask, width, height, radius, radius), width, height, radius, radius);
  if (glow.width !== width) glow.width = width;
  if (glow.height !== height) glow.height = height;
  const glowContext = glow.getContext("2d");
  if (!glowContext) return;
  const layer = glowContext.createImageData(width, height);
  for (let i = 0; i < spread.length; i++) {
    const energy = Math.max(0, spread[i] - (profile.rim ? mask[i] * .78 : 0));
    const alpha = Math.min(.66, Math.pow(energy, .8) * profile.gain);
    const p = i * 4;
    layer.data[p] = profile.tint[0];
    layer.data[p + 1] = profile.tint[1];
    layer.data[p + 2] = profile.tint[2];
    layer.data[p + 3] = alpha * 255;
  }
  glowContext.putImageData(layer, 0, 0);
  ctx.drawImage(glow, 0, 0, frame.width, frame.height);

  for (const light of lights.slice(0, 3)) {
    const x = light.x * frame.width;
    const y = light.y * frame.height;
    const strength = light.strength * (1 - smoothstep(.44, .91, average) * .73);
    if (profile.streak) {
      const [length, softness, angle] = profile.streak;
      fillEllipse(ctx, x, y, frame.width * length, unit * softness * 2.5, profile.tint, strength * .27, angle);
      fillEllipse(ctx, x, y, frame.width * length * .87, unit * softness * .53, profile.tint, strength * .85, angle);
    }
    if (profile.star) {
      for (const angle of [.32, Math.PI / 2 + .32]) {
        fillEllipse(ctx, x, y, unit * .22, unit * .010, profile.tint, strength * .70, angle);
      }
    }
    if (profile.glare) {
      fillEllipse(ctx, x, y, unit * .30, unit * .25, profile.tint, strength * profile.glare);
    }
  }
  if (profile.ghost && lights[0]) drawGhosts(ctx, lights[0], frame, profile.ghost === "prism");
  // Ensure procedural-signature flares still deliver their signature optical accents on low-contrast scenes
  if (
    lights.length === 0 &&
    (presetId === "sun-glare" || presetId === "rainbow-ring" || presetId === "bokeh-orbs" || presetId === "lens-ghost")
  ) {
    drawProceduralFlare(ctx, frame, presetId, profile, seed, 0.72);
  }
}

function getSeededFlareAnchor(seed: number): [number, number] {
  const frac = (v: number) => v - Math.floor(v);
  const sx = frac(seed * 0.137) >= 0.5 ? 0.78 : 0.22;
  const sy = 0.14 + 0.08 * frac(seed * 0.071);
  return [sx, sy];
}

function drawProceduralGhostChain(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  frame: OpticsFrame,
  gain: number,
) {
  const unit = Math.min(frame.width, frame.height);
  const ix = 1 - sx;
  const iy = 1 - sy;
  const discs: readonly [number, number, RGB, boolean][] = [
    [0.35, 0.036, [122, 224, 255], true],
    [0.70, 0.056, [255, 194, 138], false],
    [1.05, 0.044, [138, 240, 184], true],
    [1.40, 0.074, [148, 214, 255], true],
  ];
  for (const [t, rad, tint, ring] of discs) {
    const x = (sx + (ix - sx) * t) * frame.width;
    const y = (sy + (iy - sy) * t) * frame.height;
    fillEllipse(ctx, x, y, unit * rad, unit * rad, tint, 0.36 * gain, 0, ring);
  }
}

/**
 * Procedural optical flare layer matching `computeGpuOpticalFlare` (opticalEffects.ts)
 * for live native-Metal viewfinder overlays (where scene pixels stay on the Metal GPU).
 */
function drawProceduralFlare(
  ctx: CanvasRenderingContext2D,
  frame: OpticsFrame,
  presetId: string,
  profile: Flare,
  seed: number,
  gain = 1,
) {
  const unit = Math.min(frame.width, frame.height);
  const [sx, sy] = getSeededFlareAnchor(seed);
  const ax = sx * frame.width;
  const ay = sy * frame.height;

  if (presetId === "sun-glare") {
    fillEllipse(ctx, ax, ay, unit * 0.44, unit * 0.42, [255, 206, 142], 0.42 * gain);
    fillEllipse(ctx, ax, ay, unit * 0.19, unit * 0.18, [255, 240, 206], 0.72 * gain);
    drawProceduralGhostChain(ctx, sx, sy, frame, gain);
    return;
  }

  if (presetId === "rainbow-ring") {
    fillEllipse(ctx, ax, ay, unit * 0.16, unit * 0.16, [255, 240, 214], 0.46 * gain);
    const ringR = unit * 0.23;
    const bands: readonly [number, RGB][] = [
      [0.86, [118, 218, 255]],
      [0.93, [120, 240, 186]],
      [1.00, [255, 224, 118]],
      [1.07, [255, 134, 156]],
      [1.13, [186, 132, 255]],
    ];
    for (const [scale, tint] of bands) {
      fillEllipse(ctx, ax, ay, ringR * scale, ringR * scale, tint, 0.34 * gain, 0, true);
    }
    return;
  }

  if (presetId === "bokeh-orbs") {
    const rng = randomGenerator(seed + 409);
    const palette: readonly RGB[] = [
      [108, 220, 255],
      [255, 118, 210],
      [255, 194, 92],
      [174, 128, 255],
    ];
    for (let i = 0; i < 7; i++) {
      const px = (0.08 + rng() * 0.84) * frame.width;
      const py = (0.08 + rng() * 0.56) * frame.height;
      const rad = unit * (0.045 + rng() * 0.065);
      const col = palette[i % palette.length];
      fillEllipse(ctx, px, py, rad, rad, col, 0.24 * gain, 0, false);
      fillEllipse(ctx, px, py, rad * 1.04, rad * 1.04, col, 0.34 * gain, 0, true);
    }
    return;
  }

  if (presetId === "lens-ghost" || presetId === "prism-glass") {
    fillEllipse(ctx, ax, ay, unit * 0.24, unit * 0.22, profile.tint, 0.28 * gain);
    drawGhosts(ctx, { x: sx, y: sy, strength: 0.92 * gain }, frame, presetId === "prism-glass");
    drawProceduralGhostChain(ctx, sx, sy, frame, 0.65 * gain);
    return;
  }

  if (presetId === "blue-streak" || presetId === "gold-streak" || presetId === "tungsten-trail") {
    const angle = presetId === "tungsten-trail" ? -0.26 : 0;
    const tint: RGB = presetId === "blue-streak"
      ? [126, 188, 255]
      : presetId === "gold-streak"
        ? [255, 194, 112]
        : [255, 138, 72];
    const core: RGB = presetId === "blue-streak" ? [228, 246, 255] : [255, 240, 210];
    const syStreak = frame.height * (0.28 + 0.12 * (((seed * 0.071) % 1 + 1) % 1));
    fillEllipse(ctx, frame.width * 0.5, syStreak, frame.width * 0.62, unit * 0.048, tint, 0.34 * gain, angle);
    fillEllipse(ctx, ax, syStreak, frame.width * 0.54, unit * 0.016, core, 0.62 * gain, angle);
    fillEllipse(ctx, ax, syStreak, unit * 0.09, unit * 0.08, core, 0.48 * gain);
    return;
  }

  if (presetId === "star-filter") {
    // Delicate specular cross-screen diffraction glint for live native Metal overlay (never loud fake X-stars)
    const x = sx * frame.width;
    const y = (sy + 0.05) * frame.height;
    fillEllipse(ctx, x, y, unit * 0.055, unit * 0.055, [255, 246, 224], 0.32 * gain);
    for (const angle of [Math.PI * 0.25, -Math.PI * 0.25]) {
      fillEllipse(ctx, x, y, unit * 0.20, unit * 0.006, [255, 246, 226], 0.38 * gain, angle);
    }
    return;
  }

  if (presetId === "highlight-halo") {
    // Crimson-amber emulsion rim halation accent (pairs with native Metal halation boost)
    fillEllipse(ctx, ax, ay, unit * 0.36, unit * 0.34, [248, 76, 36], 0.34 * gain);
    fillEllipse(ctx, frame.width * (1 - sx), frame.height * 0.24, unit * 0.28, unit * 0.26, [255, 118, 54], 0.22 * gain);
    return;
  }

  // diffusion / soft-mist: creamy atmospheric Pro-Mist veiling haze (pairs with native Metal bloom boost)
  const veilGain = presetId === "soft-mist" ? 0.34 : 0.26;
  fillEllipse(ctx, frame.width * 0.5, frame.height * 0.28, frame.width * 0.68, frame.height * 0.48, profile.tint, veilGain * gain);
  fillEllipse(ctx, ax, ay, unit * 0.34, unit * 0.30, [255, 248, 234], 0.22 * gain);
}

/**
 * Renders physical Lens optical presets (Plastic Lens / Holga, Prism, Neg Dust, plus legacy lenses)
 * into a cached texture layer for both live native-Metal viewfinder overlays and CPU fallback renders.
 */
function paintLens(ctx: CanvasRenderingContext2D, presetId: string, seed: number) {
  const { width, height } = ctx.canvas;
  const unit = Math.min(width, height);
  const rng = randomGenerator(seed + 701);

  if (presetId === "swirl-soft") {
    // Helios 58mm f/2: clear sharp center, subtle tangential Petzval arc swirl halos & warm single-coated optical edge glow
    const cx = width * 0.5;
    const cy = height * 0.5;
    const outerR = Math.hypot(cx, cy);
    const vig = ctx.createRadialGradient(cx, cy, unit * 0.30, cx, cy, outerR * 1.04);
    vig.addColorStop(0, "rgba(18, 14, 10, 0)");
    vig.addColorStop(0.68, "rgba(16, 12, 9, 0.08)");
    vig.addColorStop(1, "rgba(10, 8, 6, 0.28)");
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    ctx.globalCompositeOperation = "screen";
    // Subtle pearlescent tangential cat's-eye arcs around outer perimeter
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + (seed % 7) * 0.17;
      const rx = cx + Math.cos(a) * width * 0.40;
      const ry = cy + Math.sin(a) * height * 0.40;
      const tangAngle = a + Math.PI * 0.5;
      fillEllipse(ctx, rx, ry, unit * 0.22, unit * 0.065, [255, 242, 220], 0.12, tangAngle);
    }
    fillEllipse(ctx, cx, cy * 0.88, unit * 0.46, unit * 0.42, [255, 246, 230], 0.10);
    ctx.restore();
    return;
  }

  if (presetId === "holga") {
    // Plastic Lens: clear sharp center, authentic heavy corner falloff + subtle lateral chromatic edge rim
    const cx = width * 0.5;
    const cy = height * 0.5;
    const outerR = Math.hypot(cx, cy);
    const vig = ctx.createRadialGradient(cx, cy, unit * 0.26, cx, cy, outerR * 1.04);
    vig.addColorStop(0, "rgba(10, 8, 7, 0)");
    vig.addColorStop(0.52, "rgba(12, 10, 9, 0.14)");
    vig.addColorStop(0.78, "rgba(10, 8, 7, 0.44)");
    vig.addColorStop(1, "rgba(6, 5, 5, 0.72)");
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    ctx.globalCompositeOperation = "screen";
    fillEllipse(ctx, width * 0.04, height * 0.48, width * 0.18, height * 0.62, [74, 198, 236], 0.20);
    fillEllipse(ctx, width * 0.96, height * 0.52, width * 0.18, height * 0.62, [242, 102, 134], 0.20);
    ctx.restore();
    return;
  }

  if (presetId === "prism-lens") {
    // Multi-facet refractive crystal glass edge caustics & angled dispersion bands
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    const facets: readonly [number, number, number, number, RGB, number, number][] = [
      [0.09, 0.36, 0.22, 0.56, [112, 196, 255], 0.34, 0.16],
      [0.14, 0.34, 0.14, 0.50, [176, 134, 255], 0.28, 0.18],
      [0.18, 0.38, 0.10, 0.44, [255, 206, 132], 0.24, 0.18],
      [0.90, 0.62, 0.22, 0.54, [255, 138, 168], 0.30, -0.15],
      [0.85, 0.60, 0.14, 0.46, [120, 228, 224], 0.28, -0.17],
    ];
    for (const [fx, fy, rx, ry, col, op, ang] of facets) {
      fillEllipse(ctx, width * fx, height * fy, width * rx, height * ry, col, op, ang);
    }
    // Soft refractive glass facet bevel ribbons along left & right prism cuts
    fillEllipse(ctx, width * 0.17, height * 0.5, width * 0.035, height * 0.56, [224, 246, 255], 0.24, -0.09);
    fillEllipse(ctx, width * 0.84, height * 0.5, width * 0.032, height * 0.52, [255, 224, 236], 0.22, 0.08);
    ctx.restore();
    return;
  }

  if (presetId === "dust-specks") {
    // Sparse crisp negative dust specks & archival micro-lint (matching opticalEffects.ts mode 4)
    const count = 46;
    for (let i = 0; i < count; i++) {
      const x = rng() * width;
      const y = rng() * height;
      const hero = i < 10;
      const rx = unit * (hero ? 0.0032 + rng() * 0.0034 : 0.0014 + rng() * 0.0022);
      const ry = rx * (0.55 + rng() * 0.65);
      const dark = i % 6 === 0;
      const alpha = hero ? 0.56 + rng() * 0.34 : 0.28 + rng() * 0.36;
      ctx.fillStyle = dark ? `rgba(18, 16, 14, ${alpha * 0.72})` : `rgba(248, 245, 238, ${alpha})`;
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, rng() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    // 5 ultra-fine curved negative lint fibers
    for (let i = 0; i < 5; i++) {
      let fx = (0.06 + rng() * 0.88) * width;
      let fy = (0.06 + rng() * 0.88) * height;
      let dir = rng() * Math.PI * 2;
      const step = unit * (0.007 + rng() * 0.009);
      ctx.strokeStyle = i % 2 === 0 ? "rgba(248, 244, 234, 0.52)" : "rgba(26, 22, 18, 0.36)";
      ctx.lineWidth = Math.max(0.65, unit * 0.0018);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      for (let s = 0; s < 4; s++) {
        dir += (rng() - 0.5) * 1.1;
        const nx = fx + Math.cos(dir) * step;
        const ny = fy + Math.sin(dir) * step;
        ctx.lineTo(nx, ny);
        fx = nx;
        fy = ny;
      }
      ctx.stroke();
    }
    return;
  }

  if (presetId === "fisheye") {
    const cx = width * 0.5;
    const cy = height * 0.5;
    const r = Math.hypot(cx, cy);
    const vig = ctx.createRadialGradient(cx, cy, unit * 0.36, cx, cy, r);
    vig.addColorStop(0, "rgba(0,0,0,0)");
    vig.addColorStop(0.76, "rgba(6,7,9,0.22)");
    vig.addColorStop(1, "rgba(4,4,6,0.68)");
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, width, height);
    return;
  }

  // Legacy flash gels: center strobe hotspot + cool edge falloff
  const hot: RGB = presetId === "flash-gel-party"
    ? [255, 168, 178]
    : presetId === "flash-gel-cyber"
      ? [132, 212, 255]
      : [255, 224, 182];
  const cool: RGB = presetId === "flash-gel-cyber" ? [28, 36, 82] : [26, 40, 56];
  const vig = ctx.createRadialGradient(width * 0.5, height * 0.5, unit * 0.25, width * 0.5, height * 0.5, Math.hypot(width * 0.5, height * 0.5));
  vig.addColorStop(0, "rgba(0,0,0,0)");
  vig.addColorStop(1, `rgba(${cool.join(",")},0.42)`);
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, width, height);
  ctx.save();
  ctx.globalCompositeOperation = "screen";
  fillEllipse(ctx, width * 0.5, height * 0.5, unit * 0.45, unit * 0.45, hot, 0.28);
  ctx.restore();
}

export function drawAdaptiveOptics(
  ctx: CanvasRenderingContext2D, frame: OpticsFrame, optics: FilmOptics,
  source: OpticsSource | undefined, alpha: number, seed: number,
) {
  const leak = optics.leak && leaks[optics.leak];
  const flare = optics.flare && flares[optics.flare];
  const patina = optics.patina && patinas[optics.patina];
  const hasLens = Boolean(optics.lens && SUPPORTED_LENSES.has(optics.lens));
  if (!leak && !flare && !patina && !hasLens) return;
  const document = ctx.canvas.ownerDocument;
  ctx.save();
  ctx.translate(frame.x, frame.y);
  ctx.beginPath();
  ctx.rect(0, 0, frame.width, frame.height);
  ctx.clip();
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = "screen";
  if (flare && optics.flare) {
    if (source) drawFlare(ctx, frame, source, flare, optics.flare, seed);
    else drawProceduralFlare(ctx, frame, optics.flare, flare, seed);
  }
  if (leak && optics.leak) {
    ctx.globalCompositeOperation = "screen";
    ctx.globalAlpha = alpha;
    const layer = makeTextureLayer(document, optics.leak, frame, seed, (target) => paintLeaks(target, optics.leak!, leak, seed));
    if (layer) {
      ctx.drawImage(layer, 0, 0, frame.width, frame.height);
      const dye = leak[0].dye;
      if (dye) {
        ctx.globalCompositeOperation = "source-over";
        ctx.globalAlpha = alpha * dye;
        ctx.drawImage(layer, 0, 0, frame.width, frame.height);
      }
    }
  }
  if (hasLens && optics.lens) {
    const lensId = optics.lens;
    const layer = makeTextureLayer(document, `lens:${lensId}`, frame, seed, (target) => paintLens(target, lensId, seed));
    if (layer) {
      ctx.globalCompositeOperation = lensId === "prism-lens" ? "screen" : "source-over";
      ctx.globalAlpha = alpha;
      ctx.drawImage(layer, 0, 0, frame.width, frame.height);
    }
  }
  if (patina && optics.patina) {
    const layer = makeTextureLayer(document, optics.patina, frame, seed, (target) => paintPatina(target, patina, seed));
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = alpha;
    if (layer) ctx.drawImage(layer, 0, 0, frame.width, frame.height);
  }
  ctx.restore();
}
