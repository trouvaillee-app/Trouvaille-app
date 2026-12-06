import type { DualCameraLayout, DualPipPosition } from "@/types";

export const DUAL_VIEWFINDER_ASPECT = 9 / 16;
export const DUAL_PIP_MARGIN_X = 0.04;
export const DUAL_PIP_MARGIN_Y = 0.028;
export const DUAL_PIP_DEFAULT_MARGIN_Y = DUAL_PIP_MARGIN_Y;

export function getDualPipNormalizedBox(layout: DualCameraLayout): {
  w: number;
  h: number;
  cornerRadiusRatio: number;
} {
  if (layout === "square") {
    const w = 0.34;
    return { w, h: w * DUAL_VIEWFINDER_ASPECT, cornerRadiusRatio: 0.21 };
  }
  if (layout === "pip") {
    const w = 0.29;
    return { w, h: w * (4 / 3) * DUAL_VIEWFINDER_ASPECT, cornerRadiusRatio: 0.16 };
  }
  if (layout === "circle") {
    const w = 0.34;
    return { w, h: w * DUAL_VIEWFINDER_ASPECT, cornerRadiusRatio: 0.5 };
  }
  return { w: 1, h: 0.5, cornerRadiusRatio: 0 };
}

export function getDefaultDualPipPosition(layout: DualCameraLayout): DualPipPosition {
  const box = getDualPipNormalizedBox(layout);
  return {
    x: 1 - DUAL_PIP_MARGIN_X - box.w / 2,
    y: DUAL_PIP_DEFAULT_MARGIN_Y + box.h / 2,
  };
}

export function clampDualPipPosition(
  layout: DualCameraLayout,
  pos: DualPipPosition,
): DualPipPosition {
  if (layout === "split") {
    return { x: 0.5, y: 0.5 };
  }
  const box = getDualPipNormalizedBox(layout);
  const halfW = box.w / 2;
  const halfH = box.h / 2;
  const minX = DUAL_PIP_MARGIN_X + halfW;
  const maxX = Math.max(minX, 1 - DUAL_PIP_MARGIN_X - halfW);
  const minY = DUAL_PIP_MARGIN_Y + halfH;
  const maxY = Math.max(minY, 1 - DUAL_PIP_MARGIN_Y - halfH);
  return {
    x: Math.min(maxX, Math.max(minX, Number.isFinite(pos.x) ? pos.x : maxX)),
    y: Math.min(maxY, Math.max(minY, Number.isFinite(pos.y) ? pos.y : minY)),
  };
}
