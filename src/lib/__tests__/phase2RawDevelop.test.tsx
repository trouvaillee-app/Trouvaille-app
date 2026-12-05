import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { RollPhotoItem } from "@/types";
import { createDefaultRecipe } from "@/lib/filmStocks";
import { createLookRecipe } from "@/lib/cameraLooks";
import { bakeNativeExportPayload, hasNonNeutralRawDevelop, isPureOriginalRecipe } from "@/lib/filmEngine";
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

function makePhoto(overrides: Partial<RollPhotoItem> = {}): RollPhotoItem {
  return {
    id: "ph_raw_1",
    originalDataUrl: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
    caption: "Frame 01",
    createdAt: "2026-12-05T12:00:00.000Z",
    source: "capture",
    recipe: createDefaultRecipe("aster-400", false),
    ...overrides,
  };
}

function renderDevelop(photo: RollPhotoItem, onUpdateRecipe = vi.fn()) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push({ root, host });
  act(() => {
    root.render(
      <DevelopScreen
        photo={photo}
        canExportFullResolution
        onOpenPro={vi.fn()}
        onUpdateRecipe={onUpdateRecipe}
        onBack={vi.fn()}
        onCompose={vi.fn()}
      />,
    );
  });
  return { host, onUpdateRecipe };
}

describe("Phase 2-E: Non-destructive RAW Develop", () => {
  it("disables pure-original pass-through and attaches raw to native payload only when non-neutral", () => {
    const orig = createLookRecipe("aster-400", { kind: "original" }, false);
    expect(isPureOriginalRecipe(orig)).toBe(true);
    expect(hasNonNeutralRawDevelop(orig.raw)).toBe(false);
    expect(bakeNativeExportPayload(orig).raw).toBeUndefined();

    const neutralRaw = { ...orig, raw: { exposure: 0, highlights: 0, shadows: 0, noise: 0 } };
    expect(isPureOriginalRecipe(neutralRaw)).toBe(true);
    expect(bakeNativeExportPayload(neutralRaw).raw).toBeUndefined();

    const developed = { ...orig, raw: { exposure: -0.6, highlights: 45, shadows: 20, noise: 15 } };
    expect(isPureOriginalRecipe(developed)).toBe(false);
    const payload = bakeNativeExportPayload(developed);
    expect(payload.isOriginalPassThrough).toBe(false);
    expect(payload.raw).toEqual({ exposure: -0.6, highlights: 45, shadows: 20, noise: 15 });
  });

  it("shows RAW tab and 4 RAW Develop sliders only when photo.rawFileUri is set", () => {
    const { host: heicHost } = renderDevelop(makePhoto({ rawFileUri: undefined }));
    const heicRawTab = Array.from(heicHost.querySelectorAll("button")).find((b) => b.textContent?.trim() === "RAW");
    expect(heicRawTab).toBeUndefined();

    const onUpdateRecipe = vi.fn();
    const { host: rawHost } = renderDevelop(
      makePhoto({ rawFileUri: "file:///var/mobile/Documents/photos/cap1-raw.dng" }),
      onUpdateRecipe,
    );
    const rawTab = Array.from(rawHost.querySelectorAll("button")).find((b) => b.textContent?.trim() === "RAW");
    expect(rawTab).toBeTruthy();

    act(() => {
      rawTab!.click();
    });

    expect(rawHost.querySelector('input[aria-label="RAW Exposure"]')).toBeTruthy();
    expect(rawHost.querySelector('input[aria-label="RAW Highlights"]')).toBeTruthy();
    expect(rawHost.querySelector('input[aria-label="RAW Shadows"]')).toBeTruthy();
    expect(rawHost.querySelector('input[aria-label="RAW Noise"]')).toBeTruthy();
  });

  it("wires renderRawDevelop, boostShadowAmount, and -rawdev.jpg in TrouvailleCameraPlugin.swift", () => {
    const swiftPath = path.resolve(process.cwd(), "ios/App/App/TrouvailleCameraPlugin.swift");
    const src = fs.readFileSync(swiftPath, "utf8");
    expect(src).toContain('CAPPluginMethod(name: "renderRawDevelop"');
    expect(src).toContain("func renderRawDevelop(");
    expect(src).toContain("func decodeRawWithDevelop(");
    expect(src).toContain("boostShadowAmount");
    expect(src).toContain("-rawdev.jpg");
  });
});
