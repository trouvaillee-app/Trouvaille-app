import { describe, expect, it } from "vitest";
import { createDefaultRecipe } from "@/lib/filmStocks";
import { publishSharedRecipe } from "@/lib/supabase";

describe("recipe publication", () => {
  it("rejects a local preview creator without returning a public record", async () => {
    await expect(publishSharedRecipe({
      title: "Low tide",
      values: createDefaultRecipe("aster-400", false),
      allowRemix: true,
      author: {
        id: "studio", handle: "studio", name: "Studio",
        isSignedIn: true, authProvider: "local",
      },
    })).rejects.toThrow();
  });
});
