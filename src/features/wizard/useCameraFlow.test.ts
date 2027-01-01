import { describe, expect, it, vi, beforeEach } from 'vitest'
import { createCameraFlow } from './useCameraFlow'
import type { GuideRect } from '../capture/previewDetection'
import type { Quad } from '../../models/types'

// Controllable fakes for the camera service module.
const fake = vi.hoisted(() => ({
  torchCapable: false,
  devices: [] as { deviceId: string; kind: string; label?: string }[],
  setTorchImpl: async (_s: MediaStream, _on: boolean) => {},
  acquireImpl: async (_deviceId?: string) => null as unknown as MediaStream,
  captureImpl: async (_video: HTMLVideoElement, _clip?: unknown) => null as unknown as ImageBitmap,
  stoppedStreams: [] as unknown[],
}))

vi.mock('../capture/captureImage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../capture/captureImage')>()
  return {
    ...actual,
    acquireCameraStream: vi.fn(async (deviceId?: string) => fake.acquireImpl(deviceId)),
    attachStreamToVideo: vi.fn(async (video: HTMLVideoElement, stream: MediaStream) => {
      ;(video as unknown as { srcObject: unknown }).srcObject = stream
    }),
    captureFrame: vi.fn(async (video: HTMLVideoElement, clip?: unknown) => fake.captureImpl(video, clip)),
    getTorchCapability: vi.fn(() => fake.torchCapable),
    listVideoDevices: vi.fn(async () => fake.devices as MediaDeviceInfo[]),
    setTorch: vi.fn(async (s: MediaStream, on: boolean) => fake.setTorchImpl(s, on)),
    stopCamera: vi.fn((s: MediaStream | null) => {
      if (s) fake.stoppedStreams.push(s)
    }),
    // mapCameraError stays the real implementation (pure name mapping).
  }
})

function makeTrack(deviceId: string, opts: { torch?: boolean } = {}) {
  return {
    stop: vi.fn(),
    getSettings: () => ({ deviceId }),
    getCapabilities: () => (opts.torch ? { torch: true } : {}),
    applyConstraints: vi.fn(async () => {}),
    label: `camera-${deviceId}`,
  }
}

function makeStream(tracks: ReturnType<typeof makeTrack>[]) {
  return {
    getVideoTracks: () => tracks,
    getTracks: () => tracks,
  } as unknown as MediaStream
}

function makeVideo() {
  return {
    srcObject: null,
    play: vi.fn(async () => {}),
    setAttribute: vi.fn(),
    readyState: 2,
    videoWidth: 640,
    videoHeight: 480,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  } as unknown as HTMLVideoElement
}

beforeEach(() => {
  fake.torchCapable = false
  fake.devices = []
  fake.stoppedStreams = []
  fake.setTorchImpl = async () => {}
  fake.acquireImpl = async () => makeStream([makeTrack('cam-0')])
  fake.captureImpl = async () => ({ bitmap: true } as unknown as ImageBitmap)
})

function setupFlow(onImageReady = vi.fn(), getGuideRect?: () => GuideRect | null) {
  const video = makeVideo()
  const flow = createCameraFlow({
    getVideoRef: () => video,
    onImageReady,
    ...(getGuideRect ? { getGuideRect } : {}),
  })
  return { flow, video, onImageReady }
}

