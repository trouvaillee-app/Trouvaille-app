import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RollPhotoItem } from "@/types";
import { createDefaultRecipe } from "@/lib/filmStocks";
import { renderFilmFrameToCanvas } from "@/lib/filmEngine";
import { FilmVideoCanvas, type FilmVideoCanvasHandle } from "./FilmVideoCanvas";

vi.mock("@/lib/filmEngine", () => ({
  renderFilmFrameToCanvas: vi.fn(),
  formatFilmDateStamp: vi.fn(() => "26 12 02"),
  getEffectiveCropDimensions: vi.fn((w: number, h: number) => ({ width: w, height: h, ratio: w / h })),
}));

vi.mock("@/lib/videoStorage", () => ({
  resolveVideoPlaybackUrl: vi.fn(async () => ({ url: "blob:mock-video-clip" })),
}));

function makeVideoPhoto(): RollPhotoItem {
  return {
    id: "vid_test_1",
    originalDataUrl: "",
    mediaType: "video",
    videoUri: "blob:mock-video-clip",
    videoMeta: {
      durationSec: 11,
      width: 1920,
      height: 1080,
      fps: 24,
      hasAudio: true,
      muted: false,
      trimStart: 3.2,
      trimEnd: 8.5,
    },
    createdAt: "2026-12-02T06:42:00.000Z",
    source: "capture",
    recipe: createDefaultRecipe("aster-400", false),
  };
}

describe("FilmVideoCanvas — Develop video playback & trim regression", () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("mounts <video> inline, seeks once to trimStart without thrashing while seeking, advances time, and loops at trimEnd", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const rafQueue: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const drawImage = vi.fn();
    const ctxSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const onTimeUpdate = vi.fn();
    const onPlayingChange = vi.fn();
    const ref = createRef<FilmVideoCanvasHandle>();

    try {
      act(() => {
        root.render(
          <FilmVideoCanvas
            ref={ref}
            photo={makeVideoPhoto()}
            playing={true}
            muted={false}
            trimStart={3.2}
            trimEnd={8.5}
            onTimeUpdate={onTimeUpdate}
            onPlayingChange={onPlayingChange}
          />,
        );
      });

      const video = host.querySelector("video") as HTMLVideoElement | null;
      expect(video).not.toBeNull();
      expect(video!.isConnected).toBe(true);
      expect(video!.hasAttribute("playsinline")).toBe(true);
      expect(video!.hasAttribute("webkit-playsinline")).toBe(true);

      // Stub HTMLMediaElement playback properties & simulate async seek latency
      let currentTimeVal = 0;
      let seekingVal = false;
      let pausedVal = true;
      let readyStateVal = 0;
      const seekWrites: number[] = [];

      Object.defineProperty(video!, "duration", { configurable: true, get: () => 11 });
      Object.defineProperty(video!, "videoWidth", { configurable: true, get: () => 1920 });
      Object.defineProperty(video!, "videoHeight", { configurable: true, get: () => 1080 });
      Object.defineProperty(video!, "readyState", { configurable: true, get: () => readyStateVal });
      Object.defineProperty(video!, "paused", { configurable: true, get: () => pausedVal });
      Object.defineProperty(video!, "seeking", { configurable: true, get: () => seekingVal });
      Object.defineProperty(video!, "currentTime", {
        configurable: true,
        get: () => currentTimeVal,
        set: (v: number) => {
          seekWrites.push(v);
          seekingVal = true;
          // Simulate WebKit keeping currentTime at old value until seeked completes
        },
      });
      video!.load = vi.fn();
      video!.play = vi.fn(async () => {
        pausedVal = false;
      });
      video!.pause = vi.fn(() => {
        pausedVal = true;
      });

      // Flush resolveVideoPlaybackUrl microtask
      await act(async () => {
        await Promise.resolve();
      });

      // Metadata + first frame arrive
      readyStateVal = 4;
      act(() => {
        video!.dispatchEvent(new Event("loadedmetadata"));
      });

      // Should have issued exactly ONE seek to trimStart (3.2)
      expect(seekWrites).toEqual([3.2]);

      // Run multiple rAF ticks while seeking is still in progress: MUST NOT re-seek!
      for (let i = 0; i < 4; i++) {
        const nextCb = rafQueue.shift();
        if (nextCb) act(() => nextCb(performance.now() + i * 16));
      }
      expect(seekWrites).toEqual([3.2]);

      // Seek completes at 3.2s
      currentTimeVal = 3.2;
      seekingVal = false;
      act(() => {
        video!.dispatchEvent(new Event("seeked"));
        video!.dispatchEvent(new Event("playing"));
      });

      expect(onTimeUpdate).toHaveBeenLastCalledWith(3.2, 11);
      expect(renderFilmFrameToCanvas).toHaveBeenCalled();

      // Advance playback smoothly past trimStart
      currentTimeVal = 4.6;
      const tickCb = rafQueue.shift();
      act(() => {
        tickCb?.(performance.now() + 200);
      });
      expect(onTimeUpdate).toHaveBeenLastCalledWith(4.6, 11);

      // Reach trimEnd (8.5): should loop back to trimStart (3.2) cleanly
      currentTimeVal = 8.5;
      const loopCb = rafQueue.shift();
      act(() => {
        loopCb?.(performance.now() + 400);
      });
      expect(seekWrites).toEqual([3.2, 3.2]);
      expect(onPlayingChange).not.toHaveBeenCalledWith(false);
    } finally {
      act(() => root.unmount());
      host.remove();
      ctxSpy.mockRestore();
    }
  });

  it("falls back to muted when unmuted autoplay rejects and notifies onPlayingChange(false) if playback still fails", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const onPlayingChange = vi.fn();

    try {
      act(() => {
        root.render(
          <FilmVideoCanvas
            photo={makeVideoPhoto()}
            playing={true}
            muted={false}
            onPlayingChange={onPlayingChange}
          />,
        );
      });

      const video = host.querySelector("video") as HTMLVideoElement;
      video.load = vi.fn();
      video.pause = vi.fn();
      Object.defineProperty(video, "paused", { configurable: true, get: () => true });
      const playMock = vi.fn(() => Promise.reject(new DOMException("Blocked", "NotAllowedError")));
      video.play = playMock;

      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      // Attempted unmuted first, then retried muted, then accurately reverted playing state to false
      expect(playMock).toHaveBeenCalledTimes(2);
      expect(video.muted).toBe(true);
      expect(onPlayingChange).toHaveBeenCalledWith(false);
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });
});
