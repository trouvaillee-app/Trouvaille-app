import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RollPhotoItem } from "@/types";
import { createDefaultRecipe } from "@/lib/filmStocks";
import { DevelopScreen } from "@/components/DevelopScreen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Array<{ root: Root; host: HTMLDivElement }> = [];

afterEach(() => {
  while (roots.length > 0) {
    const entry = roots.pop()!;
    act(() => entry.root.unmount());
    entry.host.remove();
  }
});

function makePhoto(): RollPhotoItem {
  return {
    id: "ph_zoom_1",
    originalDataUrl: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
    caption: "Frame 01",
    createdAt: "2026-12-05T12:00:00.000Z",
    source: "capture",
    recipe: createDefaultRecipe("aster-400", false),
  };
}

function pointerEvent(type: string, opts: { pointerId: number; clientX: number; clientY: number }) {
  const Ev = typeof PointerEvent !== "undefined" ? PointerEvent : MouseEvent;
  const ev = new Ev(type, { bubbles: true, clientX: opts.clientX, clientY: opts.clientY });
  Object.defineProperty(ev, "pointerId", { value: opts.pointerId });
  return ev;
}

describe("Phase 4-A: DevelopScreen pinch-zoom and double-tap loupe", () => {
  it("toggles 2.5x zoom on double-tap and clamps 2-pointer pinch to [1, 4]", () => {
    const onNextPhoto = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push({ root, host });

    act(() => {
      root.render(
        <DevelopScreen
          photo={makePhoto()}
          canExportFullResolution
          onOpenPro={vi.fn()}
          onUpdateRecipe={vi.fn()}
          onBack={vi.fn()}
          onCompose={vi.fn()}
          onNextPhoto={onNextPhoto}
        />,
      );
    });

    const zoomLayer = host.querySelector(".develop-zoom-layer") as HTMLDivElement | null;
    expect(zoomLayer).not.toBeNull();
    expect(zoomLayer!.style.transform).toContain("scale(1)");

    // Double-tap -> scale(2.5)
    act(() => {
      zoomLayer!.dispatchEvent(pointerEvent("pointerdown", { pointerId: 1, clientX: 180, clientY: 220 }));
      zoomLayer!.dispatchEvent(pointerEvent("pointerup", { pointerId: 1, clientX: 180, clientY: 220 }));
    });
    act(() => {
      zoomLayer!.dispatchEvent(pointerEvent("pointerdown", { pointerId: 1, clientX: 182, clientY: 221 }));
      zoomLayer!.dispatchEvent(pointerEvent("pointerup", { pointerId: 1, clientX: 182, clientY: 221 }));
    });
    expect(zoomLayer!.style.transform).toContain("scale(2.5)");

    // Swipe while zoomed must NOT trigger onNextPhoto
    act(() => {
      zoomLayer!.dispatchEvent(pointerEvent("pointerdown", { pointerId: 1, clientX: 280, clientY: 200 }));
      zoomLayer!.dispatchEvent(pointerEvent("pointerup", { pointerId: 1, clientX: 80, clientY: 200 }));
    });
    expect(onNextPhoto).not.toHaveBeenCalled();

    // Second double-tap -> reset to scale(1)
    act(() => {
      zoomLayer!.dispatchEvent(pointerEvent("pointerdown", { pointerId: 1, clientX: 180, clientY: 220 }));
      zoomLayer!.dispatchEvent(pointerEvent("pointerup", { pointerId: 1, clientX: 180, clientY: 220 }));
    });
    act(() => {
      zoomLayer!.dispatchEvent(pointerEvent("pointerdown", { pointerId: 1, clientX: 180, clientY: 220 }));
      zoomLayer!.dispatchEvent(pointerEvent("pointerup", { pointerId: 1, clientX: 180, clientY: 220 }));
    });
    expect(zoomLayer!.style.transform).toContain("scale(1)");

    // Two-pointer pinch clamps at 4x max
    act(() => {
      zoomLayer!.dispatchEvent(pointerEvent("pointerdown", { pointerId: 1, clientX: 100, clientY: 200 }));
      zoomLayer!.dispatchEvent(pointerEvent("pointerdown", { pointerId: 2, clientX: 150, clientY: 200 }));
      zoomLayer!.dispatchEvent(pointerEvent("pointermove", { pointerId: 2, clientX: 400, clientY: 200 }));
    });
    expect(zoomLayer!.style.transform).toContain("scale(4)");
  });
});
