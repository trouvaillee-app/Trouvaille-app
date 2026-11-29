// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";
import { parseCubeLutFile } from "@/lib/cubeLutParser";
import { evaluateFilmLab, srgbToOklab, type FilmLabHueBand, type FilmLabParams } from "@/lib/filmLab";
import { samplePrintLut } from "@/lib/printLut";
import { agxToneMapRGB, srgbToLinearChannel } from "@/lib/shaders/agxToneMap";
import { COLORCHECKER, loadRollSamples } from "./helpers/lookMetrics";

/**
 * Fits Trouvaille's own Film Lab parameter set to the *measured response* of a reference .cube look.
 * Nothing from the reference file is shipped: only our parametric recipe (curves/hue bands/tints) comes out.
 * Run: LOOK_FIT=1 LOOK_FIT_LUTS=<dir> LOOK_FIT_NAMES="Portra_400,Presetpro - Fuji Astia" LOOK_FIT_OUT=<dir>
 */
const HUE_CENTERS = [25, 55, 90, 140, 195, 250, 305, 350];

interface Dim { key: string; min: number; max: number; init: number }

const DIMS: Dim[] = [
  { key: "exposure", min: -0.35, max: 0.35, init: 0 },
  { key: "castR", min: -0.06, max: 0.06, init: 0 },
  { key: "castG", min: -0.06, max: 0.06, init: 0 },
  { key: "castB", min: -0.06, max: 0.06, init: 0 },
  { key: "gamma", min: 0.5, max: 0.72, init: 0.6 },
  { key: "gammaDR", min: -0.06, max: 0.06, init: 0 },
  { key: "gammaDB", min: -0.06, max: 0.06, init: 0 },
  { key: "crosstalk", min: 0, max: 0.35, init: 0.1 },
  { key: "printContrast", min: 0.8, max: 1.7, init: 1.1 },
  { key: "pbR", min: -0.06, max: 0.06, init: 0 },
  { key: "pbG", min: -0.06, max: 0.06, init: 0 },
  { key: "pbB", min: -0.06, max: 0.06, init: 0 },
  { key: "toe", min: 0.6, max: 1.9, init: 1 },
  { key: "shoulder", min: 0.6, max: 1.3, init: 0.9 },
  { key: "black", min: 0, max: 0.06, init: 0.01 },
  { key: "white", min: 0.95, max: 1, init: 0.99 },
  { key: "saturation", min: 0.6, max: 1.6, init: 1 },
  { key: "skinProtect", min: 0.2, max: 0.95, init: 0.6 },
  ...HUE_CENTERS.flatMap((c) => [
    { key: `hs${c}`, min: -35, max: 35, init: 0 },
    { key: `hc${c}`, min: 0.4, max: 2.0, init: 1 },
    { key: `hl${c}`, min: -0.1, max: 0.1, init: 0 },
  ]),
  { key: "ssR", min: -0.06, max: 0.06, init: 0 },
  { key: "ssG", min: -0.06, max: 0.06, init: 0 },
  { key: "ssB", min: -0.06, max: 0.06, init: 0 },
  { key: "shR", min: -0.06, max: 0.06, init: 0 },
  { key: "shG", min: -0.06, max: 0.06, init: 0 },
  { key: "shB", min: -0.06, max: 0.06, init: 0 },
];

function buildParams(v: Record<string, number>): FilmLabParams {
  const hue: FilmLabHueBand[] = HUE_CENTERS.map((c) => ({ at: c, width: 28, shift: v[`hs${c}`], chroma: v[`hc${c}`], light: v[`hl${c}`] }));
  return {
    exposure: v.exposure,
    cast: [v.castR, v.castG, v.castB],
    negGamma: [v.gamma + v.gammaDR, v.gamma, v.gamma + v.gammaDB],
    crosstalk: v.crosstalk,
    printContrast: v.printContrast,
    printBalance: [v.pbR, v.pbG, v.pbB],
    toe: v.toe,
    shoulder: v.shoulder,
    black: v.black,
    white: v.white,
    saturation: v.saturation,
    skinProtect: v.skinProtect,
    hue,
    split: { shadow: [v.ssR, v.ssG, v.ssB], highlight: [v.shR, v.shG, v.shB] },
  };
}

