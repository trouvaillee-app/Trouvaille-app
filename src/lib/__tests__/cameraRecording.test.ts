import { afterEach, describe, expect, it, vi } from "vitest";
import { recordCameraClip } from "../cameraRecording";
import { lockVideoTakeSize, videoRaster } from "../videoExposure";

afterEach(() => vi.unstubAllGlobals());

describe("cameraRecording", () => {
  it("rejects an audio-only stream when the canvas supplies no video track", async () => {
    const mic = { stop: vi.fn() };
    vi.stubGlobal("MediaRecorder", class {
      static isTypeSupported() { return true; }
    });
    vi.stubGlobal("navigator", {
      mediaDevices: { getUserMedia: async () => ({ getTracks: () => [mic] }) },
    });
    const canvas = { captureStream: () => ({ getVideoTracks: () => [] }) } as unknown as HTMLCanvasElement;
    const started = vi.fn();
    await expect(
      recordCameraClip(canvas, undefined, true, new AbortController().signal, started, vi.fn()),
    ).rejects.toThrow("frame capture unavailable");
    expect(mic.stop).toHaveBeenCalledOnce();
    expect(started).not.toHaveBeenCalled();
  });

  it("releases tracks after a recorder accepts stop but never finalizes", async () => {
    vi.useFakeTimers();
    const video = { stop: vi.fn() };
    const canvas = { captureStream: () => ({ getVideoTracks: () => [video] }) } as unknown as HTMLCanvasElement;
    vi.stubGlobal("MediaStream", class {});
    vi.stubGlobal("MediaRecorder", class {
      static isTypeSupported() { return true; }
      state = "inactive";
      start() { this.state = "recording"; }
      stop() { this.state = "inactive"; }
    });
    try {
      const session = new AbortController();
      const result = recordCameraClip(canvas, 24, false, session.signal, vi.fn(), vi.fn());
      const failure = expect(result).rejects.toThrow("could not finish");
      session.abort();
      await vi.runAllTimersAsync();
      await failure;
      expect(video.stop).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("releases tracks and retries fallback MIME types on NotSupportedError", async () => {
    const video = { stop: vi.fn() };
    const canvas = { captureStream: () => ({ getVideoTracks: () => [video] }) } as unknown as HTMLCanvasElement;
    vi.stubGlobal("MediaStream", class {});
    let attempts = 0;
    vi.stubGlobal("MediaRecorder", class {
      static isTypeSupported() { return true; }
      state = "inactive";
      mimeType: string;
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      constructor(_stream: MediaStream, opts: { mimeType: string }) {
        attempts += 1;
        if (attempts === 1) throw new DOMException("Not supported", "NotSupportedError");
        this.mimeType = opts.mimeType;
      }
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        this.ondataavailable?.({ data: new Blob(["frame"], { type: this.mimeType }) });
        this.onstop?.();
      }
    });

    const session = new AbortController();
    const started = vi.fn(() => session.abort());
    const blob = await recordCameraClip(canvas, undefined, false, session.signal, started, vi.fn());
    expect(attempts).toBe(2);
    expect(blob.size).toBeGreaterThan(0);
    expect(video.stop).toHaveBeenCalledOnce();
  });

  it("disposes late microphone permission results when recording has been cancelled", async () => {
    const mic = { stop: vi.fn() };
    let grant!: (value: { getTracks(): typeof mic[] }) => void;
    const request = new Promise((resolve) => { grant = resolve; });
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: () => request } });
    vi.stubGlobal("MediaRecorder", class {
      static isTypeSupported() { return true; }
    });
    const captureStream = vi.fn();
    const started = vi.fn();
    const session = new AbortController();
    const clip = recordCameraClip(
      { captureStream } as unknown as HTMLCanvasElement,
      undefined,
      true,
      session.signal,
      started,
      vi.fn(),
    );
    session.abort();
    grant({ getTracks: () => [mic] });
    await expect(clip).rejects.toMatchObject({ name: "AbortError" });
    expect(mic.stop).toHaveBeenCalledOnce();
    expect(captureStream).not.toHaveBeenCalled();
    expect(started).not.toHaveBeenCalled();
  });
});

describe("videoExposure", () => {
  it("enforces even H.264 dimensions within the live pixel budget and locks take size", () => {
    expect(videoRaster({ width: 1920, height: 803 }, 1200)).toEqual({ width: 1200, height: 502 });
    expect(videoRaster({ width: 361, height: 481 }, 1200)).toEqual({ width: 362, height: 482 });
    expect(lockVideoTakeSize({ width: 1051, height: 1401 }, 3 / 4, 1200)).toEqual({
      width: 900,
      height: 1200,
      aspect: 0.75,
    });
  });
});
