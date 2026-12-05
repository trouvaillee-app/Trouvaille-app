import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { extractNativeMediaRelativePath, toNativeIosMediaUrl } from "@/lib/videoStorage";

const swiftPluginSrc = fs.readFileSync(
  path.resolve(process.cwd(), "ios/App/App/TrouvailleCameraPlugin.swift"),
  "utf8",
);

describe("Phase 3-A: crash-safe fragmented .mov recording & thermal guard", () => {
  it("writes live takes to fragmented QuickTime .mov with movieFragmentInterval", () => {
    expect(swiftPluginSrc).toContain("fileType: .mov");
    expect(swiftPluginSrc).toContain("movieFragmentInterval");
    expect(swiftPluginSrc).toContain("shouldOptimizeForNetworkUse = false");
  });

  it("monitors thermalStateDidChangeNotification and emits cameraThermal events", () => {
    expect(swiftPluginSrc).toContain("thermalStateDidChangeNotification");
    expect(swiftPluginSrc).toContain('"cameraThermal"');
  });

  it("resolves .mov video paths cleanly through videoStorage helpers", () => {
    expect(
      extractNativeMediaRelativePath("/var/mobile/Containers/Data/Application/UUID/Documents/videos/take-1.mov"),
    ).toEqual({ folder: "videos", filename: "take-1.mov" });
    expect(
      toNativeIosMediaUrl("/var/mobile/Documents/videos/take-1.mov"),
    ).toBe("trouvaille-cam://media/videos/take-1.mov");
  });
});

describe("Phase 3-B: white balance lock during video takes", () => {
  it("locks continuous AWB on recording start and restores via restoreRecordingWhiteBalanceOnSessionQueue", () => {
    expect(swiftPluginSrc).toContain("recordingLockedWhiteBalance");
    expect(swiftPluginSrc).toContain("restoreRecordingWhiteBalanceOnSessionQueue");
    expect(swiftPluginSrc).toContain("device.whiteBalanceMode == .continuousAutoWhiteBalance");
  });
});
