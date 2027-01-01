import type { Quad } from '../models/types'
import type { CropResult } from '../models/types'
import { quadArea } from '../lib/geometry'
import { sourceWidth, sourceHeight } from '../lib/sourceSize'
import { WARP_MAX_DIM } from '../models/constants'

function dist(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

/**
 * Cap a raw output size so its long edge is at most `maxDim`.
 * Returns the capped dimensions and the uniform scale applied (1 when no cap).
 */
export function computeWarpSize(
  width: number,
  height: number,
  maxDim = WARP_MAX_DIM,
): { width: number; height: number; scale: number } {
  const scale = Math.min(1, maxDim / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scale,
  }
}

/**
 * Derive the corrected-card output size from a detected quad's edge lengths,
 * capped at `maxDim`. Mirrors docura's computeWarpSize(quad) but split so the
 * cap logic is independently testable.
 */
export function quadOutputSize(
  quad: Quad,
  maxDim = WARP_MAX_DIM,
): { width: number; height: number; scale: number } {
  const [tl, tr, br, bl] = quad
  const widthTop = dist(tl, tr)
  const widthBottom = dist(bl, br)
  const heightLeft = dist(tl, bl)
  const heightRight = dist(tr, br)
  const rawWidth = Math.max(1, Math.round(Math.max(widthTop, widthBottom)))
  const rawHeight = Math.max(1, Math.round(Math.max(heightLeft, heightRight)))
  return computeWarpSize(rawWidth, rawHeight, maxDim)
}

// Solve an 8x8 linear system Ah=b via Gaussian elimination with partial pivoting.
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length
  const M = A.map((row, i) => [...row, b[i]])
  for (let col = 0; col < n; col++) {
    let pivot = col
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r
    }
    if (Math.abs(M[pivot][col]) < 1e-12) return null
    ;[M[col], M[pivot]] = [M[pivot], M[col]]
    const div = M[col][col]
    for (let k = col; k <= n; k++) M[col][k] /= div
    for (let r = 0; r < n; r++) {
      if (r === col) continue
      const factor = M[r][col]
      if (factor === 0) continue
      for (let k = col; k <= n; k++) M[r][k] -= factor * M[col][k]
    }
  }
  return M.map((row) => row[n])
}

/**
 * Homography H (3x3, row-major, h8=1) mapping points of `src` to points of `dst`.
 * Throws when the correspondence is degenerate (singular system).
 */
export function findHomography(src: Quad, dst: Quad): number[] {
  const A: number[][] = []
  const b: number[] = []
  for (let i = 0; i < 4; i++) {
    const x = src[i].x
    const y = src[i].y
    const u = dst[i].x
    const v = dst[i].y
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y])
    b.push(u)
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y])
    b.push(v)
  }
  const h = solve(A, b)
  if (!h) throw new Error('Degenerate perspective transform: singular correspondence')
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1]
}

/** Apply a homography H to a point. */
export function applyHomography(H: number[], x: number, y: number): { x: number; y: number } {
  const w = H[6] * x + H[7] * y + H[8]
  return {
    x: (H[0] * x + H[1] * y + H[2]) / w,
    y: (H[3] * x + H[4] * y + H[5]) / w,
  }
}

function bilinear(
  src: ImageData,
  x: number,
  y: number,
): [number, number, number, number] {
  const w = src.width
  const h = src.height
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const x1 = Math.min(x0 + 1, w - 1)
  const y1 = Math.min(y0 + 1, h - 1)
  const dx = x - x0
  const dy = y - y0
  if (x0 < 0 || y0 < 0 || x0 >= w || y0 >= h) return [255, 255, 255, 255]
  const i00 = (y0 * w + x0) * 4
  const i10 = (y0 * w + x1) * 4
  const i01 = (y1 * w + x0) * 4
  const i11 = (y1 * w + x1) * 4
  const d = src.data
  const out: [number, number, number, number] = [0, 0, 0, 0]
  for (let c = 0; c < 4; c++) {
    const v00 = d[i00 + c]
    const v10 = d[i10 + c]
    const v01 = d[i01 + c]
    const v11 = d[i11 + c]
    out[c] = v00 * (1 - dx) * (1 - dy) + v10 * dx * (1 - dy) + v01 * (1 - dx) * dy + v11 * dx * dy
  }
  return out
}

/**
 * Resample `srcData` through homography H into an outW×outH ImageData using
 * bilinear interpolation. Pure pixel math — no DOM beyond ImageData itself.
 */
export function warpPerspective(
  srcData: ImageData,
  H: number[],
  outW: number,
  outH: number,
): ImageData {
  const out = new ImageData(outW, outH)
  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const sp = applyHomography(H, x, y)
      const [r, g, b, a] = bilinear(srcData, sp.x, sp.y)
      const i = (y * outW + x) * 4
      out.data[i] = r
      out.data[i + 1] = g
      out.data[i + 2] = b
      out.data[i + 3] = a
    }
  }
  return out
}

/**
 * Perspective-correct a detected card: warp the region inside `quad` of
 * `source` into an axis-aligned canvas. Geometry is validated first so a
 * degenerate quad throws before any canvas work.
 */
export async function cropDocument(
  source: CanvasImageSource,
  quad: Quad,
  opts: { maxDim?: number } = {},
): Promise<CropResult> {
  const maxDim = opts.maxDim ?? WARP_MAX_DIM

  // Pure geometry first — throws on degenerate quads before touching the DOM.
  if (quadArea(quad) < 1e-6) {
    throw new Error('Degenerate quad: zero area')
  }
  const { width, height } = quadOutputSize(quad, maxDim)
  const dstRect: Quad = [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ]
  // H maps output-rect coordinates back into source-quad coordinates.
  const H = findHomography(dstRect, quad)

  // Rasterise the source, then sample through H.
  const srcCanvas = document.createElement('canvas')
  const srcW = sourceWidth(source)
  const srcH = sourceHeight(source)
  srcCanvas.width = srcW
  srcCanvas.height = srcH
  const sctx = srcCanvas.getContext('2d')
  if (!sctx) throw new Error('Canvas 2D context not supported')
  sctx.drawImage(source, 0, 0, srcW, srcH)
  const srcData = sctx.getImageData(0, 0, srcW, srcH)

  const warped = warpPerspective(srcData, H, width, height)

  const outCanvas = document.createElement('canvas')
  outCanvas.width = width
  outCanvas.height = height
  const octx = outCanvas.getContext('2d')
  if (!octx) throw new Error('Canvas 2D context not supported')
  octx.putImageData(warped, 0, 0)

  return { canvas: outCanvas, quad, width, height }
}