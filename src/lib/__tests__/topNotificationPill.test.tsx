// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TopNotificationPill } from "@/components/TopNotificationPill";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("TopNotificationPill (Apple-style top notification bar)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("renders a compact top-positioned pill bar without Dismiss bloat", async () => {
    const onDismiss = vi.fn();

    await act(async () => {
      root.render(
        <TopNotificationPill
          message="Look copied"
          icon="sparkle"
          onDismiss={onDismiss}
        />,
      );
    });

    const pill = container.querySelector<HTMLDivElement>(".top-pill-toast");
    expect(pill).not.toBeNull();
    expect(pill?.className).toContain("liquid-glass");
    expect(pill?.className).not.toContain("is-below-header");
    expect(pill?.getAttribute("role")).toBe("status");
    expect(pill?.textContent).toBe("Look copied");
    expect(pill?.textContent).not.toContain("Dismiss");

    await act(async () => {
      pill?.click();
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("supports below-header and light appearance variants plus isolated Undo click", async () => {
    const onUndo = vi.fn();
    const onDismiss = vi.fn();

    await act(async () => {
      root.render(
        <TopNotificationPill
          message="Deleted 2 photos"
          icon="trash"
          dark={false}
          placement="below-header"
          actionLabel="Undo"
          onAction={onUndo}
          onDismiss={onDismiss}
        />,
      );
    });

    const pill = container.querySelector<HTMLDivElement>(".top-pill-toast");
    expect(pill?.className).toContain("liquid-glass-light");
    expect(pill?.className).toContain("is-light");
    expect(pill?.className).toContain("is-below-header");

    const undoBtn = pill?.querySelector<HTMLButtonElement>(".top-pill-toast-btn.is-primary");
    expect(undoBtn?.textContent).toBe("Undo");

    await act(async () => {
      undoBtn?.click();
    });
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("renders alertdialog delete confirmation pill with Cancel and red Delete buttons", async () => {
    const onCancel = vi.fn();
    const onDelete = vi.fn();

    await act(async () => {
      root.render(
        <TopNotificationPill
          role="alertdialog"
          tone="danger"
          icon="trash"
          message="Delete 3 photos?"
          secondaryLabel="Cancel"
          onSecondaryAction={onCancel}
          actionLabel="Delete"
          actionTone="danger"
          onAction={onDelete}
        />,
      );
    });

    const dialog = container.querySelector<HTMLDivElement>('.top-pill-toast[role="alertdialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.dataset.tone).toBe("danger");

    const buttons = Array.from(dialog?.querySelectorAll("button") ?? []);
    expect(buttons.map((b) => b.textContent)).toEqual(["Cancel", "Delete"]);
    expect(buttons[1]?.className).toContain("is-danger");

    await act(async () => {
      buttons[0]?.click();
      buttons[1]?.click();
    });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledTimes(1);
  });
});
