import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

const deleteFileMock = vi.fn().mockResolvedValue(undefined);

vi.mock("@capacitor/filesystem", () => ({
  Directory: { Documents: "DOCUMENTS", Data: "DATA" },
  Filesystem: {
    deleteFile: (...args: unknown[]) => deleteFileMock(...args),
  },
}));

import {
  captureFrameToActiveRoll,
  createInitialAppState,
  deleteRollPhotos,
  purgeOrphanedNativePhotoFiles,
} from "@/lib/rollStorage";

describe("Phase 2-D: Keep DNG, Save RAW to Photos, and orphaned file cleanup", () => {
  beforeEach(() => {
    deleteFileMock.mockClear();
  });

  it("persists rawFileUri and rawCaptureGeometry on captureFrameToActiveRoll", () => {
    const state = createInitialAppState();
    const { photo } = captureFrameToActiveRoll(state, "trouvaille-cam://media/photos/cap1-preview.jpg", undefined, {
      photoFileUri: "file:///var/mobile/Documents/photos/cap1-master.heic",
      masterFileUri: "file:///var/mobile/Documents/photos/cap1-master.heic",
      rawFileUri: "file:///var/mobile/Documents/photos/cap1-raw.dng",
      rawCaptureGeometry: {
        crop: { x: 0.05, y: 0.05, width: 0.9, height: 0.9 },
        rotation: 90,
        mirror: false,
      },
    });
    expect(photo.rawFileUri).toBe("file:///var/mobile/Documents/photos/cap1-raw.dng");
    expect(photo.rawCaptureGeometry).toEqual({
      crop: { x: 0.05, y: 0.05, width: 0.9, height: 0.9 },
      rotation: 90,
      mirror: false,
    });
  });

  it("purges orphaned native photo files, maps preview web paths to Documents, and skips shared refs", async () => {
    let state = createInitialAppState();
    const first = captureFrameToActiveRoll(state, "trouvaille-cam://media/photos/capA-preview.jpg?v=1", undefined, {
      photoFileUri: "file:///var/mobile/Documents/photos/capA-master.heic",
      masterFileUri: "file:///var/mobile/Documents/photos/capA-master.heic",
      maskFileUri: "file:///var/mobile/Documents/photos/shared-mask.jpg",
      rawFileUri: "file:///var/mobile/Documents/photos/capA-raw.dng",
    });
    state = first.nextState;

    const second = captureFrameToActiveRoll(state, "trouvaille-cam://media/photos/capB-preview.jpg", undefined, {
      photoFileUri: "file:///var/mobile/Documents/photos/capB-master.heic",
      masterFileUri: "file:///var/mobile/Documents/photos/capB-master.heic",
      maskFileUri: "file:///var/mobile/Documents/photos/shared-mask.jpg",
    });
    state = second.nextState;

    const remaining = deleteRollPhotos(state, [first.photo.id]);
    await purgeOrphanedNativePhotoFiles([first.photo], remaining);

    const calls = deleteFileMock.mock.calls.map((c) => c[0]);
    expect(calls).toContainEqual({ path: "photos/capA-master.heic", directory: "DOCUMENTS" });
    expect(calls).toContainEqual({ path: "photos/capA-raw.dng", directory: "DOCUMENTS" });
    expect(calls).toContainEqual({ path: "photos/capA-preview.jpg", directory: "DOCUMENTS" });
    expect(calls).not.toContainEqual({ path: "photos/shared-mask.jpg", directory: "DOCUMENTS" });
  });

  it("wires -raw.dng persistence and saveRawToLibrary in TrouvailleCameraPlugin.swift", () => {
    const swiftPath = path.resolve(process.cwd(), "ios/App/App/TrouvailleCameraPlugin.swift");
    const src = fs.readFileSync(swiftPath, "utf8");
    expect(src).toContain('CAPPluginMethod(name: "saveRawToLibrary"');
    expect(src).toContain("-raw.dng");
    expect(src).toContain("func saveRawToLibrary(");
    expect(src).toContain("RAW_NOT_FOUND");
  });
});
