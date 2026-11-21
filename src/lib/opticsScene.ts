export interface OpticLight {
  x: number;
  y: number;
  strength: number;
}

export function smoothstep(low: number, high: number, value: number) {
  const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
}

export function analyzeOpticLight(pixels: Uint8ClampedArray, width: number, height: number) {
  const length = width * height;
  const luma = new Float32Array(length);
  const mask = new Float32Array(length);
  const histogram = new Uint32Array(256);
  const stride = width + 1;
  const sums = new Float32Array(stride * (height + 1));
  let total = 0;

  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const p = index * 4;
      const value = (pixels[p] * 0.2126 + pixels[p + 1] * 0.7152 + pixels[p + 2] * 0.0722) / 255;
      luma[index] = value;
      histogram[Math.round(value * 255)]++;
      row += value;
      sums[(y + 1) * stride + x + 1] = sums[y * stride + x + 1] + row;
    }
    total += row;
  }

  let cutoff = 0;
  let count = 0;
  while (cutoff < 255 && count < length * 0.91) count += histogram[cutoff++];
  const threshold = Math.min(0.94, Math.max(0.57, cutoff / 255 - 0.045, total / length + 0.12));
  const radius = Math.max(3, Math.round(Math.min(width, height) * 0.105));

  for (let y = 0; y < height; y++) {
    const top = Math.max(0, y - radius);
    const bottom = Math.min(height, y + radius + 1);
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      if (luma[index] <= threshold) continue;
      const left = Math.max(0, x - radius);
      const right = Math.min(width, x + radius + 1);
      const area = (right - left) * (bottom - top);
      const local = (sums[bottom * stride + right] - sums[top * stride + right]
        - sums[bottom * stride + left] + sums[top * stride + left]) / area;
      mask[index] = smoothstep(threshold, Math.min(1, threshold + 0.2), luma[index])
        * smoothstep(0.022, 0.18, luma[index] - local);
    }
  }

  const lights: OpticLight[] = [];
  const visited = new Uint8Array(length);
  const queue = new Int32Array(length);
  for (let i = 0; i < length; i++) {
    if (visited[i] || mask[i] < 0.17) continue;
    let size = 1;
    let weight = 0;
    let brightest = 0;
    let cx = 0;
    let cy = 0;
    queue[0] = i;
    visited[i] = 1;
    for (let n = 0; n < size; n++) {
      const index = queue[n];
      const x = index % width;
      const y = Math.floor(index / width);
      const point = mask[index];
      weight += point;
      cx += (x + 0.5) * point;
      cy += (y + 0.5) * point;
      brightest = Math.max(brightest, point);
      for (const neighbor of [x ? index - 1 : -1, x < width - 1 ? index + 1 : -1, index - width, index + width]) {
        if (neighbor < 0 || neighbor >= length || visited[neighbor] || mask[neighbor] < 0.17) continue;
        visited[neighbor] = 1;
        queue[size++] = neighbor;
      }
    }
    if (size > length * 0.11) continue;
    const strength = brightest * Math.min(1, Math.sqrt(weight) * 0.73);
    if (strength >= 0.15) lights.push({ x: cx / weight / width, y: cy / weight / height, strength });
  }
  lights.sort((a, b) => b.strength - a.strength);
  return { mask, lights: lights.slice(0, 4), average: total / Math.max(1, length) };
}

export function blurLightMask(mask: Float32Array, width: number, height: number, radiusX: number, radiusY: number) {
  const rows = new Float32Array(mask.length);
  const result = new Float32Array(mask.length);
  const weightsX = radiusX * 2 + 1;
  const weightsY = radiusY * 2 + 1;

  for (let y = 0; y < height; y++) {
    const offset = y * width;
    let sum = 0;
    for (let x = 0; x < Math.min(radiusX, width); x++) sum += mask[offset + x];
    for (let x = 0; x < width; x++) {
      if (x + radiusX < width) sum += mask[offset + x + radiusX];
      if (x - radiusX > 0) sum -= mask[offset + x - radiusX - 1];
      rows[offset + x] = sum / weightsX;
    }
  }

  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let y = 0; y < Math.min(radiusY, height); y++) sum += rows[y * width + x];
    for (let y = 0; y < height; y++) {
      if (y + radiusY < height) sum += rows[(y + radiusY) * width + x];
      if (y - radiusY > 0) sum -= rows[(y - radiusY - 1) * width + x];
      result[y * width + x] = Math.max(0, sum / weightsY);
    }
  }
  return result;
}
