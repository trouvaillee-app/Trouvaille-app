import { DEFAULT_OPTICS_INTENSITY, LEGACY_FILM_OPTIC_GROUPS, type FilmOpticCategory, type FilmOpticId, type FilmOptics } from "./filmOptics";
import { drawAdaptiveOptics, type OpticsSource } from "./adaptiveOpticsRenderer";

export interface OpticsFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface BloomSpec {
  at: [number, number];
  size: [number, number];
  color: string;
  strength: number;
  angle?: number;
  falloff?: "soft" | "tight" | "veil";
}

function createRng(seedInit: number) {
  let seed = seedInit >>> 0;
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

/**
 * Exponential multi-stop radial bloom so light melts organically into emulsion
 * instead of showing harsh circular gradient banding.
 */
function paintBloom(
  ctx: CanvasRenderingContext2D,
  { at: [x, y], size: [rx, ry], color, strength, angle = 0, falloff = "soft" }: BloomSpec,
) {
  const { width, height } = ctx.canvas;
  ctx.save();
  ctx.translate(x * width, y * height);
  ctx.rotate(angle);
  ctx.scale(Math.max(1, rx * width), Math.max(1, ry * height));
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  if (falloff === "tight") {
    gradient.addColorStop(0, `rgba(${color},${strength})`);
    gradient.addColorStop(0.14, `rgba(${color},${strength * 0.78})`);
    gradient.addColorStop(0.32, `rgba(${color},${strength * 0.42})`);
    gradient.addColorStop(0.58, `rgba(${color},${strength * 0.14})`);
    gradient.addColorStop(0.82, `rgba(${color},${strength * 0.035})`);
    gradient.addColorStop(1, `rgba(${color},0)`);
  } else if (falloff === "veil") {
    gradient.addColorStop(0, `rgba(${color},${strength})`);
    gradient.addColorStop(0.28, `rgba(${color},${strength * 0.82})`);
    gradient.addColorStop(0.56, `rgba(${color},${strength * 0.48})`);
    gradient.addColorStop(0.8, `rgba(${color},${strength * 0.16})`);
    gradient.addColorStop(1, `rgba(${color},0)`);
  } else {
    gradient.addColorStop(0, `rgba(${color},${strength})`);
    gradient.addColorStop(0.18, `rgba(${color},${strength * 0.76})`);
    gradient.addColorStop(0.4, `rgba(${color},${strength * 0.44})`);
    gradient.addColorStop(0.66, `rgba(${color},${strength * 0.17})`);
    gradient.addColorStop(0.86, `rgba(${color},${strength * 0.045})`);
    gradient.addColorStop(1, `rgba(${color},0)`);
  }
  ctx.fillStyle = gradient;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

/**
 * Soft chromatic bokeh iris disc (no wireframe strokes — pure diffused optics).
 */
function paintBokehGhost(
  ctx: CanvasRenderingContext2D,
  gx: number,
  gy: number,
  radius: number,
  innerColor: string,
  rimColor: string,
  strength: number,
  aspect = 1,
  angle = 0,
) {
  const { width, height } = ctx.canvas;
  const unit = Math.min(width, height);
  const rx = unit * radius;
  const ry = rx * aspect;
  ctx.save();
  ctx.translate(gx * width, gy * height);
  ctx.rotate(angle);
  ctx.scale(rx, ry);
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  grad.addColorStop(0, `rgba(${innerColor},${strength * 0.32})`);
  grad.addColorStop(0.58, `rgba(${innerColor},${strength * 0.46})`);
  grad.addColorStop(0.82, `rgba(${rimColor},${strength * 0.72})`);
  grad.addColorStop(0.92, `rgba(${rimColor},${strength * 0.28})`);
  grad.addColorStop(1, `rgba(${rimColor},0)`);
  ctx.fillStyle = grad;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

/**
 * Adds subtle organic film-emulsion micro-variation to light leaks so they
 * never look like sterile digital vector gradients.
 */
function paintEmulsionMicroNoise(ctx: CanvasRenderingContext2D, seed: number, alpha = 0.06) {
  const { width, height } = ctx.canvas;
  const rng = createRng(seed);
  ctx.save();
  ctx.globalCompositeOperation = "source-atop";
  const count = Math.min(260, Math.round((width * height) / 1400));
  for (let i = 0; i < count; i++) {
    const x = rng() * width;
    const y = rng() * height;
    const r = 0.6 + rng() * 1.9;
    const bright = rng() > 0.45;
    ctx.fillStyle = bright
      ? `rgba(255,244,220,${alpha * (0.4 + rng() * 0.6)})`
      : `rgba(24,10,6,${alpha * (0.3 + rng() * 0.5)})`;
    ctx.fillRect(x, y, r, r);
  }
  ctx.restore();
}

function paintLeak(ctx: CanvasRenderingContext2D, preset: FilmOpticId) {
  const { width, height } = ctx.canvas;
  const rng = createRng(
    preset === "apricot" ? 107 : preset === "red-edge" ? 211 : preset === "sea-glass" ? 307 : preset === "sunbeam" ? 419 : 521,
  );

  ctx.save();
  ctx.globalCompositeOperation = "screen";

  if (preset === "apricot") {
    // Organic 35mm left-edge amber/vermilion light leak with undulating emulsion ribbon
    paintBloom(ctx, { at: [-0.08, 0.42], size: [0.56, 0.78], color: "194,48,22", strength: 0.48, angle: -0.14, falloff: "veil" });
    paintBloom(ctx, { at: [-0.02, 0.28], size: [0.34, 0.58], color: "242,102,38", strength: 0.62, angle: -0.22 });
    for (let i = 0; i < 6; i++) {
      const t = i / 5;
      const y = 0.08 + t * 0.74 + (rng() - 0.5) * 0.05;
      const x = 0.015 + Math.sin(t * Math.PI) * 0.075 + (rng() - 0.5) * 0.02;
      paintBloom(ctx, {
        at: [x, y],
        size: [0.065 + rng() * 0.05, 0.16 + rng() * 0.09],
        color: i % 2 === 0 ? "255,158,72" : "255,198,118",
        strength: 0.26 + Math.sin(t * Math.PI) * 0.22,
        angle: -0.28 + (rng() - 0.5) * 0.12,
      });
    }
    // Hot film-gate filament near upper-left edge
    paintBloom(ctx, { at: [0.03, 0.22], size: [0.032, 0.26], color: "255,232,174", strength: 0.44, angle: -0.24, falloff: "tight" });
    paintEmulsionMicroNoise(ctx, 109, 0.055);
  } else if (preset === "red-edge") {
    // Authentic 35mm pressure-plate crimson edge burn along right margin
    paintBloom(ctx, { at: [1.08, 0.54], size: [0.54, 0.88], color: "184,18,26", strength: 0.68, angle: 0.08, falloff: "veil" });
    paintBloom(ctx, { at: [0.99, 0.64], size: [0.22, 0.62], color: "234,42,28", strength: 0.66, angle: 0.05 });
    // Organic irregular light-trap notches along the right gate
    for (let i = 0; i < 5; i++) {
      const y = 0.18 + i * 0.16 + (rng() - 0.5) * 0.04;
      paintBloom(ctx, {
        at: [0.965 - (i === 2 ? 0.035 : 0.01), y],
        size: [0.055 + rng() * 0.035, 0.14 + rng() * 0.08],
        color: i === 2 || i === 3 ? "255,126,64" : "242,58,36",
        strength: 0.34 + rng() * 0.18,
        angle: 0.06 + (rng() - 0.5) * 0.08,
      });
    }
    paintBloom(ctx, { at: [0.98, 0.68], size: [0.025, 0.28], color: "255,186,112", strength: 0.42, angle: 0.04, falloff: "tight" });
    paintEmulsionMicroNoise(ctx, 219, 0.06);
  } else if (preset === "sea-glass") {
    // Dreamy coastal cyan/emerald bottom-left atmospheric edge leak
    paintBloom(ctx, { at: [0.06, 1.02], size: [0.76, 0.56], color: "28,136,148", strength: 0.54, angle: -0.18, falloff: "veil" });
    paintBloom(ctx, { at: [0.18, 0.94], size: [0.52, 0.28], color: "78,196,184", strength: 0.42, angle: -0.24 });
    paintBloom(ctx, { at: [0.26, 0.89], size: [0.38, 0.09], color: "168,232,202", strength: 0.3, angle: -0.26 });
    paintBloom(ctx, { at: [0.04, 0.98], size: [0.34, 0.22], color: "212,216,142", strength: 0.24, angle: -0.22 });
    paintEmulsionMicroNoise(ctx, 313, 0.045);
  } else if (preset === "sunbeam") {
    // Window Light — buttery diagonal warm afternoon sunbeams with Gaussian-feathered edges (zero banding)
    paintBloom(ctx, { at: [0.02, 0.02], size: [0.46, 0.42], color: "255,218,154", strength: 0.46, angle: 0.44, falloff: "veil" });
    paintBloom(ctx, { at: [0.01, 0.01], size: [0.22, 0.18], color: "255,244,214", strength: 0.42, falloff: "tight" });
    // Primary & secondary volumetric diagonal window shafts built from smooth elongated exponential blooms
    paintBloom(ctx, { at: [0.28, 0.18], size: [0.68, 0.15], color: "255,204,132", strength: 0.44, angle: 0.52, falloff: "veil" });
    paintBloom(ctx, { at: [0.34, 0.22], size: [0.58, 0.085], color: "255,226,170", strength: 0.3, angle: 0.52, falloff: "soft" });
    paintBloom(ctx, { at: [0.22, 0.36], size: [0.52, 0.082], color: "252,194,120", strength: 0.28, angle: 0.52, falloff: "veil" });
    paintBloom(ctx, { at: [0.16, 0.32], size: [0.36, 0.045], color: "255,228,176", strength: 0.2, angle: 0.52, falloff: "soft" });
    // Subtle sunlit atmospheric dust motes drifting inside the diagonal beam
    for (let i = 0; i < 16; i++) {
      const t = rng();
      const bx = 0.06 + t * 0.62 + (rng() - 0.5) * 0.1;
      const by = 0.04 + t * 0.42 + (rng() - 0.5) * 0.12;
      const r = 0.0035 + rng() * 0.0065;
      paintBloom(ctx, { at: [bx, by], size: [r, r * (width / height)], color: "255,238,198", strength: 0.14 + rng() * 0.14, falloff: "tight" });
    }
  } else if (preset === "crimson-band") {
    // Film Burn — vertical cinematic light-leak slash off-center (35mm back-door bleed)
    const cx = 0.56;
    paintBloom(ctx, { at: [cx, 0.52], size: [0.28, 0.96], color: "198,38,24", strength: 0.52, angle: -0.03, falloff: "veil" });
    paintBloom(ctx, { at: [cx - 0.01, 0.48], size: [0.13, 0.88], color: "246,102,38", strength: 0.58, angle: -0.02 });
    for (let i = 0; i < 7; i++) {
      const y = 0.06 + (i / 6) * 0.88;
      const drift = Math.sin(i * 1.15) * 0.018;
      paintBloom(ctx, {
        at: [cx - 0.015 + drift, y],
        size: [0.034 + rng() * 0.022, 0.18 + rng() * 0.08],
        color: i === 2 || i === 3 ? "255,212,138" : "255,152,72",
        strength: 0.32 + rng() * 0.2,
        angle: -0.02 + (rng() - 0.5) * 0.05,
        falloff: "tight",
      });
    }
    paintEmulsionMicroNoise(ctx, 523, 0.06);
  } else if (preset === "teal-burn") {
    // Emerald Burn — analog teal-emerald center veil flanked by coral-peach vertical edge burns
    paintBloom(ctx, { at: [0.54, 0.5], size: [0.62, 1.05], color: "26,124,132", strength: 0.42, falloff: "veil" });
    paintBloom(ctx, { at: [0.02, 0.5], size: [0.28, 1.08], color: "248,136,104", strength: 0.64, falloff: "veil" });
    paintBloom(ctx, { at: [-0.02, 0.44], size: [0.12, 0.92], color: "255,212,172", strength: 0.56, falloff: "tight" });
    paintBloom(ctx, { at: [1.0, 0.56], size: [0.26, 1.02], color: "224,108,86", strength: 0.48, falloff: "veil" });
    paintEmulsionMicroNoise(ctx, 641, 0.055);
  } else if (preset === "sprocket-burn") {
    // Sprocket Burn — 35mm right-edge sprocket light bleed with warm magenta-vermilion emulsion burn
    paintBloom(ctx, { at: [0.16, 0.48], size: [0.58, 0.96], color: "218,52,78", strength: 0.46, angle: -0.06, falloff: "veil" });
    paintBloom(ctx, { at: [0.08, 0.24], size: [0.42, 0.52], color: "246,118,58", strength: 0.42, falloff: "veil" });
    paintBloom(ctx, { at: [0.96, 0.5], size: [0.22, 0.95], color: "242,74,42", strength: 0.52, falloff: "veil" });
    // Soft glowing 35mm sprocket holes along right margin
    const holeCount = 11;
    const holeW = Math.max(4, width * 0.042);
    const holeH = Math.max(6, height * 0.046);
    const hx = width - holeW * 1.35;
    for (let i = 0; i < holeCount; i++) {
      const hy = height * (0.04 + (i / holeCount) * 0.92);
      ctx.fillStyle = i >= 2 && i <= 5 ? "rgba(255,152,64,0.42)" : "rgba(255,196,148,0.22)";
      ctx.beginPath();
      ctx.roundRect(hx, hy, holeW, holeH, Math.max(2, holeW * 0.24));
      ctx.fill();
    }
    paintEmulsionMicroNoise(ctx, 733, 0.06);
  }

  ctx.restore();
}

function paintFlare(ctx: CanvasRenderingContext2D, preset: FilmOpticId) {
  const { width, height } = ctx.canvas;
  const unit = Math.min(width, height);

  ctx.save();
  ctx.globalCompositeOperation = "screen";

  if (preset === "halo") {
    // Warm backlit golden veiling glare + feathered optical bokeh ghosts (zero wireframe lines)
    const sx = 0.84;
    const sy = 0.2;
    // Atmospheric veiling glare
    paintBloom(ctx, { at: [sx, sy], size: [0.74, 0.62], color: "238,148,72", strength: 0.34, angle: -0.25, falloff: "veil" });
    paintBloom(ctx, { at: [sx, sy], size: [0.36, 0.3], color: "255,188,104", strength: 0.54 });
    paintBloom(ctx, { at: [sx, sy], size: [(unit * 0.12) / width, (unit * 0.12) / height], color: "255,244,212", strength: 0.72, falloff: "tight" });

    // Soft feathered optical axis ghosts
    const ghosts: [number, number, string, string, number][] = [
      [0.38, 0.048, "255,204,132", "242,148,88", 0.26],
      [0.72, 0.028, "255,232,178", "214,178,128", 0.34],
      [1.12, 0.082, "240,174,102", "182,196,214", 0.22],
      [1.46, 0.042, "236,154,116", "252,194,124", 0.18],
    ];
    for (const [dist, radius, inner, rim, strength] of ghosts) {
      const gx = sx + (0.5 - sx) * dist * 1.38;
      const gy = sy + (0.5 - sy) * dist * 1.38;
      paintBokehGhost(ctx, gx, gy, radius, inner, rim, strength);
    }
  } else if (preset === "prism") {
    // Real spectral glass prism caustics along upper-left edge
    const bands: [number, number, number, number, string, number, number][] = [
      [0.14, 0.18, 0.42, 0.18, "118,96,242", 0.34, 0.38],
      [0.18, 0.22, 0.46, 0.16, "86,166,252", 0.42, 0.36],
      [0.23, 0.26, 0.44, 0.14, "94,224,208", 0.36, 0.34],
      [0.27, 0.3, 0.4, 0.13, "252,208,112", 0.34, 0.32],
      [0.31, 0.34, 0.38, 0.14, "246,118,148", 0.3, 0.3],
    ];
    for (const [x, y, rx, ry, color, strength, angle] of bands) {
      paintBloom(ctx, { at: [x, y], size: [rx, ry], color, strength, angle, falloff: "veil" });
    }
    // Delicate glass edge refraction highlight
    paintBloom(ctx, { at: [0.1, 0.14], size: [0.18, 0.12], color: "228,248,255", strength: 0.5, angle: 0.42, falloff: "tight" });
    paintBokehGhost(ctx, 0.62, 0.58, 0.075, "132,198,250", "238,142,188", 0.22, 0.85, 0.35);
    paintBokehGhost(ctx, 0.78, 0.72, 0.042, "120,224,208", "252,204,126", 0.2, 0.9, 0.35);
  } else if (preset === "starfall") {
    // Vintage Tiffen cross-screen 6-point diffraction flare with chromatic dispersion
    const sx = 0.77;
    const sy = 0.28;
    paintBloom(ctx, { at: [sx, sy], size: [0.34, 0.28], color: "252,164,124", strength: 0.38, falloff: "veil" });
    paintBloom(ctx, { at: [sx, sy], size: [(unit * 0.09) / width, (unit * 0.09) / height], color: "255,248,228", strength: 0.78, falloff: "tight" });

    // 3 intersecting diffraction axes (6 rays) with subtle warm/cool RGB fringe
    const angles = [-0.22, -0.22 + Math.PI / 3, -0.22 + (2 * Math.PI) / 3];
    for (let i = 0; i < angles.length; i++) {
      const len = i === 0 ? 0.38 : 0.26;
      const thick = (unit * (i === 0 ? 0.0055 : 0.0042)) / height;
      // Subtle cyan-rose dispersion offset along the ray
      paintBloom(ctx, { at: [sx, sy], size: [len * 0.92, thick * 1.9], color: "184,216,255", strength: 0.26, angle: angles[i] + 0.015, falloff: "tight" });
      paintBloom(ctx, { at: [sx, sy], size: [len * 0.92, thick * 1.9], color: "255,176,192", strength: 0.24, angle: angles[i] - 0.015, falloff: "tight" });
      paintBloom(ctx, { at: [sx, sy], size: [len, thick], color: "255,248,230", strength: 0.68, angle: angles[i], falloff: "tight" });
    }
    // Delicate secondary specular glint
    paintBloom(ctx, { at: [0.64, 0.42], size: [0.1, (unit * 0.003) / height], color: "255,238,212", strength: 0.36, angle: -0.22, falloff: "tight" });
    paintBloom(ctx, { at: [0.64, 0.42], size: [(unit * 0.03) / width, (unit * 0.03) / height], color: "255,232,204", strength: 0.4, falloff: "tight" });
    paintBokehGhost(ctx, 0.44, 0.56, 0.056, "248,190,152", "218,144,174", 0.22);
  } else if (preset === "anamorphic") {
    // Classic A24 / Panavision horizontal blue-amber anamorphic streak
    const sx = 0.72;
    const sy = 0.34;
    // Wide feathered atmospheric horizontal streak
    paintBloom(ctx, { at: [0.5, sy], size: [0.95, 0.052], color: "78,136,246", strength: 0.36, angle: 0.015, falloff: "veil" });
    paintBloom(ctx, { at: [sx - 0.08, sy], size: [0.76, 0.022], color: "132,196,255", strength: 0.54, angle: 0.015, falloff: "tight" });
    paintBloom(ctx, { at: [sx - 0.04, sy], size: [0.56, 0.0075], color: "230,248,255", strength: 0.76, angle: 0.015, falloff: "tight" });
    // Subtle magenta outer anamorphic fringe
    paintBloom(ctx, { at: [sx - 0.14, sy + 0.005], size: [0.54, 0.018], color: "210,108,196", strength: 0.22, angle: 0.015 });
    // Warm tungsten highlight core
    paintBloom(ctx, { at: [sx, sy], size: [(unit * 0.11) / width, (unit * 0.09) / height], color: "255,232,188", strength: 0.64, falloff: "tight" });
    // Soft elliptical anamorphic bokeh ghosts
    paintBokehGhost(ctx, 0.36, 0.42, 0.072, "108,176,252", "184,132,238", 0.24, 1.42, 0.02);
    paintBokehGhost(ctx, 0.22, 0.47, 0.042, "142,208,255", "242,174,136", 0.2, 1.38, 0.02);
  } else if (preset === "chroma-shift") {
    // Vintage rangefinder lateral chromatic dispersion along opposite edges (Dazz Cam optical glass feel)
    paintBloom(ctx, { at: [-0.04, 0.48], size: [0.22, 0.92], color: "56,196,232", strength: 0.38, falloff: "veil" });
    paintBloom(ctx, { at: [0.02, 0.35], size: [0.1, 0.64], color: "120,236,244", strength: 0.28, angle: -0.06 });
    paintBloom(ctx, { at: [1.04, 0.52], size: [0.22, 0.92], color: "242,88,128", strength: 0.38, falloff: "veil" });
    paintBloom(ctx, { at: [0.98, 0.62], size: [0.11, 0.64], color: "255,168,88", strength: 0.32, angle: 0.06 });
    paintBokehGhost(ctx, 0.16, 0.22, 0.064, "94,212,248", "248,112,158", 0.2);
    paintBokehGhost(ctx, 0.84, 0.78, 0.052, "255,174,104", "94,212,248", 0.18);
  } else if (preset === "night-streak") {
    // Night Trail — moody nocturnal amber-crimson motion light trails & warm upper-right edge bleed
    paintBloom(ctx, { at: [0.96, 0.22], size: [0.34, 0.62], color: "248,118,38", strength: 0.58, angle: -0.12, falloff: "veil" });
    paintBloom(ctx, { at: [0.92, 0.14], size: [0.24, 0.28], color: "255,194,96", strength: 0.46 });
    paintBloom(ctx, { at: [0.46, 0.52], size: [0.84, 0.018], color: "255,176,84", strength: 0.48, angle: 0.28, falloff: "tight" });
    paintBloom(ctx, { at: [0.54, 0.62], size: [0.76, 0.024], color: "242,74,52", strength: 0.44, angle: 0.26, falloff: "soft" });
    paintBloom(ctx, { at: [0.42, 0.68], size: [0.68, 0.014], color: "255,126,72", strength: 0.36, angle: 0.3, falloff: "tight" });
    paintBokehGhost(ctx, 0.38, 0.58, 0.068, "244,96,62", "255,176,92", 0.24);
  }

  ctx.restore();
}

function paintPatina(ctx: CanvasRenderingContext2D, preset: FilmOpticId) {
  const { width, height } = ctx.canvas;
  const unit = Math.min(width, height);

  if (preset === "soft-bloom") {
    // Pro Mist 1/4 — velvety cinematic diffusion & warm highlight lift
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    paintBloom(ctx, { at: [0.5, 0.28], size: [0.95, 0.75], color: "255,244,226", strength: 0.2, falloff: "veil" });
    paintBloom(ctx, { at: [0.24, 0.18], size: [0.62, 0.52], color: "255,222,182", strength: 0.18, falloff: "veil" });
    paintBloom(ctx, { at: [0.78, 0.72], size: [0.68, 0.54], color: "204,220,242", strength: 0.12, falloff: "veil" });
    ctx.restore();
    return;
  }

  if (preset === "vignette-burn") {
    // Darkroom Burn — authentic optical enlarger edge burning + subtle warm center spotlight
    const burn = ctx.createRadialGradient(
      width * 0.5, height * 0.48, unit * 0.22,
      width * 0.5, height * 0.48, Math.max(width, height) * 0.74,
    );
    burn.addColorStop(0, "rgba(12,10,8,0)");
    burn.addColorStop(0.55, "rgba(16,13,10,0.16)");
    burn.addColorStop(0.84, "rgba(12,9,7,0.48)");
    burn.addColorStop(1, "rgba(8,6,5,0.72)");
    ctx.fillStyle = burn;
    ctx.fillRect(0, 0, width, height);
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    paintBloom(ctx, { at: [0.5, 0.46], size: [0.58, 0.52], color: "255,232,196", strength: 0.13, falloff: "veil" });
    ctx.restore();
    return;
  }

  const worn = preset === "worn-print";
  const scratches = preset === "silver-trace";
  const rng = createRng(worn ? 719 : scratches ? 613 : 509);

  if (worn) {
    // Subtle archival darkroom paper edge darkening & warm corner aging
    const shade = ctx.createRadialGradient(
      width * 0.5, height * 0.49, unit * 0.28,
      width * 0.5, height * 0.49, Math.max(width, height) * 0.72,
    );
    shade.addColorStop(0, "rgba(24,18,12,0)");
    shade.addColorStop(0.68, "rgba(42,32,22,0.12)");
    shade.addColorStop(1, "rgba(26,18,10,0.44)");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    ctx.globalCompositeOperation = "screen";
    paintBloom(ctx, { at: [0.06, 0.04], size: [0.52, 0.44], color: "214,174,126", strength: 0.18, angle: -0.18, falloff: "veil" });
    paintBloom(ctx, { at: [0.95, 0.96], size: [0.56, 0.32], color: "178,158,126", strength: 0.16, falloff: "veil" });
    // Faint archival paper crease catch near lower-left corner
    const crease = ctx.createLinearGradient(0, height * 0.86, width * 0.22, height);
    crease.addColorStop(0, "rgba(255,244,224,0)");
    crease.addColorStop(0.5, "rgba(255,244,224,0.16)");
    crease.addColorStop(1, "rgba(255,244,224,0)");
    ctx.strokeStyle = crease;
    ctx.lineWidth = Math.max(0.8, unit * 0.0022);
    ctx.beginPath();
    ctx.moveTo(0, height * 0.88);
    ctx.lineTo(width * 0.18, height);
    ctx.stroke();
    ctx.restore();
  }

  // Ultra-fine realistic darkroom scanner micro-dust (weighted gently away from center subject)
  const speckCount = scratches ? 42 : worn ? 120 : 145;
  for (let i = 0; i < speckCount; i++) {
    let x = rng() * width;
    let y = rng() * height;
    // Push ~40% of larger specks toward margins so central faces stay clean
    if (i < 24 && Math.abs(x / width - 0.5) < 0.22 && Math.abs(y / height - 0.5) < 0.22) {
      x = rng() > 0.5 ? rng() * width * 0.24 : width * (0.76 + rng() * 0.24);
    }
    const isHeroSpeck = i < 12;
    const r = unit * (isHeroSpeck ? 0.0012 + rng() * 0.0018 : 0.00045 + rng() * 0.0011);
    const opacity = isHeroSpeck ? 0.24 + rng() * 0.34 : 0.08 + rng() * 0.22;
    const dark = i % 5 === 0;
    ctx.fillStyle = dark ? `rgba(22,16,12,${opacity * 0.72})` : `rgba(255,246,230,${opacity})`;
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * (0.55 + rng() * 0.7), rng() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }

  // Authentic intermittent 35mm film-transport vertical hairline tracks
  if (scratches || worn) {
    const tracks = scratches
      ? [[0.14, 0.04, 0.42, 0.44], [0.27, 0.48, 0.36, 0.28], [0.78, 0.12, 0.52, 0.48], [0.89, 0.32, 0.44, 0.32]]
      : [[0.16, 0.08, 0.34, 0.24], [0.85, 0.42, 0.38, 0.22]];
    for (const [tx, ty, len, alpha] of tracks) {
      const segments = 3;
      for (let s = 0; s < segments; s++) {
        const segStart = ty + (len / segments) * s + rng() * 0.03;
        const segLen = (len / segments) * (0.45 + rng() * 0.4);
        const gx = tx * width + (rng() - 0.5) * unit * 0.004;
        const trace = ctx.createLinearGradient(0, height * segStart, 0, height * (segStart + segLen));
        trace.addColorStop(0, "rgba(255,246,232,0)");
        trace.addColorStop(0.32, `rgba(255,246,232,${alpha})`);
        trace.addColorStop(0.7, `rgba(255,246,232,${alpha * 0.65})`);
        trace.addColorStop(1, "rgba(255,246,232,0)");
        ctx.strokeStyle = trace;
        ctx.lineWidth = Math.max(0.45, unit * 0.0011);
        ctx.beginPath();
        ctx.moveTo(gx, height * segStart);
        ctx.quadraticCurveTo(
          gx + (rng() - 0.5) * unit * 0.004,
          height * (segStart + segLen * 0.5),
          gx + (rng() - 0.5) * unit * 0.002,
          height * (segStart + segLen),
        );
        ctx.stroke();
      }
    }
  }

  // Organic random-walk micro-fibers (delicate, irregular, near margins — never identical arcs)
  if (!scratches) {
    const fiberCount = worn ? 9 : 6;
    for (let i = 0; i < fiberCount; i++) {
      let fx = (i % 2 === 0 ? rng() * 0.22 : 1 - rng() * 0.22) * width;
      let fy = (0.06 + rng() * 0.88) * height;
      let dir = rng() * Math.PI * 2;
      const steps = 4 + Math.floor(rng() * 3);
      const stepLen = unit * (0.003 + rng() * 0.004);
      ctx.strokeStyle = i % 3 === 0 ? `rgba(34,26,20,${0.18 + rng() * 0.16})` : `rgba(255,246,228,${0.22 + rng() * 0.26})`;
      ctx.lineWidth = Math.max(0.4, unit * (0.0007 + rng() * 0.0005));
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      for (let s = 0; s < steps; s++) {
        dir += (rng() - 0.5) * 1.15;
        const nx = fx + Math.cos(dir) * stepLen;
        const ny = fy + Math.sin(dir) * stepLen;
        const cx = (fx + nx) / 2 + (rng() - 0.5) * stepLen * 0.45;
        const cy = (fy + ny) / 2 + (rng() - 0.5) * stepLen * 0.45;
        ctx.quadraticCurveTo(cx, cy, nx, ny);
        fx = nx;
        fy = ny;
      }
      ctx.stroke();
    }
  }
}

const opticalLayers = new Map<string, HTMLCanvasElement>();
const maxCachedLayers = 16;

function getOpticLayer(document: Document, category: FilmOpticCategory, preset: FilmOpticId, frame: OpticsFrame) {
  const scale = Math.min(1, 720 / Math.max(frame.width, frame.height));
  const w = Math.max(1, Math.round(frame.width * scale));
  const h = Math.max(1, Math.round(frame.height * scale));
  const key = `${category}:${preset}:${w}x${h}`;
  const existing = opticalLayers.get(key);
  if (existing) {
    opticalLayers.delete(key);
    opticalLayers.set(key, existing);
    return existing;
  }

  const layer = document.createElement("canvas");
  layer.width = w;
  layer.height = h;
  const ctx = layer.getContext("2d");
  if (!ctx) return undefined;
  if (category === "leak") {
    paintLeak(ctx, preset);
  } else if (category === "flare") {
    paintFlare(ctx, preset);
  } else {
    paintPatina(ctx, preset);
  }
  opticalLayers.set(key, layer);
  if (opticalLayers.size > maxCachedLayers) opticalLayers.delete(opticalLayers.keys().next().value!);
  return layer;
}

export function hasRenderableOptics(optics?: FilmOptics): boolean {
  return Boolean(optics?.leak || optics?.flare || optics?.lens || optics?.patina);
}

export function drawFilmOptics(
  ctx: CanvasRenderingContext2D,
  frame: OpticsFrame,
  optics: FilmOptics,
  intensity = DEFAULT_OPTICS_INTENSITY,
  source?: OpticsSource,
  seed = 1,
) {
  if (frame.width <= 0 || frame.height <= 0) return;
  const alpha = Math.max(0, Math.min(1, intensity / 100));
  if (alpha <= 0.001) return;

  ctx.save();
  ctx.globalAlpha = alpha;
  for (const { id, options } of LEGACY_FILM_OPTIC_GROUPS) {
    // Active & legacy lens presets render through drawAdaptiveOptics (never paintPatina)
    if (id === "lens") continue;
    const preset = options.find((option) => option.id === optics[id]);
    if (!preset) continue;
    const layer = getOpticLayer(ctx.canvas.ownerDocument, id, preset.id, frame);
    if (!layer) continue;
    ctx.globalCompositeOperation = id === "patina" && preset.id !== "soft-bloom" ? "source-over" : "screen";
    ctx.drawImage(layer, frame.x, frame.y, frame.width, frame.height);
  }
  ctx.restore();
  drawAdaptiveOptics(ctx, frame, optics, source, alpha, seed);
}
