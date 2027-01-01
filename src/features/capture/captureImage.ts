import { clampGuideRect, type GuideRect } from './previewDetection'

/**
 * Camera error key for localized messages.
 */
export type CameraErrorKey = 'denied' | 'notFound' | 'insecure' | 'generic'

/**
 * Map a getUserMedia error to a localized error key.
 * Mirrors docura's captureImage.ts error mapping.
 */
export function mapCameraError(err: unknown): CameraErrorKey {
  const name =
    typeof err === 'object' && err !== null && 'name' in err
      ? String((err as { name?: unknown }).name)
      : ''

  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return 'denied'
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
    // docura has a distinct 'unsupported' key; dni-protect's i18n set is
    // fixed at four keys, and "Camera API not supported" reads to the user
    // as "no camera available", so it folds into notFound.
    case 'UnsupportedError':
      return 'notFound'
    case 'InsecureContextError':
      return 'insecure'
    default:
      return 'generic'
  }
}

/**
 * Cap for user-imported image files (25 MiB). A photo far beyond a DNI
 * scan would be decoded at full resolution on the main thread before the
 * OCR downscale (≤1600px, in the worker) ever runs — memory pressure on
 * mid-range mobile devices. Checked BEFORE decoding, since dimensions are
 * only known after the decode that causes the pressure.
 */
export const MAX_IMPORT_FILE_BYTES = 25 * 1024 * 1024

/**
 * Decode an image file to an ImageBitmap with EXIF orientation applied.
 * Spec §5.5 mandates `imageOrientation: 'from-image'` so phone photos
 * are never sideways.
 */
export async function decodeImageFile(file: File): Promise<ImageBitmap> {
  return createImageBitmap(file, { imageOrientation: 'from-image' })
}

/**
 * Capture a frame from the video element as an ImageBitmap at native
 * resolution. When `clip` (the guide rect, in video pixels) is given, the
 * snapshot contains only that area; otherwise the full frame is captured.
 */
export async function captureFrame(video: HTMLVideoElement, clip?: GuideRect | null): Promise<ImageBitmap> {
  const rect = clip
    ? clampGuideRect(clip, video.videoWidth, video.videoHeight)
    : { x: 0, y: 0, w: video.videoWidth, h: video.videoHeight }
  const canvas = document.createElement('canvas')
  canvas.width = rect.w
  canvas.height = rect.h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D context not supported')
  ctx.drawImage(video, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h)
  return createImageBitmap(canvas, { imageOrientation: 'from-image' })
}

// ---------------------------------------------------------------------------
// Camera-flow helpers (plan Task 11). Ported from docura's camera.service.ts,
// keeping dni-protect's error-name mapping (mapCameraError above). The wizard
// camera step uses these for switch/torch/torch-capability.
// ---------------------------------------------------------------------------

function namedError(name: string, message: string): Error {
  const err = new Error(message)
  err.name = name
  return err
}

/** Some phone "rear" cameras are virtual/depth/IR and yield a black preview. */
function isBadRearCameraLabel(label: string): boolean {
  return /virtual|depth|infrared|ir camera|tof/i.test(label)
}

/**
 * Acquire a camera stream, walking a constraint-fallback ladder so devices
 * that reject the ideal 1080p/facingMode-exact constraints still get a
 * stream. Throws a named Error that mapCameraError understands.
 */
export async function acquireCameraStream(deviceId?: string): Promise<MediaStream> {
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    throw namedError('InsecureContextError', 'Camera requires HTTPS or localhost')
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    throw namedError('UnsupportedError', 'Camera API not supported')
  }

  const attempts: MediaStreamConstraints[] = deviceId
    ? [
        { video: { deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false },
        { video: { deviceId: { exact: deviceId } }, audio: false },
      ]
    : [
        { video: { facingMode: { exact: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false },
        { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false },
        { video: { facingMode: { ideal: 'environment' } }, audio: false },
        { video: true, audio: false },
      ]

  let lastErr: unknown
  for (const constraints of attempts) {
    let stream: MediaStream | null = null
    try {
      stream = await navigator.mediaDevices.getUserMedia(constraints)
      const track = stream.getVideoTracks()[0]
      const label = track?.label || ''
      // Avoid depth/virtual cameras that can produce a black preview.
      if (!deviceId && isBadRearCameraLabel(label)) {
        stopCamera(stream)
        stream = null
        continue
      }
      return stream
    } catch (err) {
      lastErr = err
      if (stream) stopCamera(stream)
    }
  }

  if (lastErr instanceof Error) throw lastErr
  if (lastErr && typeof lastErr === 'object' && 'name' in (lastErr as object)) throw lastErr
  throw namedError('UnsupportedError', 'Camera not supported')
}

/** Wait until the video element has metadata and a playable frame. */
async function waitForVideo(video: HTMLVideoElement): Promise<void> {
  if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) return
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(namedError('TimeoutError', 'Video did not start')),
      5000,
    )
    const done = () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        clearTimeout(timeout)
        video.removeEventListener('loadedmetadata', onMeta)
        video.removeEventListener('canplay', onMeta)
        resolve()
      }
    }
    const onMeta = () => done()
    video.addEventListener('loadedmetadata', onMeta)
    video.addEventListener('canplay', onMeta)
    done()
  })
}

export function stopCamera(stream: MediaStream | null): void {
  if (!stream) return
  for (const track of stream.getTracks()) track.stop()
}

export async function attachStreamToVideo(
  video: HTMLVideoElement,
  stream: MediaStream,
): Promise<void> {
  video.srcObject = stream
  video.muted = true
  video.setAttribute('playsinline', '')
  await video.play().catch(() => undefined)
  await waitForVideo(video)
}

export function getTorchCapability(stream: MediaStream): boolean {
  const track = stream.getVideoTracks()[0] as
    | (MediaStreamTrack & { getCapabilities?: () => Record<string, unknown> })
    | undefined
  if (!track?.getCapabilities) return false
  return Boolean((track.getCapabilities() as { torch?: unknown }).torch)
}

export async function setTorch(stream: MediaStream, on: boolean): Promise<void> {
  const track = stream.getVideoTracks()[0] as
    | (MediaStreamTrack & {
        applyConstraints?: (constraints: MediaTrackConstraints) => Promise<void>
      })
    | undefined
  if (!track?.applyConstraints) return
  await track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] })
}

export async function listVideoDevices(): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return []
  const devices = await navigator.mediaDevices.enumerateDevices()
  return devices.filter((device) => device.kind === 'videoinput')
}