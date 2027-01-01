import type { Quad } from '../models/types'

export function quadArea(quad: Quad): number {
  let area = 0
  for (let i = 0; i < quad.length; i++) {
    const j = (i + 1) % quad.length
    area += quad[i].x * quad[j].y - quad[j].x * quad[i].y
  }
  return Math.abs(area) / 2
}

export function defaultInsetQuad(width: number, height: number, insetRatio = 0.08): Quad {
  const insetX = width * insetRatio
  const insetY = height * insetRatio
  return [
    { x: insetX, y: insetY },
    { x: width - insetX, y: insetY },
    { x: width - insetX, y: height - insetY },
    { x: insetX, y: height - insetY },
  ]
}
