import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const swiftPluginSrc = fs.readFileSync(
  path.resolve(process.cwd(), "ios/App/App/TrouvailleCameraPlugin.swift"),
  "utf8",
);

describe("Phase 3-C: 10-bit camera source in Video Mode", () => {
  it("requests 10-bit 4:2:0 video buffers and transfers to 64RGBAHalf for Metal", () => {
    expect(swiftPluginSrc).toContain("kCVPixelFormatType_420YpCbCr10BiPlanarVideoRange");
    expect(swiftPluginSrc).toContain("VTPixelTransferSessionTransferImage");
    expect(swiftPluginSrc).toContain("kCVPixelFormatType_64RGBAHalf");
    expect(swiftPluginSrc).toContain(".rgba16Float");
  });

  it("supports 64RGBAHalf in histogram and Smart Light scene analyzer", () => {
    expect(swiftPluginSrc).toContain("let isRGBAHalf = (!isPlanar && pixelFmt == kCVPixelFormatType_64RGBAHalf)");
    expect(swiftPluginSrc).toContain("let isHalf = (pixelFmt == kCVPixelFormatType_64RGBAHalf)");
  });
});
