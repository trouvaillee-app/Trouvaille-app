import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canUseCameraTorch, setCameraTorch, waitForRetinaFlashExposure, waitForTorchExposure } from "../cameraFlash";

describe("cameraFlash helpers", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("detects torch capability safely", () => {
    const supported = { getCapabilities: () => ({ torch: true }) } as unknown as MediaStreamTrack;
    const listSupported = { getCapabilities: () => ({ torch: [false, true] }) } as unknown as MediaStreamTrack;
    const unsupported = { getCapabilities: () => ({}) } as unknown as MediaStreamTrack;
    const throwing = {
      getCapabilities: () => {
        throw new Error("no capabilities");
      },
    } as unknown as MediaStreamTrack;

    expect(canUseCameraTorch(supported)).toBe(true);
    expect(canUseCameraTorch(listSupported)).toBe(true);
    expect(canUseCameraTorch(unsupported)).toBe(false);
    expect(canUseCameraTorch(throwing)).toBe(false);
  });

  it("applies minimal torch constraints without echoing stale stream constraints", async () => {
    const applyConstraints = vi.fn().mockResolvedValue(undefined);
    const getConstraints = vi.fn().mockReturnValue({
      facingMode: "environment",
      width: { ideal: 1080 },
      height: { ideal: 1440 },
      focusMode: { ideal: "continuous" },
    });
    const track = { applyConstraints, getConstraints } as unknown as MediaStreamTrack;

    await setCameraTorch(track, true);
    expect(applyConstraints).toHaveBeenCalledTimes(1);
    expect(applyConstraints).toHaveBeenCalledWith({ advanced: [{ torch: true }] });
    expect(getConstraints).not.toHaveBeenCalled();

    await setCameraTorch(track, false);
    expect(applyConstraints).toHaveBeenLastCalledWith({ advanced: [{ torch: false }] });
  });

  it("falls back to direct torch constraint when advanced payload fails", async () => {
    const applyConstraints = vi
      .fn()
      .mockRejectedValueOnce(new Error("advanced unsupported"))
      .mockResolvedValueOnce(undefined);
    const track = { applyConstraints } as unknown as MediaStreamTrack;

    await setCameraTorch(track, true);
    expect(applyConstraints).toHaveBeenNthCalledWith(1, { advanced: [{ torch: true }] });
    expect(applyConstraints).toHaveBeenNthCalledWith(2, { torch: true });
  });

  it("keeps the selected ultra-wide lens when changing torch state", async () => {
    const applyConstraints = vi.fn().mockResolvedValue(undefined);
    const track = { applyConstraints } as unknown as MediaStreamTrack;

    await setCameraTorch(track, true, 0.5);
    expect(applyConstraints).toHaveBeenCalledWith({ zoom: { exact: 0.5 }, advanced: [{ torch: true }] });
  });

  it("resolves waitForTorchExposure immediately on abort and after settle window", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(waitForTorchExposure(controller.signal)).resolves.toBeUndefined();

    const activeController = new AbortController();
    let done = false;
    const promise = waitForTorchExposure(activeController.signal, undefined, 260).then(() => {
      done = true;
    });

    await vi.advanceTimersByTimeAsync(200);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(70);
    await promise;
    expect(done).toBe(true);
  });

  it("supports front Retina screen flash pre-illumination settle", async () => {
    const controller = new AbortController();
    let settled = false;
    const promise = waitForRetinaFlashExposure(controller.signal, undefined, 240).then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(200);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(50);
    await promise;
    expect(settled).toBe(true);
  });
});
