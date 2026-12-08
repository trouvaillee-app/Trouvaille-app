import { act, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isSupportedIncomingAppUrl } from "@/App";
import { createDefaultRecipe } from "@/lib/filmStocks";
import { buildRecipeWebShareUrl, decodeRecipeCode, encodeRecipeCode } from "@/lib/recipeCard";
import type { RollPhotoItem } from "@/types";

const LazyDevelopScreen = lazy(() =>
  import("@/components/DevelopScreen").then((m) => ({ default: m.DevelopScreen })),
);

describe("isSupportedIncomingAppUrl & lazy deep-link cold launch", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    if (typeof window !== "undefined" && !("ResizeObserver" in window)) {
      vi.stubGlobal(
        "ResizeObserver",
        class {
          observe() {}
          unobserve() {}
          disconnect() {}
        },
      );
    }
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("accepts supported trouvaille:// deep links and https /r recipe share URLs", () => {
    const recipe = createDefaultRecipe("velvet-500", false);
    const code = encodeRecipeCode("Midnight Walk", recipe);
    const encoded = encodeURIComponent(code);

    expect(isSupportedIncomingAppUrl("trouvaille://camera?stock=cine-2383")).toBe(true);
    expect(isSupportedIncomingAppUrl(`trouvaille://recipe?c=${encoded}`)).toBe(true);
    expect(
      isSupportedIncomingAppUrl(
        `https://trouvaille-web.trouvaillee-app.workers.dev/r?c=${encoded}`,
      ),
    ).toBe(true);
    expect(
      isSupportedIncomingAppUrl(
        `https://trouvaille-web.trouvaillee-app.workers.dev/r/?code=${encoded}`,
      ),
    ).toBe(true);
  });

  it("rejects unsupported origins/paths, non-https URLs, invalid recipe codes, and empty strings", () => {
    const code = encodeURIComponent(encodeRecipeCode("Test", createDefaultRecipe("aster-400", false)));

    expect(isSupportedIncomingAppUrl(`https://evil.example/other?c=${code}`)).toBe(false);
    expect(
      isSupportedIncomingAppUrl(
        `http://trouvaille-web.trouvaillee-app.workers.dev/r/?c=${code}`,
      ),
    ).toBe(false);
    expect(
      isSupportedIncomingAppUrl(
        "https://trouvaille-web.trouvaillee-app.workers.dev/r/?c=not-trv",
      ),
    ).toBe(false);
    expect(isSupportedIncomingAppUrl("")).toBe(false);
  });

  it("round-trips a cold-launch recipe share URL and resolves lazy DevelopScreen inside Suspense", async () => {
    const recipe = createDefaultRecipe("jade-800", false);
    const shareUrl = buildRecipeWebShareUrl("Kyoto Dusk", recipe);

    expect(isSupportedIncomingAppUrl(shareUrl)).toBe(true);

    const decoded = decodeRecipeCode(shareUrl);
    expect(decoded).not.toBeNull();
    expect(decoded?.name).toBe("Kyoto Dusk");
    expect(decoded?.recipe.stock).toBe("jade-800");

    const photo: RollPhotoItem = {
      id: "deep-link-studio-frame",
      originalDataUrl: "/studio-roll/01.jpg",
      caption: decoded!.name,
      source: "import",
      createdAt: "2026-12-08T00:00:00.000Z",
      recipe: decoded!.recipe,
    };

    await act(async () => {
      root.render(
        <Suspense fallback={<div className="screen-dark-locked h-full" aria-busy="true" />}>
          <LazyDevelopScreen
            photo={photo}
            canExportFullResolution={false}
            onOpenPro={vi.fn()}
            onUpdateRecipe={vi.fn()}
            onBack={vi.fn()}
            onCompose={vi.fn()}
          />
        </Suspense>,
      );
      await import("@/components/DevelopScreen");
    });

    expect(host.querySelector('[aria-busy="true"]')).toBeNull();
    expect(host.textContent?.length ?? 0).toBeGreaterThan(0);
  });
});
