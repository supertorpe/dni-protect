import { afterEach, describe, expect, it, vi } from 'vitest'
import { mapCameraError } from './captureImage'
import { installRecordingCanvas } from '../../test/canvasRecording'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('mapCameraError', () => {
  it('maps NotAllowedError to denied', () => {
    expect(mapCameraError(new DOMException('x', 'NotAllowedError'))).toBe('denied')
  })

  it('maps PermissionDeniedError to denied', () => {
    expect(mapCameraError(new DOMException('x', 'PermissionDeniedError'))).toBe('denied')
  })

  it('maps NotFoundError to notFound', () => {
    expect(mapCameraError(new DOMException('x', 'NotFoundError'))).toBe('notFound')
  })

  it('maps DevicesNotFoundError to notFound', () => {
    expect(mapCameraError(new DOMException('x', 'DevicesNotFoundError'))).toBe('notFound')
  })

  it('maps OverconstrainedError to notFound', () => {
    expect(mapCameraError(new DOMException('x', 'OverconstrainedError'))).toBe('notFound')
  })

  it('maps InsecureContextError to insecure', () => {
    expect(mapCameraError(new DOMException('x', 'InsecureContextError'))).toBe('insecure')
  })

  it('maps unknown errors to generic', () => {
    expect(mapCameraError(new Error('boom'))).toBe('generic')
  })

  it('maps non-Error values to generic', () => {
    expect(mapCameraError('string')).toBe('generic')
    expect(mapCameraError(null)).toBe('generic')
  })
})

describe('captureFrame', () => {
  function stubBitmap() {
    const bitmap = { width: 1, height: 1, close() {} } as unknown as ImageBitmap
    const captured: unknown[] = []
    vi.stubGlobal('createImageBitmap', async (source: unknown) => {
      captured.push(source)
      return bitmap
    })
    return { bitmap, captured }
  }

  function makeVideo() {
    return { videoWidth: 640, videoHeight: 480 } as unknown as HTMLVideoElement
  }

  it('captures the full frame when no clip is given', async () => {
    const { captured } = stubBitmap()
    const ctxs = installRecordingCanvas()
    const { captureFrame } = await import('./captureImage')
    const video = makeVideo()
    await captureFrame(video)
    const canvas = captured[0] as unknown as { width: number; height: number }
    expect(canvas.width).toBe(640)
    expect(canvas.height).toBe(480)
    expect(ctxs[0].calls[0].args).toEqual([video, 0, 0, 640, 480, 0, 0, 640, 480])
  })

  it('captures only the guide rect when a clip is given', async () => {
    const { captured } = stubBitmap()
    const ctxs = installRecordingCanvas()
    const { captureFrame } = await import('./captureImage')
    const video = makeVideo()
    await captureFrame(video, { x: 38.4, y: 62.45, w: 563.2, h: 355.09 })
    const canvas = captured[0] as unknown as { width: number; height: number }
    expect(canvas.width).toBe(563)
    expect(canvas.height).toBe(355)
    expect(ctxs[0].calls[0].args).toEqual([video, 38, 62, 563, 355, 0, 0, 563, 355])
  })

  it('treats a null clip as the full frame', async () => {
    const { captured } = stubBitmap()
    const ctxs = installRecordingCanvas()
    const { captureFrame } = await import('./captureImage')
    const video = makeVideo()
    await captureFrame(video, null)
    const canvas = captured[0] as unknown as { width: number; height: number }
    expect(canvas.width).toBe(640)
    expect(ctxs[0].calls[0].args).toEqual([video, 0, 0, 640, 480, 0, 0, 640, 480])
  })

  it('clamps a clip that spills outside the frame', async () => {
    const { captured } = stubBitmap()
    const ctxs = installRecordingCanvas()
    const { captureFrame } = await import('./captureImage')
    const video = makeVideo()
    await captureFrame(video, { x: -10, y: 500, w: 100, h: 100 })
    const canvas = captured[0] as unknown as { width: number; height: number }
    expect(canvas.width).toBe(100)
    expect(canvas.height).toBe(1)
    expect(ctxs[0].calls[0].args).toEqual([video, 0, 479, 100, 1, 0, 0, 100, 1])
  })
})

describe('decodeImageFile', () => {
  it('passes imageOrientation from-image to createImageBitmap', async () => {
    const { decodeImageFile } = await import('./captureImage')
    const calls: Array<{ options?: ImageBitmapOptions }> = []
    const fakeBitmap = { width: 100, height: 80, close() {} } as unknown as ImageBitmap
    vi.stubGlobal('createImageBitmap', async (_blob: Blob, options?: ImageBitmapOptions) => {
      calls.push({ options })
      return fakeBitmap
    })
    const file = new File([new Uint8Array([1, 2, 3])], 'test.jpg', { type: 'image/jpeg' })
    const result = await decodeImageFile(file)
    expect(result).toBe(fakeBitmap)
    expect(calls).toHaveLength(1)
    expect(calls[0].options).toEqual({ imageOrientation: 'from-image' })
  })
})