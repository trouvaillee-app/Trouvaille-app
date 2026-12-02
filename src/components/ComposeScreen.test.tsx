import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComposeDraft, RollPhotoItem } from "@/types";
import { createDefaultRecipe } from "@/lib/filmStocks";
import type { ComposeRenderOptions, RenderEnv } from "@/lib/posterComposer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const renderCanvasMock = vi.fn<
  (
    canvas: HTMLCanvasElement,
    options: ComposeRenderOptions,
    env?: Partial<RenderEnv>,
  ) => Promise<{ width: number; height: number }>
>();
const renderDataUrlMock = vi.fn<(options: ComposeRenderOptions) => Promise<string>>();

vi.mock("@/lib/posterComposer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/posterComposer")>();
  return {
    ...actual,
    renderComposedPieceToCanvas: (...args: Parameters<typeof actual.renderComposedPieceToCanvas>) =>
      renderCanvasMock(...args),
    renderComposedPieceToDataUrl: (...args: Parameters<typeof actual.renderComposedPieceToDataUrl>) =>
      renderDataUrlMock(...args),
  };
});

import { ComposeScreen } from "./ComposeScreen";

const roots: Array<{ root: Root; host: HTMLDivElement }> = [];
const originalImage = globalThis.Image;
const originalToDataURL = HTMLCanvasElement.prototype.toDataURL;

function makePhoto(index: number, urlOverride?: string): RollPhotoItem {
  return {
    id: `photo_${index}`,
    originalDataUrl: urlOverride ?? `data:image/jpeg;base64,PHOTO_${index}_PAYLOAD`,
    caption: `Frame ${index}`,
    createdAt: "2026-11-15T10:00:00.000Z",
    source: "capture",
    recipe: createDefaultRecipe("aster-400", false),
  };
}

function makeDraft(overrides: Partial<ComposeDraft> = {}): ComposeDraft {
  return {
    id: "draft_test_1",
    title: "",
    subtitle: "",
    showTitle: true,
    showCredits: false,
    layout: "field-notes",
    aspect: "4:5",
    titleFont: "instrument-italic",
    paperTone: "ivory",
    photoIds: ["photo_1", "photo_2", "photo_3", "photo_4", "photo_5"],
    ...overrides,
  };
}

async function flushTimersAndMicrotasks(ms = 60) {
  await act(async () => {
    vi.advanceTimersByTime(ms);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  renderCanvasMock.mockReset();
  renderDataUrlMock.mockReset();

  // jsdom doesn't fire Image.onload for /logo-dark.png; resolve logos immediately.
  class MockImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    naturalWidth = 100;
    naturalHeight = 100;
    complete = true;
    private _src = "";
    get src() {
      return this._src;
    }
    set src(value: string) {
      this._src = value;
      queueMicrotask(() => this.onload?.());
    }
  }
  globalThis.Image = MockImage as unknown as typeof Image;

  HTMLCanvasElement.prototype.toDataURL = vi.fn(function (this: HTMLCanvasElement) {
    return `data:image/jpeg;base64,${this.dataset.mockRenderTag ?? "RENDERED"}`;
  }) as unknown as typeof HTMLCanvasElement.prototype.toDataURL;

  renderCanvasMock.mockImplementation(async (canvas, options) => {
    canvas.width = 1080;
    canvas.height = 1920;
    const ids = options.photos.map((p) => `${p.id}:${p.originalDataUrl.slice(-12)}`).join(",");
    canvas.dataset.mockRenderTag = `${options.layout}|n=${options.photos.length}|${ids}`;
    return { width: 1080, height: 1920 };
  });
  renderDataUrlMock.mockResolvedValue("data:image/jpeg;base64,FULL_RES_EXPORT");
});

afterEach(() => {
  while (roots.length > 0) {
    const entry = roots.pop()!;
    act(() => entry.root.unmount());
    entry.host.remove();
  }
  globalThis.Image = originalImage;
  HTMLCanvasElement.prototype.toDataURL = originalToDataURL;
  vi.useRealTimers();
});