function gaussian(rng: () => number): number {
  return Math.sqrt(-2 * Math.log(Math.max(1e-12, rng()))) * Math.cos(2 * Math.PI * rng());
}

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Separable CMA-ES over normalized [0,1]^n. */
function optimize(n: number, f: (x: number[]) => number, x0: number[], gens: number, seed: number) {
  const rng = mulberry(seed);
  const lambda = 20;
  const mu = 10;
  const wRaw = Array.from({ length: mu }, (_, i) => Math.log(mu + 0.5) - Math.log(i + 1));
  const wSum = wRaw.reduce((a, b) => a + b, 0);
  const w = wRaw.map((x) => x / wSum);
  const mueff = 1 / w.reduce((a, b) => a + b * b, 0);
  const cc = (4 + mueff / n) / (n + 4 + (2 * mueff) / n);
  const cs = (mueff + 2) / (n + mueff + 5);
  const sepScale = (n + 2) / 3;
  const c1 = Math.min(1, (2 / ((n + 1.3) ** 2 + mueff)) * sepScale);
  const cmu = Math.min(1 - c1, ((2 * (mueff - 2 + 1 / mueff)) / ((n + 2) ** 2 + mueff)) * sepScale);
  const damps = 1 + 2 * Math.max(0, Math.sqrt((mueff - 1) / (n + 1)) - 1) + cs;
  const chiN = Math.sqrt(n) * (1 - 1 / (4 * n) + 1 / (21 * n * n));

  let m = x0.slice();
  let sigma = 0.22;
  const C = new Array(n).fill(1);
  const pc = new Array(n).fill(0);
  const ps = new Array(n).fill(0);
  let best = { x: x0.slice(), f: f(x0) };

  for (let g = 0; g < gens; g++) {
    const pop: { x: number[]; z: number[]; y: number[]; f: number }[] = [];
    for (let k = 0; k < lambda; k++) {
      const z = Array.from({ length: n }, () => gaussian(rng));
      const y = z.map((zi, i) => Math.sqrt(C[i]) * zi);
      const x = m.map((mi, i) => Math.min(1, Math.max(0, mi + sigma * y[i])));
      const fx = f(x);
      pop.push({ x, z, y, f: fx });
      if (fx < best.f) best = { x: x.slice(), f: fx };
    }
    pop.sort((a, b) => a.f - b.f);
    const yw = new Array(n).fill(0);
    const zw = new Array(n).fill(0);
    for (let i = 0; i < mu; i++) {
      for (let d = 0; d < n; d++) {
        yw[d] += w[i] * ((pop[i].x[d] - m[d]) / sigma);
        zw[d] += w[i] * pop[i].z[d];
      }
    }
    m = m.map((mi, d) => Math.min(1, Math.max(0, mi + sigma * yw[d])));
    let psNorm = 0;
    for (let d = 0; d < n; d++) {
      ps[d] = (1 - cs) * ps[d] + Math.sqrt(cs * (2 - cs) * mueff) * zw[d];
      psNorm += ps[d] * ps[d];
    }
    psNorm = Math.sqrt(psNorm);
    const hsig = psNorm / Math.sqrt(1 - (1 - cs) ** (2 * (g + 1))) / chiN < 1.4 + 2 / (n + 1) ? 1 : 0;
    for (let d = 0; d < n; d++) {
      pc[d] = (1 - cc) * pc[d] + hsig * Math.sqrt(cc * (2 - cc) * mueff) * yw[d];
      let rankMu = 0;
      for (let i = 0; i < mu; i++) {
        const yi = (pop[i].x[d] - m[d]) / sigma; // approx (m updated) – adequate for fitting
        rankMu += w[i] * yi * yi;
      }
      C[d] = Math.max(1e-6, (1 - c1 - cmu) * C[d] + c1 * pc[d] * pc[d] + cmu * Math.min(rankMu, 25 * C[d]));
    }
    sigma *= Math.exp((cs / damps) * (psNorm / chiN - 1));
    sigma = Math.min(0.5, Math.max(1e-4, sigma));
  }
  return best;
}

