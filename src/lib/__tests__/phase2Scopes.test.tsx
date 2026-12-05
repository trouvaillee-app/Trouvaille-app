// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRef } from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { CaptureHistogram } from "../../components/CaptureHistogram";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Phase 2-A Native Live Histogram & Metal Zebra Scopes", () => {
  it("renders CaptureHistogram directly from native bins without probing canvas", async () => {
    const fillRect = vi.fn();
    const clearRect = vi.fn();
    const beginPath = vi.fn();
    const moveTo = vi.fn();
    const lineTo = vi.fn();
    const stroke = vi.fn();
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
      fillRect,
      clearRect,
      beginPath,
      moveTo,
      lineTo,
      stroke,
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const sourceRef = createRef<HTMLCanvasElement>();
    const bins = Array.from({ length: 64 }, (_, i) => (i === 32 ? 120 : 10));

    try {
      await act(async () => {
        root.render(<CaptureHistogram sourceCanvasRef={sourceRef} active bins={bins} clipHi={0.05} />);
      });
      expect(container.querySelector(".capture-histogram")).not.toBeNull();
      expect(clearRect).toHaveBeenCalled();
      // 64 histogram bars + 1 highlight clip indicator bar
      expect(fillRect.mock.calls.length).toBe(65);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
      HTMLCanvasElement.prototype.getContext = origGetContext;
    }
  });

  it("wires setNativeScopes, cameraHistogram, and Metal finishB.z zebra in Swift/Metal", () => {
    const swiftSrc = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleCameraPlugin.swift"), "utf8");
    const metalSrc = readFileSync(resolve(process.cwd(), "ios/App/App/TrouvailleFilmShaders.metal"), "utf8");

    expect(swiftSrc).toContain('CAPPluginMethod(name: "setNativeScopes"');
    expect(swiftSrc).toContain("@objc func setNativeScopes(");
    expect(swiftSrc).toContain('notifyListeners("cameraHistogram"');
    expect(metalSrc).toContain("u.finishB.z > 0.001f");
  });
});
