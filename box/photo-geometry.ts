type Size = { width: number; height: number };
type Point = { x: number; y: number };
type Transform = Point & { scale: number };
type Bounds = Size & { imageWidth: number; imageHeight: number };

// Match contentFit="contain" after the pending quarter turns. Letterboxing
// belongs to the viewport, so it must never count as pannable image area.
export function photoBounds(width: number, height: number, turns: number, source?: Size): Bounds {
  if (!source || !(source.width > 0 && source.height > 0)) {
    return { width, height, imageWidth: width, imageHeight: height };
  }
  const w = turns % 2 ? source.height : source.width;
  const h = turns % 2 ? source.width : source.height;
  const fit = Math.min(width / w, height / h);
  return { width, height, imageWidth: w * fit, imageHeight: h * fit };
}

export function boundPhoto(bounds: Bounds, { scale, x, y }: Transform): Transform {
  'worklet';
  if (scale <= 1) return { scale: 1, x: 0, y: 0 };
  const dx = Math.max(0, (bounds.imageWidth * scale - bounds.width) / 2);
  const dy = Math.max(0, (bounds.imageHeight * scale - bounds.height) / 2);
  return { scale, x: Math.max(-dx, Math.min(x, dx)) || 0, y: Math.max(-dy, Math.min(y, dy)) || 0 };
}

// Keep the pixel under the old midpoint under the new midpoint, even when
// the fingers move together or the scale reaches a limit.
export function zoomPhoto(bounds: Bounds, current: Transform, factor: number, from: Point, to = from): Transform {
  'worklet';
  const scale = Math.max(1, Math.min(8, current.scale * factor));
  const ratio = scale / current.scale;
  return boundPhoto(bounds, {
    scale,
    x: to.x - bounds.width / 2 + (current.x - from.x + bounds.width / 2) * ratio,
    y: to.y - bounds.height / 2 + (current.y - from.y + bounds.height / 2) * ratio,
  });
}
