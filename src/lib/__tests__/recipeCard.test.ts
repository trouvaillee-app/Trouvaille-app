import { describe, expect, it } from "vitest";
import { createDefaultRecipe } from "../filmStocks";
import { buildRecipeDeepLink, decodeRecipeCode, encodeRecipeCode, encodeRecipeQrMatrix } from "../recipeCard";

describe("recipeCard TRV1 code, deep link & QR roundtrip", () => {
  it("encodes and decodes a v3 film recipe preserving stock, optics, splitTone, and HSL", () => {
    const recipe = {
      ...createDefaultRecipe("fxn-400", true),
      light: 58,
      grain: 32,
      fade: 14,
      halation: 26,
      optics: { leak: "edge-leak" as const, lens: "prism-lens" as const },
      opticsIntensity: 68,
      dateStyle: "kanji" as const,
      splitTone: { shadowHue: 196, shadowAmount: 30, highlightHue: 38, highlightAmount: 24 },
      hsl: { blue: { sat: 24 }, orange: { lum: 8 } },
    };

    const code = encodeRecipeCode("Kyoto Rain", recipe);
    expect(code.startsWith("TRV1:")).toBe(true);

    const decoded = decodeRecipeCode(`  ${code}  `);
    expect(decoded).not.toBeNull();
    expect(decoded?.name).toBe("Kyoto Rain");
    expect(decoded?.recipe.stock).toBe("fxn-400");
    expect(decoded?.recipe.light).toBe(58);
    expect(decoded?.recipe.grain).toBe(32);
    expect(decoded?.recipe.optics).toEqual({ leak: "edge-leak", lens: "prism-lens" });
    expect(decoded?.recipe.dateStyle).toBe("kanji");
    expect(decoded?.recipe.splitTone).toEqual(recipe.splitTone);
    expect(decoded?.recipe.hsl).toEqual(recipe.hsl);

    // Deep-link URL roundtrip & real ISO-18004 QR matrix generation
    const link = buildRecipeDeepLink("Kyoto Rain", recipe);
    expect(link.startsWith("trouvaille://recipe?c=TRV1")).toBe(true);
    expect(decodeRecipeCode(link)?.name).toBe("Kyoto Rain");
    expect(decodeRecipeCode(link)?.recipe.splitTone).toEqual(recipe.splitTone);

    const qr = encodeRecipeQrMatrix("Kyoto Rain", recipe);
    expect(qr.size).toBeGreaterThanOrEqual(25);
    expect(qr.data.length).toBe(qr.size);
    expect(qr.data[2][2]).toBe(true); // Top-left finder pattern corner inside 2-module quiet zone
  });

  it("returns null for malformed or unsupported codes", () => {
    expect(decodeRecipeCode("INVALID:abc")).toBeNull();
    expect(decodeRecipeCode("TRV1:not-valid-json")).toBeNull();
    expect(decodeRecipeCode("trouvaille://recipe?c=BAD")).toBeNull();
  });
});
