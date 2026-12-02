import { describe, expect, it } from "vitest";
import {
  decodeCustomLut,
  decodeLut33FromBase64,
  encodeFloatLutToBase64,
  encodeLut33ToBase64,
  parseCubeLutFile,
} from "@/lib/cubeLutParser";
import { V3_CUBE_SIZE } from "@/lib/shaders/v3Pipeline";

describe("cubeLutParser", () => {
  it("parses an 8x8x8 .cube LUT, resamples to 33^3, and round-trips via base64", () => {
    const size = 8;
    const lines = ['TITLE "Warm Test"', `LUT_3D_SIZE ${size}`, "DOMAIN_MIN 0 0 0", "DOMAIN_MAX 1 1 1"];
    for (let b = 0; b < size; b++) {
      for (let g = 0; g < size; g++) {
        for (let r = 0; r < size; r++) {
          const rr = Math.min(1, (r / (size - 1)) * 1.05).toFixed(4);
          const gg = ((g / (size - 1)) * 0.95).toFixed(4);
          const bb = ((b / (size - 1)) * 0.85).toFixed(4);
          lines.push(`${rr} ${gg} ${bb}`);
        }
      }
    }
    const parsed = parseCubeLutFile(lines.join("\n"));
    expect(parsed.title).toBe("Warm Test");
    expect(parsed.size).toBe(8);
    expect(parsed.lut33.length).toBe(V3_CUBE_SIZE ** 3 * 4);
    expect(parsed.floatSize).toBe(8);
    expect(parsed.floatLut.length).toBe(8 ** 3 * 4);

    // Corner (32, 32, 32) should map to warm white (~255, 242, 217)
    const cornerAt = ((32 * V3_CUBE_SIZE + 32) * V3_CUBE_SIZE + 32) * 4;
    expect(parsed.lut33[cornerAt]).toBe(255);
    expect(parsed.lut33[cornerAt + 1]).toBeGreaterThan(235);
    expect(parsed.lut33[cornerAt + 2]).toBeLessThan(225);

    const b64 = encodeLut33ToBase64(parsed.lut33);
    const decoded = decodeLut33FromBase64(b64);
    expect(decoded).toBeDefined();
    expect(decoded?.length).toBe(parsed.lut33.length);
    expect(decoded?.[cornerAt]).toBe(parsed.lut33[cornerAt]);
    expect(decoded?.[cornerAt + 2]).toBe(parsed.lut33[cornerAt + 2]);
  });

  it("preserves native 64^3 .cube LUTs without downsampling to 33^3 and round-trips half-float encoding", () => {
    const size = 64;
    const lines = ['TITLE "Native 64 Cube"', `LUT_3D_SIZE ${size}`];
    for (let b = 0; b < size; b++) {
      for (let g = 0; g < size; g++) {
        for (let r = 0; r < size; r++) {
          const rr = (r / (size - 1)).toFixed(5);
          const gg = ((g / (size - 1)) * 0.98).toFixed(5);
          const bb = ((b / (size - 1)) * 0.92).toFixed(5);
          lines.push(`${rr} ${gg} ${bb}`);
        }
      }
    }
    const parsed = parseCubeLutFile(lines.join("\n"));
    expect(parsed.size).toBe(64);
    expect(parsed.floatSize).toBe(64);
    expect(parsed.floatLut.length).toBe(64 ** 3 * 4);

    // Encode a compact 17^3 float cube to FLUT16 and verify half-float round-trip accuracy
    const smallSize = 17;
    const small = new Float32Array(smallSize ** 3 * 4);
    for (let b = 0; b < smallSize; b++) {
      for (let g = 0; g < smallSize; g++) {
        for (let r = 0; r < smallSize; r++) {
          const at = ((b * smallSize + g) * smallSize + r) * 4;
          small[at] = (r / (smallSize - 1)) * 1.15;
          small[at + 1] = (g / (smallSize - 1)) * 0.96;
          small[at + 2] = (b / (smallSize - 1)) * 0.88;
          small[at + 3] = 1;
        }
      }
    }
    const encoded = encodeFloatLutToBase64(small, smallSize);
    expect(encoded.startsWith("FLUT16:17:")).toBe(true);
    const decoded = decodeCustomLut(encoded);
    expect(decoded).toBeDefined();
    expect(decoded?.size).toBe(smallSize);
    const lastIdx = ((16 * smallSize + 16) * smallSize + 16) * 4;
    // HDR value > 1.0 survives half-float encoding without 8-bit clipping
    expect(decoded!.floatLut[lastIdx]).toBeCloseTo(1.15, 2);
    expect(decoded!.floatLut[lastIdx + 1]).toBeCloseTo(0.96, 2);
    expect(decoded!.floatLut[lastIdx + 2]).toBeCloseTo(0.88, 2);
  });
});
