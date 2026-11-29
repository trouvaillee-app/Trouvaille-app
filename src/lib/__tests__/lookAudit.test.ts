// @vitest-environment node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";
import { createLookRecipe } from "@/lib/cameraLooks";
import { parseCubeLutFile } from "@/lib/cubeLutParser";
import { computeFilmPixelTransform } from "@/lib/filmEngine";
import { FILM_MOODS } from "@/lib/filmMoods";
import { createDefaultRecipe, FILM_STOCKS, getFilmStock } from "@/lib/filmStocks";
import { FILM_TONES } from "@/lib/filmTones";
import { samplePrintLut } from "@/lib/printLut";
import type { RecipeValues } from "@/types";
import { computeMetrics, loadRollSamples, sigDistance, signature, writeJson, type LookMetrics, type RgbFn } from "./helpers/lookMetrics";

const OUT = process.env.LOOK_AUDIT_OUT ?? "";
const LUT_ROOT = process.env.LOOK_AUDIT_LUTS ?? "";

function collectCubes(dir: string, acc: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) collectCubes(p, acc);
    else if (/\.cube$/i.test(e.name) && !e.name.startsWith("._")) acc.push(p);
  }
  return acc;
}

describe.skipIf(!process.env.LOOK_AUDIT)("Look audit (dull-color diagnosis)", () => {
  it("measures active presets and reference LUTs", async () => {
    const root = path.resolve(import.meta.dirname, "../../..");
    const samples = await loadRollSamples(root);
    const baseStock = getFilmStock("aster-400");

    const fnFor = (recipe: RecipeValues, stockId = recipe.stock): RgbFn => {
      const stock = getFilmStock(stockId);
      return (r, g, b, u, v) => computeFilmPixelTransform(r, g, b, u, v, { ...recipe, grain: 0 }, stock, 1, false);
    };

    const entries: { kind: string; id: string; name: string; fn: RgbFn }[] = [];
    for (const s of FILM_STOCKS) entries.push({ kind: "stock", id: s.id, name: s.name, fn: fnFor({ ...createDefaultRecipe(s.id, false), engineVersion: 3 }) });
    for (const m of FILM_MOODS) entries.push({ kind: "mood", id: m.id, name: m.name, fn: fnFor(createLookRecipe("aster-400", { kind: "mood", id: m.id }, false), "aster-400") });
    for (const t of FILM_TONES) entries.push({ kind: "tone", id: t.id, name: t.name, fn: fnFor(createLookRecipe("aster-400", { kind: "tone", id: t.id }, false), "aster-400") });
    void baseStock;

    const identity: RgbFn = (r, g, b) => [r, g, b];
    const baseline = computeMetrics(identity, samples);

    const ours: Record<string, unknown>[] = [];
    const sigs = new Map<string, Float32Array>();
    for (const e of entries) {
      const m = computeMetrics(e.fn, samples);
      ours.push({ kind: e.kind, id: e.id, name: e.name, ...m });
      sigs.set(`${e.kind}:${e.id}`, signature(e.fn, samples));
    }

    const refs: Record<string, unknown>[] = [];
    if (LUT_ROOT && fs.existsSync(LUT_ROOT)) {
      const seen = new Set<string>();
      for (const file of collectCubes(LUT_ROOT)) {
        const text = fs.readFileSync(file, "utf8");
        const hash = crypto.createHash("md5").update(text).digest("hex");
        if (seen.has(hash)) continue;
        seen.add(hash);
        let lut: Uint8Array;
        try { lut = parseCubeLutFile(text).lut33; } catch { continue; }
        const out: number[] = [0, 0, 0];
        const fn: RgbFn = (r, g, b) => {
          samplePrintLut(lut, r, g, b, out);
          return [out[0], out[1], out[2]];
        };
        const m = computeMetrics(fn, samples);
        refs.push({ pack: path.basename(path.dirname(file)), file: path.basename(file), hash: hash.slice(0, 8), ...m });
        sigs.set(`ref:${path.basename(file)}`, signature(fn, samples));
      }
    }

    const keys = [...sigs.keys()].filter((k) => !k.startsWith("ref:"));
    const nearest: Record<string, { other: string; de: number }[]> = {};
    for (const a of keys) {
      const list = keys.filter((b) => b !== a).map((b) => ({ other: b, de: sigDistance(sigs.get(a)!, sigs.get(b)!) }));
      list.sort((x, y) => x.de - y.de);
      nearest[a] = list.slice(0, 3).map((x) => ({ other: x.other, de: Math.round(x.de * 100) / 100 }));
    }

    // For every reference LUT: which of OUR looks is closest (to know what we already cover)
    const refNearest: Record<string, { other: string; de: number }[]> = {};
    for (const k of sigs.keys()) {
      if (!k.startsWith("ref:")) continue;
      const list = keys.map((b) => ({ other: b, de: sigDistance(sigs.get(k)!, sigs.get(b)!) }));
      list.sort((x, y) => x.de - y.de);
      refNearest[k] = list.slice(0, 2).map((x) => ({ other: x.other, de: Math.round(x.de * 100) / 100 }));
    }

    const outDir = OUT || path.join(root, "film-lab-out");
    writeJson(path.join(outDir, "look-audit.json"), { baseline: baseline as LookMetrics, ours, refs, nearest, refNearest });
  }, 600_000);
});
