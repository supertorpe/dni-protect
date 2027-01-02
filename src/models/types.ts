export interface Point {
  x: number
  y: number
}

/** Corner order: top-left, top-right, bottom-right, bottom-left. */
export type Quad = [Point, Point, Point, Point]

/** Domain corner set (structurally identical to scanic's CornerPoints,
 *  so the third-party type stays at the CornerAdjust boundary only — F-09). */
export interface CornerPoints {
  topLeft: Point
  topRight: Point
  bottomRight: Point
  bottomLeft: Point
}

export type Side = 'front' | 'back'

export interface RedactionBar {
  id: string
  side: Side
  /** Normalized (0–1) rect in corrected-canvas space. */
  x: number
  y: number
  w: number
  h: number
  source: 'default' | 'ocr' | 'manual'
}

/**
 * Watermark placement (spec §7.2): a movable/resizable box on the corrected
 * canvas, same normalized 0–1 convention as redaction bars, plus the font
 * size as a fraction of canvas width and a rotation in degrees.
 */
export interface WatermarkState {
  text: string
  x: number
  y: number
  w: number
  h: number
  fontSize: number
  /** Clockwise rotation in degrees around the box center. */
  rotation: number
}

export interface DetectedField {
  id: string
  label: string
  /** Box in corrected-canvas pixel space. */
  box: Quad
  text: string
  confidence: number
  side: Side
  pass: 'normal' | 'rotated'
}

export type OcrPass = 'normal' | 'rotated'

export interface OcrResult {
  fields: DetectedField[]
  mrz: string | null
  pass: OcrPass
  durationMs: number
}

export interface CropResult {
  canvas: HTMLCanvasElement
  quad: Quad
  width: number
  height: number
}

import type { Locale } from './locales'

export type { Locale }

export interface AppSettings {
  locale: Locale
  theme: 'light' | 'dark'
  /** True once the user explicitly chose a theme (toggle). While false,
   *  `theme` is only a default and the system preference wins (F-12). */
  themeExplicit: boolean
  highAccuracy: boolean
  bwDefault: boolean
  watermarkDefault: boolean
}