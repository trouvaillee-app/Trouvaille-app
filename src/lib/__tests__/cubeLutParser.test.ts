import { describe, expect, it } from "vitest";
import { decodeLut33FromBase64, encodeLut33ToBase64, parseCubeLutFile } from "@/lib/cubeLutParser";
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
});
