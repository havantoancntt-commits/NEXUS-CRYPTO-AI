import * as d3 from 'd3';

export interface SvgPointerClientCoords {
  clientX: number;
  clientY: number;
}

/**
 * Safely extracts finite clientX/clientY coordinates from MouseEvent, PointerEvent,
 * TouchEvent (`touches[0]` or `changedTouches[0]`), or synthetic pointer payloads.
 * Returns null if coordinates are missing or non-finite (preventing SVGPoint TypeError).
 */
export function extractPointerClientCoords(event: unknown): SvgPointerClientCoords | null {
  if (!event || typeof event !== 'object') return null;
  const ev = event as {
    clientX?: unknown;
    clientY?: unknown;
    touches?: ArrayLike<{ clientX?: unknown; clientY?: unknown }>;
    changedTouches?: ArrayLike<{ clientX?: unknown; clientY?: unknown }>;
  };

  if (
    typeof ev.clientX === 'number' &&
    Number.isFinite(ev.clientX) &&
    typeof ev.clientY === 'number' &&
    Number.isFinite(ev.clientY)
  ) {
    return { clientX: ev.clientX, clientY: ev.clientY };
  }

  const touch = ev.touches?.[0] ?? ev.changedTouches?.[0];
  if (
    touch &&
    typeof touch.clientX === 'number' &&
    Number.isFinite(touch.clientX) &&
    typeof touch.clientY === 'number' &&
    Number.isFinite(touch.clientY)
  ) {
    return { clientX: touch.clientX, clientY: touch.clientY };
  }

  return null;
}

/**
 * Computes local [x, y] coordinates within an SVG container element without ever
 * passing NaN/undefined values to SVGPoint or failing on TouchEvent objects.
 */
export function getSafeSvgPointerPos(
  event: unknown,
  targetEl: SVGGraphicsElement | null | undefined,
  logicalWidth?: number
): [number, number] | null {
  const coords = extractPointerClientCoords(event);
  if (!coords || !targetEl) return null;

  try {
    const pt = d3.pointer(coords, targetEl);
    if (
      Array.isArray(pt) &&
      typeof pt[0] === 'number' &&
      Number.isFinite(pt[0]) &&
      typeof pt[1] === 'number' &&
      Number.isFinite(pt[1])
    ) {
      return [pt[0], pt[1]];
    }
  } catch {
    // Fallback below if CTM is unavailable or singular
  }

  if (typeof targetEl.getBoundingClientRect === 'function') {
    const rect = targetEl.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const scaleX =
        typeof logicalWidth === 'number' && Number.isFinite(logicalWidth) && logicalWidth > 0
          ? logicalWidth / rect.width
          : 1;
      const localX = (coords.clientX - rect.left) * scaleX;
      const localY = coords.clientY - rect.top;
      if (Number.isFinite(localX) && Number.isFinite(localY)) {
        return [localX, localY];
      }
    }
  }

  return null;
}
