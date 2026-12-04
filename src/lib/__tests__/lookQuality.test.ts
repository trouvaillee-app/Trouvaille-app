// @vitest-environment node
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { createLookRecipe } from "@/lib/cameraLooks";
import { computeFilmPixelTransform } from "@/lib/filmEngine";
import { FILM_MOODS } from "@/lib/filmMoods";
import { createDefaultRecipe, FILM_STOCKS, getFilmStock } from "@/lib/filmStocks";
import { FILM_TONES } from "@/lib/filmTones";
import { agxToneMapRGB, linearToSrgbChannel, srgbToLinearChannel } from "@/lib/shaders/agxToneMap";
import { applyOrganicFilmGrainCPU } from "@/lib/shaders/filmGrain";
import type { RecipeValues } from "@/types";
import {
  computeMetrics, loadRollSamples, sigDistance, signature,
  type LookMetrics, type RgbFn, type SampleSet,
} from "./helpers/lookMetrics";

interface Entry { kind: "stock" | "mood" | "tone"; id: string; mono: boolean; fn: RgbFn }

let samples: SampleSet;
const entries: Entry[] = [];
const metrics = new Map<string, LookMetrics>();
const sigs = new Map<string, Float32Array>();

function fnFor(recipe: RecipeValues, stockId: Parameters<typeof getFilmStock>[0]): RgbFn {
  const stock = getFilmStock(stockId);
  return (r, g, b, u, v) => computeFilmPixelTransform(r, g, b, u, v, { ...recipe, grain: 0 }, stock, 1, false);
}

beforeAll(async () => {
  samples = await loadRollSamples(path.resolve(import.meta.dirname, "../../.."), 96, 66);
  for (const s of FILM_STOCKS) entries.push({ kind: "stock", id: s.id, mono: s.monochrome, fn: fnFor({ ...createDefaultRecipe(s.id, false), engineVersion: 3 }, s.id) });
  for (const m of FILM_MOODS) entries.push({ kind: "mood", id: m.id, mono: false, fn: fnFor(createLookRecipe("aster-400", { kind: "mood", id: m.id }, false), "aster-400") });
  for (const t of FILM_TONES) entries.push({ kind: "tone", id: t.id, mono: t.id === "cyanotype", fn: fnFor(createLookRecipe("aster-400", { kind: "tone", id: t.id }, false), "aster-400") });
  for (const e of entries) {
    metrics.set(`${e.kind}:${e.id}`, computeMetrics(e.fn, samples));
    sigs.set(`${e.kind}:${e.id}`, signature(e.fn, samples));
  }
}, 120_000);

