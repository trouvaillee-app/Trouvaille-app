import { describe, expect, it, vi } from "vitest";
import { enableContinuousAutofocus, getFocusModes } from "../cameraAutofocus";
import { queueNativeCameraOperation } from "../nativeCameraSession";

describe("cameraAutofocus", () => {
  it("reads focus modes independently of pointsOfInterest support", () => {
    const track = {
      getCapabilities: () => ({ focusMode: ["continuous", "single-shot", "manual"] }),
    } as unknown as MediaStreamTrack;
    expect(getFocusModes(track)).toEqual(["continuous", "single-shot"]);
  });

  it("enables continuous autofocus without failing when constraints reject", async () => {
    const track = {
      getCapabilities: () => ({ focusMode: ["continuous", "single-shot"] }),
      getConstraints: () => ({ width: { ideal: 1920 } }),
      applyConstraints: vi.fn().mockResolvedValue(undefined),
      getSettings: () => ({ focusMode: "continuous" }),
    } as unknown as MediaStreamTrack;

    const modes = getFocusModes(track);
    expect(await enableContinuousAutofocus(track, modes)).toBe(true);
    expect(track.applyConstraints).toHaveBeenCalledWith({
      width: { ideal: 1920 },
      focusMode: { ideal: "continuous" },
    });

    const rejected = {
      ...track,
      applyConstraints: vi.fn().mockRejectedValue(new Error("unsupported")),
    } as unknown as MediaStreamTrack;
    expect(await enableContinuousAutofocus(rejected, modes)).toBe(false);
    expect(await enableContinuousAutofocus(track, [])).toBe(false);
  });
});

describe("nativeCameraSession", () => {
  it("serializes delayed start, stop, and next start and recovers after rejection", async () => {
    const order: string[] = [];
    let finishFirst!: () => void;

    const first = queueNativeCameraOperation(async () => {
      order.push("start-1");
      await new Promise<void>((resolve) => {
        finishFirst = resolve;
      });
    });
    const stop = queueNativeCameraOperation(async () => {
      order.push("stop-1");
      throw new Error("stop failed");
    });
    const next = queueNativeCameraOperation(async () => {
      order.push("start-2");
    });

    await Promise.resolve();
    expect(order).toEqual(["start-1"]);
    finishFirst();
    await first;
    await expect(stop).rejects.toThrow("stop failed");
    await next;
    expect(order).toEqual(["start-1", "stop-1", "start-2"]);
  });
});