function findCube(dir: string, name: string): string | undefined {
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop()!;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (/\.cube$/i.test(e.name) && !e.name.startsWith("._") && e.name.toLowerCase().replace(/\.cube$/i, "") === name.toLowerCase()) return p;
    }
  }
  return undefined;
}

describe.skipIf(!process.env.LOOK_FIT)("Fit Film Lab params to reference looks", () => {
  it("fits requested references", async () => {
    const root = path.resolve(import.meta.dirname, "../../..");
    const lutDir = process.env.LOOK_FIT_LUTS ?? "";
    const outDir = process.env.LOOK_FIT_OUT ?? path.join(root, "film-lab-out");
    const names = (process.env.LOOK_FIT_NAMES ?? "").split("|").map((s) => s.trim()).filter(Boolean);
    const gens = Number(process.env.LOOK_FIT_GENS ?? 140);
    const punch = Number(process.env.LOOK_FIT_PUNCH ?? 0.26);
    fs.mkdirSync(outDir, { recursive: true });

    const samples = await loadRollSamples(root, 160, 112);
    const stride = 60;
    const pts: { rgb: [number, number, number]; w: number }[] = [];
    for (let i = 0; i < samples.count - COLORCHECKER.length; i += stride) pts.push({ rgb: [samples.rgb[i * 3], samples.rgb[i * 3 + 1], samples.rgb[i * 3 + 2]], w: 1 });
    for (const p of COLORCHECKER) pts.push({ rgb: [p[0], p[1], p[2]], w: 8 });
    for (let g = 0; g <= 255; g += 8) pts.push({ rgb: [g, g, g], w: 3 });
    const wTotal = pts.reduce((a, p) => a + p.w, 0);

    // Pre-compute the AgX/tone-mapped input to our LUT stage once per sample
    const toned = pts.map((p) => agxToneMapRGB(srgbToLinearChannel(p.rgb[0] / 255), srgbToLinearChannel(p.rgb[1] / 255), srgbToLinearChannel(p.rgb[2] / 255), punch));

    const results: Record<string, unknown>[] = [];
    for (const name of names) {
      const file = findCube(lutDir, name);
      if (!file) { results.push({ name, error: "not found" }); continue; }
      const lut = parseCubeLutFile(fs.readFileSync(file, "utf8")).lut33;
      const tmp: number[] = [0, 0, 0];
      const target = pts.map((p) => {
        samplePrintLut(lut, p.rgb[0], p.rgb[1], p.rgb[2], tmp);
        return srgbToOklab(tmp[0] / 255, tmp[1] / 255, tmp[2] / 255);
      });

      const vec = (x: number[]) => Object.fromEntries(DIMS.map((d, i) => [d.key, d.min + x[i] * (d.max - d.min)])) as Record<string, number>;
      const cost = (x: number[]) => {
        const p = buildParams(vec(x));
        let sum = 0;
        for (let i = 0; i < pts.length; i++) {
          const o = evaluateFilmLab(p, toned[i]);
          const lab = srgbToOklab(o[0], o[1], o[2]);
          const t = target[i];
          sum += pts[i].w * Math.hypot(lab[0] - t[0], lab[1] - t[1], lab[2] - t[2]);
        }
        // gentle regularization toward neutral-ish parameter values keeps recipes musical
        let reg = 0;
        for (let d = 0; d < DIMS.length; d++) {
          const init = (DIMS[d].init - DIMS[d].min) / (DIMS[d].max - DIMS[d].min);
          reg += (x[d] - init) ** 2;
        }
        return (sum / wTotal) * 100 + reg * 0.015;
      };

      const x0 = DIMS.map((d) => (d.init - d.min) / (d.max - d.min));
      const best = optimize(DIMS.length, cost, x0, gens, 7);
      const v = vec(best.x);
      const params = buildParams(v);
      const fitDe = cost(best.x) - 0; // includes small reg
      results.push({ name, file: path.basename(file), de: Math.round(fitDe * 100) / 100, params });
      console.log(`FIT ${name}: ΔE*100=${fitDe.toFixed(2)}`);
      fs.writeFileSync(path.join(outDir, "fits.json"), JSON.stringify(results, null, 2));
    }
  }, 3_600_000);
});