describe("ComposeScreen multi-photo rendering", () => {
  it("renders Type Collage ('The best of (november)') immediately with all 5 photos without touch/pan and without re-render loops", async () => {
    const photos = [1, 2, 3, 4, 5].map((n) => makePhoto(n));

    function Harness() {
      const [draft, setDraft] = useState<ComposeDraft>(() => makeDraft());
      return (
        <ComposeScreen
          draft={draft}
          photos={photos}
          rollPhotos={photos}
          highResExport
          onDraftChange={(changes) => setDraft((cur) => ({ ...cur, ...changes }))}
          onAddPhoto={vi.fn()}
          onRemovePhoto={vi.fn()}
          onSwapPhotos={vi.fn()}
          onImportPhoto={vi.fn()}
          onBack={vi.fn()}
          onSavePiece={vi.fn().mockResolvedValue(undefined)}
          onContinueToShare={vi.fn()}
        />
      );
    }

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push({ root, host });

    act(() => {
      root.render(<Harness />);
    });

    await flushTimersAndMicrotasks(100);
    expect(renderCanvasMock).toHaveBeenCalledTimes(1);
    expect(renderCanvasMock.mock.calls[0][1].layout).toBe("field-notes");

    // Verify idle stability: advancing 4000ms must NOT trigger an infinite render loop.
    await flushTimersAndMicrotasks(4000);
    expect(renderCanvasMock).toHaveBeenCalledTimes(1);

    // Switch to "Type Collage" (editorial-letter: "The best of (november)", 5 photo slots).
    const typeCollageBtn = Array.from(host.querySelectorAll("button")).find((btn) =>
      (btn.textContent ?? "").includes("Type Collage"),
    );
    expect(typeCollageBtn).toBeDefined();

    act(() => {
      typeCollageBtn!.click();
    });

    // Advance past initial debounce (16ms) — editorial-letter also flips textHintVisible=true immediately
    // and schedules textHintVisible=false at 3200ms; neither may cancel or loop the render.
    await flushTimersAndMicrotasks(100);

    const editorialCalls = renderCanvasMock.mock.calls.filter(
      ([, opts]) => opts.layout === "editorial-letter",
    );
    expect(editorialCalls).toHaveLength(1);
    expect(editorialCalls[0][1].photos).toHaveLength(5);
    expect(editorialCalls[0][1].highRes).toBe(false);
    expect(editorialCalls[0][2]?.scale).toBe(1);
    expect(editorialCalls[0][2]?.imageCache).toBeInstanceOf(Map);

    // The preview image must already show the populated 5-photo composition with zero pan/touch interaction.
    const img = host.querySelector("img.compose-stage-img") as HTMLImageElement | null;
    expect(img).not.toBeNull();
    expect(img!.getAttribute("src")).toContain("editorial-letter|n=5|");

    // Advance past the 3200ms text-hint hide timer and confirm zero spurious re-renders.
    await flushTimersAndMicrotasks(4000);
    expect(
      renderCanvasMock.mock.calls.filter(([, opts]) => opts.layout === "editorial-letter"),
    ).toHaveLength(1);
  });

  it("re-renders when an existing photo's originalDataUrl updates and serializes rapid multi-slot template switches", async () => {
    const initialPhotos = [1, 2, 3, 4, 5, 6].map((n) => makePhoto(n, `data:image/jpeg;base64,INIT_${n}`));
    let setExternalPhotos!: (next: RollPhotoItem[]) => void;

    function Harness() {
      const [draft, setDraft] = useState<ComposeDraft>(() =>
        makeDraft({
          layout: "editorial-letter",
          aspect: "9:16",
          photoIds: initialPhotos.map((p) => p.id),
        }),
      );
      const [photos, setPhotos] = useState<RollPhotoItem[]>(initialPhotos);
      setExternalPhotos = setPhotos;
      return (
        <ComposeScreen
          draft={draft}
          photos={photos}
          rollPhotos={photos}
          onDraftChange={(changes) => setDraft((cur) => ({ ...cur, ...changes }))}
          onAddPhoto={vi.fn()}
          onRemovePhoto={vi.fn()}
          onSwapPhotos={vi.fn()}
          onImportPhoto={vi.fn()}
          onBack={vi.fn()}
          onSavePiece={vi.fn().mockResolvedValue(undefined)}
          onContinueToShare={vi.fn()}
        />
      );
    }

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push({ root, host });

    act(() => {
      root.render(<Harness />);
    });
    await flushTimersAndMicrotasks(100);

    const img = host.querySelector("img.compose-stage-img") as HTMLImageElement | null;
    expect(img?.getAttribute("src")).toContain("editorial-letter|n=5|");
    expect(img?.getAttribute("src")).toContain("INIT_1");

    // Simulate async hydration updating photo_1's originalDataUrl while keeping the same photo.id.
    act(() => {
      setExternalPhotos([
        makePhoto(1, "data:image/jpeg;base64,HYDRATED_1"),
        ...initialPhotos.slice(1),
      ]);
    });
    await flushTimersAndMicrotasks(100);
    expect(img?.getAttribute("src")).toContain("HYDRATED_1");

    // Rapidly switch across two high-slot templates (Monthly Recap -> Editorial Letter -> Monthly Recap).
    const buttons = Array.from(host.querySelectorAll("button"));
    const recapBtn = buttons.find((btn) => (btn.textContent ?? "").includes("Monthly Recap"));
    const editorialBtn = buttons.find((btn) => (btn.textContent ?? "").includes("Type Collage"));
    expect(recapBtn).toBeDefined();
    expect(editorialBtn).toBeDefined();

    act(() => {
      recapBtn!.click();
      editorialBtn!.click();
      recapBtn!.click();
    });
    await flushTimersAndMicrotasks(100);

    expect(img?.getAttribute("src")).toContain("calendar-recap|n=6|");
  });

  it("keeps live preview lightweight (scale 1) without re-rendering on slot tap, and exports full highRes on Save", async () => {
    const photos = [1, 2, 3, 4, 5].map((n) => makePhoto(n));
    const onSavePiece = vi.fn().mockResolvedValue(undefined);
    const onContinueToShare = vi.fn();

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push({ root, host });

    act(() => {
      root.render(
        <ComposeScreen
          draft={makeDraft({ layout: "editorial-letter", aspect: "9:16" })}
          photos={photos}
          rollPhotos={photos}
          highResExport
          onDraftChange={vi.fn()}
          onAddPhoto={vi.fn()}
          onRemovePhoto={vi.fn()}
          onSwapPhotos={vi.fn()}
          onImportPhoto={vi.fn()}
          onBack={vi.fn()}
          onSavePiece={onSavePiece}
          onContinueToShare={onContinueToShare}
        />,
      );
    });

    await flushTimersAndMicrotasks(100);
    expect(renderCanvasMock).toHaveBeenCalledTimes(1);
    expect(renderDataUrlMock).not.toHaveBeenCalled();

    // Tapping Save/Share renders full-res highRes export on demand.
    const shareBtn = host.querySelector('button[aria-label="Share"]') as HTMLButtonElement | null;
    expect(shareBtn).not.toBeNull();
    expect(shareBtn!.disabled).toBe(false);

    await act(async () => {
      shareBtn!.click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(renderDataUrlMock).toHaveBeenCalledTimes(1);
    expect(renderDataUrlMock.mock.calls[0][0].highRes).toBe(true);
    expect(onSavePiece).toHaveBeenCalledTimes(1);
    expect(onSavePiece.mock.calls[0][0].renderedDataUrl).toBe("data:image/jpeg;base64,FULL_RES_EXPORT");
    expect(onContinueToShare).toHaveBeenCalledTimes(1);
    expect(renderCanvasMock).toHaveBeenCalledTimes(1);
  });
});
