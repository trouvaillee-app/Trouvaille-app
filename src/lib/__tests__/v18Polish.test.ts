import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { FILM_DRAWER_TABS, FILM_STOCKS, LEGACY_FILM_STOCKS, getFilmStock, getStocksForTab } from "../filmStocks";
import { ACTIVE_FINISHING_WASHES } from "../filmMoods";
import {
  CAMERA_FRAME_PRESETS,
  getComposedSlotRects,
  getPresetPhotoBounds,
  type TemplateSlotRect,
} from "../framePresets";

function assertValidNormalizedRects(rects: TemplateSlotRect[], expectedLength: number) {
  expect(rects).toHaveLength(expectedLength);
  for (const r of rects) {
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.y).toBeGreaterThanOrEqual(0);
    expect(r.w).toBeGreaterThan(0);
    expect(r.h).toBeGreaterThan(0);
    expect(r.x + r.w).toBeLessThanOrEqual(1);
    expect(r.y + r.h).toBeLessThanOrEqual(1);
  }
}

describe("v1.8 Polish: Poetic 1-Word Stocks, Dynamic Frame Slots & Real Template Previews", () => {
  it("gives all 26 curated active FILM_STOCKS unique single-word poetic names with zero banned trademarks", () => {
    expect(FILM_STOCKS).toHaveLength(26);

    const names = new Set<string>();
    const bannedTrademark = /\b(kodak|fuji|fujifilm|polaroid|pantone|netflix|eastman|kodachrome)\b/i;

    for (const stock of FILM_STOCKS) {
      expect(stock.name.trim().length).toBeGreaterThan(0);
      expect(/\s/.test(stock.name)).toBe(false);
      expect(names.has(stock.name.toLowerCase())).toBe(false);
      names.add(stock.name.toLowerCase());

      expect(bannedTrademark.test(stock.name)).toBe(false);
      expect(bannedTrademark.test(stock.subtitle)).toBe(false);
    }

    for (const legacy of LEGACY_FILM_STOCKS) {
      expect(bannedTrademark.test(legacy.name)).toBe(false);
      expect(bannedTrademark.test(legacy.subtitle)).toBe(false);
    }

    expect(getFilmStock("cine-2383").name).toBe("Meraki");
    expect(getFilmStock("eterna-3513").name).toBe("Solace");
    expect(getFilmStock("portra-atelier").name).toBe("Aurelia");
    expect(getFilmStock("gold-400").name).toBe("Solis");
    expect(getFilmStock("classic-neg-200").name).toBe("Kyoto");
    expect(getFilmStock("reala-100").name).toBe("Alabaster");
    expect(getFilmStock("night-500t").name).toBe("Nocturne");
    expect(getFilmStock("tokyo-neg").name).toBe("Flaneur");
    expect(getFilmStock("pastel-400h").name).toBe("Ephemeral");
    // Legacy stocks stay resolvable for backward compatibility
    expect(getFilmStock("classic-chrome").name).toBe("Sonder");
    expect(getFilmStock("deepblue-200").name).toBe("Limerence");
    expect(getFilmStock("inst-c").name).toBe("Saudade");
  });

  it("partitions all 26 curated active stocks cleanly across Film (12), Cinema (8), and B&W (6) with 4 unified washes", () => {
    expect(FILM_DRAWER_TABS.map((t) => t.label)).toEqual(["Film", "Cinema", "B&W"]);
    const film = getStocksForTab("film");
    const cinema = getStocksForTab("cinema");
    const bw = getStocksForTab("bw");

    expect(film).toHaveLength(12);
    expect(cinema).toHaveLength(8);
    expect(bw).toHaveLength(6);

    const combined = [...film, ...cinema, ...bw];
    expect(combined).toHaveLength(26);

    const uniqueIds = new Set(combined.map((stock) => stock.id));
    expect(uniqueIds.size).toBe(26);

    const activeIds = new Set(FILM_STOCKS.map((stock) => stock.id));
    expect(uniqueIds).toEqual(activeIds);

    expect(film.map((s) => s.name)).toContain("Solis");
    expect(film.map((s) => s.name)).toContain("Kyoto");
    expect(film.map((s) => s.name)).toContain("Alabaster");
    expect(film.map((s) => s.name)).toContain("Kairos");
    expect(cinema.map((s) => s.name)).toEqual(["Nemesis", "Metanoia", "Boreal", "Solace", "Meraki", "Nocturne", "Vesper", "Mirage"]);
    expect(bw.map((s) => s.name)).toEqual(["Void", "Lumen", "Vellum", "Elegy", "Verite", "Umbra"]);
    expect(ACTIVE_FINISHING_WASHES.map((w) => w.name)).toEqual(["Warm Ivory", "Magic Hour", "Rose", "Cyanotype"]);
  });

  it("unlocks dynamic multi-photo bounds and valid 0..1 slot rects for calendar-recap, contact-sheet, polaroid-pinboard, and binder-9", () => {
    expect(getPresetPhotoBounds("calendar-recap")).toEqual({ min: 1, max: 31, defaultCount: 6 });
    for (const count of [1, 6, 15, 31]) {
      const rects = getComposedSlotRects("calendar-recap", "9:16", count, "December 2026");
      assertValidNormalizedRects(rects, count);
    }

    expect(getPresetPhotoBounds("contact-sheet")).toEqual({ min: 1, max: 24, defaultCount: 6 });
    for (const count of [6, 9, 12, 24]) {
      const rects = getComposedSlotRects("contact-sheet", "4:5", count);
      assertValidNormalizedRects(rects, count);
      const landscapeRects = getComposedSlotRects("contact-sheet", "3:2", count);
      assertValidNormalizedRects(landscapeRects, count);
    }

    expect(getPresetPhotoBounds("polaroid-pinboard")).toEqual({ min: 1, max: 5, defaultCount: 4 });
    assertValidNormalizedRects(getComposedSlotRects("polaroid-pinboard", "9:16", 4), 4);

    expect(getPresetPhotoBounds("binder-9")).toEqual({ min: 1, max: 9, defaultCount: 9 });
    assertValidNormalizedRects(getComposedSlotRects("binder-9", "4:5", 9), 9);
  });

  it("ships all 70 pre-baked real canvas JPEG previews in public/template-previews", () => {
    expect(CAMERA_FRAME_PRESETS).toHaveLength(70);
    const previewsDir = resolve(process.cwd(), "public/template-previews");

    for (const preset of CAMERA_FRAME_PRESETS) {
      const filePath = resolve(previewsDir, `${preset.id}.jpg`);
      expect(existsSync(filePath), `Missing preview for ${preset.id}`).toBe(true);

      const stats = statSync(filePath);
      expect(stats.size, `Preview too small for ${preset.id}`).toBeGreaterThan(3000);

      const bytes = readFileSync(filePath);
      // Verify JPEG SOI (0xFFD8) and EOI (0xFFD9) markers
      expect(bytes[0]).toBe(0xff);
      expect(bytes[1]).toBe(0xd8);
      expect(bytes[bytes.length - 2]).toBe(0xff);
      expect(bytes[bytes.length - 1]).toBe(0xd9);
    }
  });
});