describe("anti-dull look quality gates", () => {
  it("tone map is neutral on in-gamut neutrals and keeps true black/white", () => {
    for (const punch of [0.24, 0.36, 0.52]) {
      for (let v = 0; v <= 255; v += 15) {
        const lin = srgbToLinearChannel(v / 255);
        const [r, g, b] = agxToneMapRGB(lin, lin, lin, punch);
        expect(Math.abs(r - g)).toBeLessThan(1e-6);
        expect(Math.abs(g - b)).toBeLessThan(1e-6);
        expect(Math.abs(g - v / 255)).toBeLessThan(0.034); // mild S-curve only, no +27/255 lift
      }
      expect(agxToneMapRGB(0, 0, 0, punch)[1]).toBeCloseTo(0, 5);
      expect(agxToneMapRGB(1, 1, 1, punch)[1]).toBeCloseTo(1, 5);
    }
    // boosted highlights roll off hue-preserving instead of clipping to neon
    const [r, g, b] = agxToneMapRGB(3.0, 1.0, 0.2, 0.3);
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
    expect(r).toBeLessThanOrEqual(1);
    expect(linearToSrgbChannel(1)).toBeCloseTo(1, 6);
  });

  it("every active look keeps rich color, deep blacks and bright whites", () => {
    const failures: string[] = [];
    for (const e of entries) {
      const m = metrics.get(`${e.kind}:${e.id}`)!;
      const tag = `${e.kind}:${e.id}`;
      const isInstant = e.kind === "stock" && e.id === "inst-c";
      const isBleach = e.kind === "stock" && e.id === "silver-bleach";
      const isDramatic =
        e.kind === "stock" && ["dramatic-neutral", "dramatic-warm", "dramatic-cool"].includes(e.id);
      const isRolledCinema =
        e.kind === "stock" && ["cine-2383", "eterna-3513", "teal-200", "mono-dramatic"].includes(e.id);
      const isSubtractiveV35 =
        e.kind === "stock" &&
        [
          "cine-2383", "eterna-3513", "teal-200", "portra-atelier", "classic-chrome", "tokyo-neg",
          "halide-800t", "pastel-400h", "koda-64", "gold-400", "classic-neg-200", "reala-100", "night-500t",
        ].includes(e.id);
      if (!e.mono) {
        if (isInstant) {
          if (m.chromaRatio < 0.85 || m.chromaRatio > 1.05) failures.push(`${tag} chroma ${m.chromaRatio.toFixed(2)} outside 0.85..1.05`);
        } else if (isBleach) {
          // Silver-retention bleach bypass intentionally desaturates midtones while deepening jewel accents via subtractive density
          if (m.chromaRatio < 0.50 || m.chromaRatio > 0.85) failures.push(`${tag} chroma ${m.chromaRatio.toFixed(2)} outside 0.50..0.85`);
        } else if (isDramatic) {
          // Authentic iOS Dramatic intentionally mutes global chroma while deepening crimson/sky accents
          if (m.chromaRatio < 0.60 || m.chromaRatio > 1.05) failures.push(`${tag} chroma ${m.chromaRatio.toFixed(2)} outside 0.60..1.05`);
        } else if (isSubtractiveV35) {
          // Engine v3.5/v5 subtractive dye-density stocks gain perceived richness from darker CMY absorption rather than inflated chroma
          if (m.chromaRatio < 0.68) failures.push(`${tag} chroma ${m.chromaRatio.toFixed(2)} < 0.68 (washed out)`);
          if (m.chromaRatio > 1.85) failures.push(`${tag} chroma ${m.chromaRatio.toFixed(2)} > 1.85 (garish)`);
        } else {
          if (m.chromaRatio < 1.08) failures.push(`${tag} chroma ${m.chromaRatio.toFixed(2)} < 1.08 (dull)`);
          if (m.chromaRatio > 1.85) failures.push(`${tag} chroma ${m.chromaRatio.toFixed(2)} > 1.85 (garish)`);
        }
        if (m.chromaP90Ratio > 2.2) failures.push(`${tag} p90 chroma ${m.chromaP90Ratio.toFixed(2)} > 2.2 (neon)`);
      }
      if (isInstant) {
        if (m.lSpread < 0.8 || m.lSpread > 0.95) failures.push(`${tag} contrast spread ${m.lSpread.toFixed(2)} outside 0.8..0.95`);
        if (m.lift0 < 20 || m.lift0 > 34) failures.push(`${tag} black lift ${m.lift0.toFixed(1)} outside 20..34`);
        if (m.white255 < 232) failures.push(`${tag} white ${m.white255.toFixed(1)} < 232`);
      } else if (isDramatic || isRolledCinema) {
        // Engine v5 matte iOS Dramatic & Japanese cinema prints intentionally roll highlights softly (~204..225)
        if (m.lSpread < 0.86) failures.push(`${tag} contrast spread ${m.lSpread.toFixed(2)} < 0.86 (flat)`);
        if (m.lift0 > 16) failures.push(`${tag} black lift ${m.lift0.toFixed(1)} > 16/255 (milky)`);
        if (m.white255 < 204) failures.push(`${tag} white ${m.white255.toFixed(1)} < 204 (too dim)`);
      } else {
        if (m.lSpread < 1.0) failures.push(`${tag} contrast spread ${m.lSpread.toFixed(2)} < 1.0 (flat)`);
        if (m.lift0 > 14) failures.push(`${tag} black lift ${m.lift0.toFixed(1)} > 14/255 (milky)`);
        if (m.white255 < 240) failures.push(`${tag} white ${m.white255.toFixed(1)} < 240 (grey highlights)`);
      }
      if (m.mid128 < 104 || m.mid128 > 156) failures.push(`${tag} mid-gray ${m.mid128.toFixed(1)} outside 104..156`);
      const maxDark = isDramatic ? 0.36 : 0.30;
      if (m.darkShare > maxDark) failures.push(`${tag} crushed shadows (${(m.darkShare * 100).toFixed(0)}% of pixels < L0.18)`);
    }
    expect(failures).toEqual([]);
  });

  it("keeps stocks, moods and tones pairwise distinct (within-kind and cross-kind)", () => {
    const minDe: Record<Entry["kind"], number> = { stock: 2.0, mood: 3.0, tone: 2.6 };
    const failures: string[] = [];
    for (const kind of ["stock", "mood", "tone"] as const) {
      const list = entries.filter((e) => e.kind === kind);
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const bothMono = kind === "stock" && list[i].mono && list[j].mono;
          const threshold = bothMono ? 1.4 : minDe[kind];
          const de = sigDistance(sigs.get(`${kind}:${list[i].id}`)!, sigs.get(`${kind}:${list[j].id}`)!);
          if (de < threshold) failures.push(`${kind} ${list[i].id} ~ ${list[j].id} dE ${de.toFixed(2)} < ${threshold}`);
        }
      }
    }
    const stocks = entries.filter((e) => e.kind === "stock");
    const moods = entries.filter((e) => e.kind === "mood");
    const tones = entries.filter((e) => e.kind === "tone");
    for (const m of moods) {
      for (const s of stocks) {
        const de = sigDistance(sigs.get(`mood:${m.id}`)!, sigs.get(`stock:${s.id}`)!);
        if (de < 3.0) failures.push(`mood:${m.id} ~ stock:${s.id} dE ${de.toFixed(2)} < 3.0`);
      }
    }
    for (const t of tones) {
      for (const s of stocks) {
        const de = sigDistance(sigs.get(`tone:${t.id}`)!, sigs.get(`stock:${s.id}`)!);
        if (de < 2.6) failures.push(`tone:${t.id} ~ stock:${s.id} dE ${de.toFixed(2)} < 2.6`);
      }
      for (const m of moods) {
        const de = sigDistance(sigs.get(`tone:${t.id}`)!, sigs.get(`mood:${m.id}`)!);
        if (de < 2.6) failures.push(`tone:${t.id} ~ mood:${m.id} dE ${de.toFixed(2)} < 2.6`);
      }
    }
    expect(failures).toEqual([]);
  });

  it("ships a curated catalog", () => {
    expect(FILM_STOCKS.length).toBeLessThanOrEqual(26);
    expect(FILM_MOODS.length).toBeLessThanOrEqual(9);
    expect(FILM_TONES.length).toBeLessThanOrEqual(9);
  });

  it("gives every film stock physical ISO-differentiated silver-halide grain and visible mood grain", () => {
    const sigmaFor = (grain: number, grainSize: number, colorGrain: number): number => {
      const vals: number[] = [];
      for (let y = 0; y < 48; y++) {
        for (let x = 0; x < 48; x++) {
          const px: [number, number, number] = [128, 128, 128];
          applyOrganicFilmGrainCPU(px, x / 48, y / 48, 1440, 1920, grain / 100, grainSize, colorGrain, 3);
          vals.push(0.2126 * px[0] + 0.7152 * px[1] + 0.0722 * px[2]);
        }
      }
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      return Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);
    };
    const sigmas = new Map<string, number>();
    for (const s of FILM_STOCKS) {
      const sigma = sigmaFor(s.defaultGrain, s.grainSize, s.monochrome ? 0 : s.colorGrain ?? 0.2);
      sigmas.set(s.id, sigma);
      // Clean editorial stocks (Dramatic trio, Void, Lumen) default to 0 grain; film stocks scale 1.2..13/255
      if (s.defaultGrain === 0) {
        expect(sigma, `${s.id} clean 0-grain sigma`).toBe(0);
      } else {
        const minSigma = s.defaultGrain <= 24 ? 1.2 : 3.2;
        expect(sigma, `${s.id} grain sigma ${sigma.toFixed(2)}/255`).toBeGreaterThan(minSigma);
        expect(sigma, `${s.id} grain sigma ${sigma.toFixed(2)}/255`).toBeLessThan(13);
      }
    }
    // Real ISO differentiation: ISO 50 (Vellum) < ISO 100 (Apricity) < ISO 400 (Reverie) < ISO 800 (Umbra)
    expect(sigmas.get("silver-50")!).toBeLessThan(sigmas.get("gold-100")!);
    expect(sigmas.get("gold-100")!).toBeLessThan(sigmas.get("aster-400")!);
    expect(sigmas.get("aster-400")!).toBeLessThan(sigmas.get("noir-800")!);
    for (const m of FILM_MOODS) {
      const sigma = sigmaFor(m.grain, m.grainSize, m.colorGrain);
      expect(sigma, `${m.id} grain sigma ${sigma.toFixed(2)}/255`).toBeGreaterThan(3.2);
      expect(sigma, `${m.id} grain sigma ${sigma.toFixed(2)}/255`).toBeLessThan(13);
    }
  });
});
