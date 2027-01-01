import { describe, expect, it } from 'vitest'
import {
  CAMERA_POLL_MS,
  DEFAULT_MANUAL_BAR_RECT,
  DETECTION_MAX_PROCESSING_DIMENSION,
  DNI_ASPECT_RATIO,
  MIN_BAR_SIZE,
  PREVIEW_ASPECT_TOLERANCE,
  PREVIEW_CONFIDENCE_FLOOR,
  PREVIEW_DETECTION_INTERVAL_MS,
  PREVIEW_DETECTION_MAX_PROCESSING_DIMENSION,
  PREVIEW_MAX_CORNER_DEVIATION_DEG,
  PREVIEW_MAX_OPPOSITE_SIDE_RATIO,
  PREVIEW_STABILITY_FRAMES,
  WORKER_REQUEST_TIMEOUT_MS,
  WARP_MAX_DIM,
} from './constants'

describe('shared limits (F-31)', () => {
  it('pins the worker request timeout', () => {
    expect(WORKER_REQUEST_TIMEOUT_MS).toBe(120000)
  })

  it('pins the warp output cap', () => {
    expect(WARP_MAX_DIM).toBe(2500)
  })

  it('pins the scanic max processing dimension', () => {
    expect(DETECTION_MAX_PROCESSING_DIMENSION).toBe(1200)
  })

  it('pins the minimum bar/box size (F-32)', () => {
    expect(MIN_BAR_SIZE).toBe(0.02)
  })

  it('pins the default manual-bar rectangle (F-32)', () => {
    expect(DEFAULT_MANUAL_BAR_RECT).toEqual({ x: 0.4, y: 0.4, w: 0.2, h: 0.1 })
  })

  it('pins the camera video poll interval (F-32)', () => {
    expect(CAMERA_POLL_MS).toBe(30)
  })

  it('pins the DNI card aspect ratio used for the capture guide (ID-1, 85.6 x 54 mm)', () => {
    expect(DNI_ASPECT_RATIO).toBe(1.586)
  })

  it('pins the preview auto-capture tuning', () => {
    expect(PREVIEW_DETECTION_MAX_PROCESSING_DIMENSION).toBe(640)
    expect(PREVIEW_DETECTION_INTERVAL_MS).toBe(250)
    expect(PREVIEW_STABILITY_FRAMES).toBe(3)
    expect(PREVIEW_ASPECT_TOLERANCE).toBe(0.18)
    expect(PREVIEW_MAX_CORNER_DEVIATION_DEG).toBe(18)
    expect(PREVIEW_MAX_OPPOSITE_SIDE_RATIO).toBe(1.25)
    expect(PREVIEW_CONFIDENCE_FLOOR).toBe(0.55)
  })
})
