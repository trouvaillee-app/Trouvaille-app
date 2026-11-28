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

function paintLeaks(ctx: CanvasRenderingContext2D, profiles: Leak[], seed: number) {
  const { width, height } = ctx.canvas;
  const random = randomGenerator(seed + 17);
  const drift = (random() - .5) * .17;
  const phase = random() * Math.PI * 2;
  const image = ctx.createImageData(width, height);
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

function drawFlare(ctx: CanvasRenderingContext2D, frame: OpticsFrame, source: OpticsSource, profile: Flare) {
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
}

export function drawAdaptiveOptics(
  ctx: CanvasRenderingContext2D, frame: OpticsFrame, optics: FilmOptics,
  source: OpticsSource | undefined, alpha: number, seed: number,
) {
  const leak = optics.leak && leaks[optics.leak];
  const flare = optics.flare && flares[optics.flare];
  const patina = optics.patina && patinas[optics.patina];
  if (!leak && !flare && !patina) return;
  const document = ctx.canvas.ownerDocument;
  ctx.save();
  ctx.translate(frame.x, frame.y);
  ctx.beginPath();
  ctx.rect(0, 0, frame.width, frame.height);
  ctx.clip();
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = "screen";
  if (flare && source) drawFlare(ctx, frame, source, flare);
  if (leak && optics.leak) {
    const layer = makeTextureLayer(document, optics.leak, frame, seed, (target) => paintLeaks(target, leak, seed));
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
  if (patina && optics.patina) {
    const layer = makeTextureLayer(document, optics.patina, frame, seed, (target) => paintPatina(target, patina, seed));
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = alpha;
    if (layer) ctx.drawImage(layer, 0, 0, frame.width, frame.height);
  }
  ctx.restore();
}
