import { describe, expect, it } from "vitest";
import { createDefaultRecipe } from "../filmStocks";
import { decodeRecipeCode, encodeRecipeCode } from "../recipeCard";

describe("recipeCard TRV1 code roundtrip", () => {
  it("encodes and decodes a v3 film recipe preserving stock, optics, and adjustments", () => {
    const recipe = {
      ...createDefaultRecipe("fxn-400", true),
      light: 58,
      grain: 32,
      fade: 14,
      halation: 26,
      optics: { leak: "edge-leak" as const, lens: "prism-lens" as const },
      opticsIntensity: 68,
      dateStyle: "kanji" as const,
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
  });

  it("returns null for malformed or unsupported codes", () => {
    expect(decodeRecipeCode("INVALID:abc")).toBeNull();
    expect(decodeRecipeCode("TRV1:not-valid-json")).toBeNull();
  });
});
