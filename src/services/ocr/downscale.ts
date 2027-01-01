/**
 * OCR input downscale (spec §14): "Downscale OCR input to ≤1600px longest
 * side (POC used 1000px photos successfully)". A 12 MP phone photo through
 * single-thread WASM OCR would blow the ≤10 s/image budget and risk memory
 * pressure on mid-range devices.
 */
export const MAX_OCR_SIDE = 1600

export interface DownscalePlan {
  width: number
  height: number
  /** Scale factor applied (< 1 when downscaling, exactly 1 otherwise). */
  scale: number
}

/** Pure geometry: target dimensions + scale for a source of w×h. */
export function computeDownscale(
  width: number,
  height: number,
  maxSide = MAX_OCR_SIDE,
): DownscalePlan {
  const longest = Math.max(width, height)
  if (longest <= maxSide) return { width, height, scale: 1 }
  const scale = maxSide / longest
  return { width: Math.round(width * scale), height: Math.round(height * scale), scale }
}

/**
 * Return a bitmap suitable for OCR: the original when already small enough,
 * otherwise a scaled copy. The caller maps result boxes back by 1/scale.
 */
export async function downscaleForOcr(
  bitmap: ImageBitmap,
): Promise<{ bitmap: ImageBitmap; scale: number }> {
  const { width, height, scale } = computeDownscale(bitmap.width, bitmap.height)
  if (scale === 1) return { bitmap, scale: 1 }

  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext('2d')
  if (!ctx) return { bitmap, scale: 1 }
  ctx.drawImage(bitmap, 0, 0, width, height)
  const scaled = await createImageBitmap(canvas)
  return { bitmap: scaled, scale }
}