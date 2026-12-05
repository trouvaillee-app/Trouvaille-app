import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const deleteFileMock = vi.fn().mockResolvedValue(undefined);

vi.mock("@capacitor/filesystem", () => ({
  Directory: { Documents: "DOCUMENTS", Data: "DATA" },
  Filesystem: {
    deleteFile: (...args: unknown[]) => deleteFileMock(...args),
  },
}));

import { loadExportSourceImage } from "../filmEngine";
import { createInitialAppState, purgeOrphanedNativePhotoFiles } from "../rollStorage";
import { createDefaultRecipe } from "../filmStocks";
import type { RollPhotoItem } from "@/types";

describe("Phase 5 RAW Develop on WebGL Fallback Export (P5-B)", () => {
  const originalImage = globalThis.Image;

  beforeEach(() => {
    deleteFileMock.mockClear();
  });

  afterEach(() => {
    globalThis.Image = originalImage;
    vi.restoreAllMocks();
  });

  it("loads sourceOverrideUrl before master or preview when provided", async () => {
    const loadedSrcs: string[] = [];
    class MockImage {
      crossOrigin = "";
      private _src = "";
      get src() {
        return this._src;
      }
      set src(val: string) {
        this._src = val;
        loadedSrcs.push(val);
      }
      async decode() {
        return;
      }
    }
    globalThis.Image = MockImage as unknown as typeof Image;

    const img = await loadExportSourceImage(
      {
        originalDataUrl: "data:image/jpeg;base64,preview",
        masterFileUri: "trouvaille-cam://media/photos/abc-master.heic",
      },
      "trouvaille-cam://media/photos/p1-export-rawdev.jpg?v=1",
    );

    expect((img as unknown as { src: string }).src).toBe(
      "trouvaille-cam://media/photos/p1-export-rawdev.jpg?v=1",
    );
    expect(loadedSrcs).toEqual(["trouvaille-cam://media/photos/p1-export-rawdev.jpg?v=1"]);
  });

  it("purges -export-rawdev.jpg sidecars when removing a photo", async () => {
    const photo: RollPhotoItem = {
      id: "photo_42",
      rollId: "roll_1",
      frameNumber: 1,
      source: "capture",
      originalDataUrl: "trouvaille-cam://media/photos/cap1-preview.jpg",
      masterFileUri: "file:///var/mobile/Documents/photos/cap1-master.heic",
      rawFileUri: "file:///var/mobile/Documents/photos/cap1-raw.dng",
      recipe: createDefaultRecipe("portra-atelier", false),
      createdAt: "2026-01-01T00:00:00.000Z",
    };

    const emptyState = createInitialAppState();

    await purgeOrphanedNativePhotoFiles([photo], emptyState);

    const calls = deleteFileMock.mock.calls.map((c) => c[0]);
    expect(calls).toContainEqual({ path: "photos/photo_42-export-rawdev.jpg", directory: "DOCUMENTS" });
    expect(calls).toContainEqual({ path: "photos/cap1-export-rawdev.jpg", directory: "DOCUMENTS" });
  });

  it("raises native renderRawDevelop maxEdge cap to 8192", () => {
    const pluginSrc = readFileSync(
      resolve(process.cwd(), "ios/App/App/TrouvailleCameraPlugin.swift"),
      "utf8",
    );
    expect(pluginSrc).toContain("min(8192");
  });
});
