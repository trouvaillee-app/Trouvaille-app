import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { renderFilmFrameToCanvas } from "@/lib/filmEngine";
import { createDefaultRecipe } from "@/lib/filmStocks";
import { FilmCanvas } from "./FilmCanvas";

vi.mock("@/lib/filmEngine", () => ({
  renderFilmFrameToCanvas: vi.fn(),
  formatFilmDateStamp: vi.fn(),
  getFilmCropRatio: vi.fn(),
}));

it("caches thumbnails only after their matching image has loaded", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const pending = new Map<string, TestImage>();
  class TestImage {
    onload: (() => void) | null = null;

    set src(url: string) {
      pending.set(url, this);
    }
  }
  vi.stubGlobal("Image", TestImage);
  const canvasContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const host = document.createElement("div");
  const root = createRoot(host);
  const recipe = createDefaultRecipe("aster-400", false);
  const render = (url: string) => act(() => root.render(<FilmCanvas sourceUrl={url} recipe={recipe} targetWidth={24} />));

  try {
    render("/first.jpg");
    act(() => pending.get("/first.jpg")!.onload?.());
    const canvas = host.querySelector("canvas");
    expect(renderFilmFrameToCanvas).toHaveBeenCalledOnce();

    render("/second.jpg");
    expect(renderFilmFrameToCanvas).toHaveBeenCalledOnce();
    act(() => pending.get("/second.jpg")!.onload?.());
    expect(renderFilmFrameToCanvas).toHaveBeenCalledTimes(2);
    expect(renderFilmFrameToCanvas).toHaveBeenLastCalledWith(canvas, pending.get("/second.jpg"), recipe, expect.any(Object));
  } finally {
    act(() => root.unmount());
    canvasContext.mockRestore();
    vi.unstubAllGlobals();
  }
});