describe('createCameraFlow', () => {
  it('choosePhoto starts the camera and attaches the stream', async () => {
    const { flow, video } = setupFlow()
    await flow.choosePhoto()
    expect(flow.captureMode()).toBe('camera')
    expect(flow.cameraStatus()).toBe('active')
    expect(flow.stream()).not.toBeNull()
    expect((video as unknown as { srcObject: unknown }).srcObject).toBe(flow.stream())
  })

  it('capture hands the bitmap to onImageReady, stops the camera, resets mode', async () => {
    const bitmap = { bitmap: true } as unknown as ImageBitmap
    fake.captureImpl = async () => bitmap
    const { flow, onImageReady } = setupFlow()
    await flow.choosePhoto()
    await flow.handleCapturePhoto()
    expect(onImageReady).toHaveBeenCalledWith(bitmap, undefined)
    expect(flow.captureMode()).toBe('choose')
    expect(flow.cameraStatus()).toBe('idle')
    expect(flow.stream()).toBeNull()
    expect(fake.stoppedStreams.length).toBeGreaterThan(0)
  })

  it('capture passes the guide rect through to captureFrame', async () => {
    const { captureFrame } = await import('../capture/captureImage')
    const guide = { x: 38, y: 62, w: 563, h: 355 }
    const { flow, video } = setupFlow(vi.fn(), () => guide)
    await flow.choosePhoto()
    await flow.handleCapturePhoto()
    expect(captureFrame).toHaveBeenCalledWith(video, guide)
  })

  it('capture forwards the auto-detected quad to onImageReady', async () => {
    const quad: Quad = [
      { x: 42, y: 26.75 },
      { x: 522, y: 26.75 },
      { x: 522, y: 329.25 },
      { x: 42, y: 329.25 },
    ]
    const onImageReady = vi.fn()
    const { flow } = setupFlow(onImageReady)
    await flow.choosePhoto()
    await flow.handleCapturePhoto(quad)
    expect(onImageReady).toHaveBeenCalledWith(expect.anything(), quad)
  })

  it('manual capture forwards no quad (ML detection path)', async () => {
    const onImageReady = vi.fn()
    const { flow } = setupFlow(onImageReady)
    await flow.choosePhoto()
    await flow.handleCapturePhoto()
    expect(onImageReady).toHaveBeenCalledWith(expect.anything(), undefined)
  })

  it('capture is a no-op unless the camera is active', async () => {
    const { flow, onImageReady } = setupFlow()
    await flow.handleCapturePhoto() // never started
    expect(onImageReady).not.toHaveBeenCalled()
  })

  it('switchCamera restarts with the next device when there are two', async () => {
    fake.devices = [
      { deviceId: 'cam-0', kind: 'videoinput' },
      { deviceId: 'cam-1', kind: 'videoinput' },
    ]
    const acquire = vi.fn(async (deviceId?: string) =>
      makeStream([makeTrack(deviceId ?? 'cam-0')]),
    )
    fake.acquireImpl = async (deviceId?: string) => acquire(deviceId)
    const { flow } = setupFlow()
    await flow.choosePhoto() // starts with cam-0
    expect(acquire).toHaveBeenLastCalledWith(undefined)
    await flow.handleSwitchCamera()
    expect(acquire).toHaveBeenLastCalledWith('cam-1')
  })

  it('torch toggles when capable', async () => {
    fake.torchCapable = true
    const { flow } = setupFlow()
    await flow.choosePhoto()
    expect(flow.canTorch()).toBe(true)
    await flow.handleTorch()
    expect(flow.torchOn()).toBe(true)
    await flow.handleTorch()
    expect(flow.torchOn()).toBe(false)
  })

  it('torch surfaces an error key when applyConstraints rejects', async () => {
    fake.torchCapable = true
    fake.setTorchImpl = async () => {
      const err = new Error('nope')
      err.name = 'NotAllowedError'
      throw err
    }
    const { flow } = setupFlow()
    await flow.choosePhoto()
    await flow.handleTorch()
    expect(flow.torchOn()).toBe(false)
    expect(flow.cameraError()).toBe('denied')
  })

  it('a denied camera start surfaces the denied key', async () => {
    fake.acquireImpl = async () => {
      const err = new Error('nope')
      err.name = 'NotAllowedError'
      throw err
    }
    const { flow } = setupFlow()
    await flow.choosePhoto()
    expect(flow.cameraStatus()).toBe('idle')
    expect(flow.cameraError()).toBe('denied')
    expect(flow.stream()).toBeNull()
  })

  it('stopCurrentCamera stops the active stream and clears state', async () => {
    const { flow } = setupFlow()
    await flow.choosePhoto()
    const active = flow.stream()
    flow.stopCurrentCamera()
    expect(fake.stoppedStreams).toContain(active)
    expect(flow.stream()).toBeNull()
    expect(flow.cameraStatus()).toBe('idle')
  })

  it('a close during an in-flight camera start stops the stream that resolves late (review I9)', async () => {
    // Gate getUserMedia so we can close the wizard WHILE it is pending.
    let resolveAcquire!: (s: MediaStream) => void
    const gate = new Promise<MediaStream>((res) => {
      resolveAcquire = res
    })
    const lateStream = makeStream([makeTrack('cam-0')])
    fake.acquireImpl = () => gate

    const { flow } = setupFlow()
    const startPromise = flow.choosePhoto() // suspends at await getUserMedia

    // The wizard closes (onCleanup -> stopCurrentCamera) while starting.
    flow.stopCurrentCamera()

    // Camera permission resolves late.
    resolveAcquire(lateStream)
    await startPromise

    // The late stream must be STOPPED, not attached: the camera hardware
    // must not keep running after an explicit close. The old code attached
    // it to a stale detached video element and left status 'active'.
    expect(fake.stoppedStreams).toContain(lateStream)
    expect(flow.stream()).toBeNull()
    expect(flow.cameraStatus()).toBe('idle')
  })

  it('a capture failing after the stream was stopped does not resurrect the camera UI (review I9)', async () => {
    const { flow } = setupFlow()
    await flow.choosePhoto()
    expect(flow.cameraStatus()).toBe('active')

    // Capture starts, then the stream is stopped mid-capture and the frame
    // read fails.
    fake.captureImpl = async () => {
      flow.stopCurrentCamera() // simulate a close during capture
      throw new Error('capture interrupted')
    }
    await flow.handleCapturePhoto()

    // The camera was explicitly stopped; status must NOT bounce back to
    // 'active' (which would show a live camera indicator after a stop).
    expect(flow.cameraStatus()).toBe('idle')
    expect(flow.stream()).toBeNull()
  })
})