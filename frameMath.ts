/**
 * Pure helpers for RobotScrollAnimation.
 * No DOM or React access in here so they can be unit-tested in Node.
 */

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/**
 * Scroll progress (0..1) of a tall section that contains a sticky stage.
 * `top` is the section's getBoundingClientRect().top.
 * 0 = section top has reached the viewport top, 1 = sticky stage is about to release.
 */
export function progressFromRect(top: number, sectionHeight: number, stageHeight: number): number {
  const scrollable = sectionHeight - stageHeight;
  if (scrollable <= 0) return top <= 0 ? 1 : 0;
  return clamp(-top / scrollable, 0, 1);
}

/** Maps progress 0..1 to a 0-based frame index 0..frameCount-1. */
export function frameIndexFromProgress(progress: number, frameCount: number): number {
  if (frameCount <= 1) return 0;
  return clamp(Math.round(clamp(progress, 0, 1) * (frameCount - 1)), 0, frameCount - 1);
}

/** 0-based index -> URL such as /robot-frames/frame_0001.webp */
export function frameUrl(basePath: string, index: number, digits = 4, ext = "webp"): string {
  const base = basePath.replace(/\/+$/, "");
  return `${base}/frame_${String(index + 1).padStart(digits, "0")}.${ext}`;
}

/**
 * Closest loaded frame to `target` (ties prefer the earlier frame so the
 * animation never jumps ahead of the scroll position). Returns -1 if none.
 */
export function nearestLoadedIndex(
  target: number,
  isLoaded: (i: number) => boolean,
  frameCount: number,
): number {
  if (target >= 0 && target < frameCount && isLoaded(target)) return target;
  for (let d = 1; d < frameCount; d++) {
    const before = target - d;
    if (before >= 0 && isLoaded(before)) return before;
    const after = target + d;
    if (after < frameCount && isLoaded(after)) return after;
  }
  return -1;
}

export interface LoadPlan {
  /** Frames needed for a complete (possibly coarser) animation, in load order. */
  required: number[];
  /** Optional in-between frames (only used when step > 1), loaded last. */
  optional: number[];
}

/**
 * Build the load order. With step=1 every frame is "required".
 * With step=2 (mobile) only every 2nd frame (+ the last) is required and the
 * odd frames are optional extras loaded afterwards if the connection allows.
 */
export function buildLoadPlan(frameCount: number, step: number): LoadPlan {
  const s = Math.max(1, Math.floor(step));
  const required: number[] = [];
  const optional: number[] = [];
  for (let i = 0; i < frameCount; i++) {
    if (i % s === 0 || i === frameCount - 1) required.push(i);
    else optional.push(i);
  }
  return { required, optional };
}

export interface DrawRect {
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

export interface FitOptions {
  /** CSS px reserved at the top (fixed navbar). */
  safeTop?: number;
  /** CSS px reserved at the bottom. */
  safeBottom?: number;
  /** Fraction of the frame width that must stay visible on narrow screens. */
  minVisibleWidth?: number;
  /** On wide screens, how far past "contain" we may zoom (never past cover). */
  maxWideZoom?: number;
}

/**
 * Aspect-ratio-preserving fit. Never stretches.
 * - Wide screens: pure "contain" by default (maxWideZoom = 1), so nothing is ever
 *   cropped top or bottom. Raise maxWideZoom only if you accept some cropping.
 * - Narrow/portrait screens: zoom in so at least `minVisibleWidth` of the frame
 *   width is visible (the robot is centred), never past cover.
 */
export function computeDrawRect(
  cw: number,
  ch: number,
  iw: number,
  ih: number,
  opts: FitOptions = {},
): DrawRect {
  const { safeTop = 0, safeBottom = 0, minVisibleWidth = 0.55, maxWideZoom = 1 } = opts;
  const areaH = Math.max(1, ch - safeTop - safeBottom);
  const contain = Math.min(cw / iw, areaH / ih);
  const cover = Math.max(cw / iw, areaH / ih);
  const portraitish = cw / areaH < iw / ih;

  let scale: number;
  if (portraitish) {
    const needWidth = cw / (iw * minVisibleWidth);
    scale = Math.max(contain, Math.min(needWidth, cover));
  } else {
    scale = Math.min(cover, contain * maxWideZoom);
  }

  const dw = iw * scale;
  const dh = ih * scale;
  return { dx: (cw - dw) / 2, dy: safeTop + (areaH - dh) / 2, dw, dh };
}

/** Exponential smoothing step for the displayed (fractional) frame position. */
export function smoothStep(current: number, target: number, factor: number): number {
  const f = clamp(factor, 0.01, 1);
  const next = current + (target - current) * f;
  return Math.abs(target - next) < 0.01 ? target : next;
}
