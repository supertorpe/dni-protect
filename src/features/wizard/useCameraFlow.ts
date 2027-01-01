import { createSignal } from 'solid-js'
import { CAMERA_POLL_MS } from '../../models/constants'
import type { GuideRect } from '../capture/previewDetection'
import type { Quad } from '../../models/types'
import {
  acquireCameraStream,
  attachStreamToVideo,
  captureFrame,
  getTorchCapability,
  listVideoDevices,
  setTorch,
  stopCamera,
  mapCameraError,
  type CameraErrorKey,
} from '../capture/captureImage'

export type CaptureMode = 'choose' | 'camera' | 'import'

/**
 * docura-style camera flow (plan Task 11), adapted to dni-protect:
 *  - the captured image is an ImageBitmap handed straight to onImageReady —
 *    there is no persistence layer, so no blob/persist step;
 *  - errors are exposed as localized KEYS (mapCameraError), not translated
 *    strings, so the consuming step renders them through its own t().
 */
export function createCameraFlow(opts: {
  getVideoRef: () => HTMLVideoElement | undefined
  /** Guide rect in video pixels; captures are clipped to it when available. */
  getGuideRect?: () => GuideRect | null
  /**
   * The captured bitmap plus, for auto-capture only, the preview-detected
   * quad in clipped-bitmap coordinates (a fallback seed; the still is
   * ML-detected like every other capture). Manual captures pass no quad.
   */
  onImageReady: (bitmap: ImageBitmap, detectedCorners?: Quad) => void
}) {
  const [cameraStatus, setCameraStatus] = createSignal<'idle' | 'starting' | 'active' | 'capturing'>('idle')
  const [cameraError, setCameraError] = createSignal<CameraErrorKey | null>(null)
  const [stream, setStream] = createSignal<MediaStream | null>(null)
  const [devices, setDevices] = createSignal<MediaDeviceInfo[]>([])
  const [canTorch, setCanTorch] = createSignal(false)
  const [torchOn, setTorchOn] = createSignal(false)
  const [captureMode, setCaptureMode] = createSignal<CaptureMode>('choose')

  // Review I9: camera start is async (getUserMedia). A close/X during the
  // await must still stop the stream that resolves later, or the camera
  // hardware keeps running for the page lifetime. `startGeneration` is
  // bumped by every start AND every stop; a start whose generation went
  // stale mid-await releases its stream instead of attaching it.
  // `pendingStream` is a stream that resolved but is not attached yet, so
  // stopCurrentCamera can stop it immediately.
  let startGeneration = 0
  let pendingStream: MediaStream | null = null

  function stopCurrentCamera() {
    // Invalidate any in-flight start so its liveness re-checks bail.
    startGeneration++
    stopCamera(stream())
    if (pendingStream) {
      stopCamera(pendingStream)
      pendingStream = null
    }
    setStream(null)
    setCameraStatus('idle')
    setCanTorch(false)
    setTorchOn(false)
    const video = opts.getVideoRef()
    if (video) video.srcObject = null
  }

  async function startCameraFlow(deviceId?: string) {
    if (cameraStatus() === 'starting') return
    setCameraError(null)
    setCameraStatus('starting')
    // Review I9: bump the generation so a concurrent stop/close can
    // invalidate this start; every await below is followed by a liveness
    // re-check, and a stale start releases its stream instead of attaching.
    const gen = ++startGeneration
    let next: MediaStream | null = null
    try {
      // Request the media stream before awaiting UI/video readiness so mobile
      // browsers treat it as part of the user gesture (Android may otherwise
      // deny camera access without prompting).
      next = await acquireCameraStream(deviceId)
      if (gen !== startGeneration) {
        // A stop/close landed while we awaited: this stream is orphaned.
        stopCamera(next)
        return
      }
      pendingStream = next
      // Replace any previous stream (camera switch).
      stopCamera(stream())

      let video = opts.getVideoRef()
      for (let i = 0; i < 10 && !video; i++) {
        await new Promise((r) => setTimeout(r, CAMERA_POLL_MS))
        video = opts.getVideoRef()
      }
      if (gen !== startGeneration) {
        stopCamera(next)
        pendingStream = null
        return
      }
      if (!video) {
        stopCamera(next)
        pendingStream = null
        setCameraStatus('idle')
        return
      }

      await attachStreamToVideo(video, next)
      if (gen !== startGeneration) {
        stopCamera(next)
        pendingStream = null
        return
      }
      pendingStream = null
      setStream(next)
      setCameraStatus('active')
      setCanTorch(getTorchCapability(next))
      setTorchOn(false)
      setDevices(await listVideoDevices())
    } catch (err) {
      // Always release any stream we acquired.
      if (next) stopCamera(next)
      pendingStream = null
      // Only reset the UI and surface the error while this start is still
      // current; a concurrent stop already cleaned up (review I9).
      if (gen === startGeneration) {
        stopCurrentCamera()
        setCameraError(mapCameraError(err))
      }
    }
  }

  async function choosePhoto() {
    setCaptureMode('camera')
    await startCameraFlow()
  }

  async function handleCapturePhoto(detectedCorners?: Quad) {
    const s = stream()
    const video = opts.getVideoRef()
    if (!video || !s || cameraStatus() !== 'active') return
    setCameraError(null)
    setCameraStatus('capturing')
    try {
      // Clip to the guide when it is known; fall back to the full frame
      // only before the video has reported its size.
      const bitmap = await captureFrame(video, opts.getGuideRect?.() ?? undefined)
      opts.onImageReady(bitmap, detectedCorners)
      stopCurrentCamera()
      setCaptureMode('choose')
    } catch (err) {
      // Review I9 (sibling): a stop during capture must not resurrect the
      // camera UI — only return to 'active' if the stream is still live.
      if (stream()) setCameraStatus('active')
      setCameraError(mapCameraError(err))
    }
  }

  async function handleSwitchCamera() {
    const list = devices()
    if (list.length < 2) return
    const current = stream()?.getVideoTracks()[0]?.getSettings().deviceId
    const idx = list.findIndex((d) => d.deviceId === current)
    const next = list[(idx + 1) % list.length]
    await startCameraFlow(next?.deviceId)
  }

  async function handleTorch() {
    const s = stream()
    if (!s || !canTorch()) return
    const next = !torchOn()
    try {
      await setTorch(s, next)
      setTorchOn(next)
    } catch (err) {
      setCameraError(mapCameraError(err))
    }
  }

  return {
    cameraStatus,
    cameraError,
    stream,
    devices,
    canTorch,
    torchOn,
    captureMode,
    setCaptureMode,
    setCameraError,
    stopCurrentCamera,
    startCameraFlow,
    choosePhoto,
    handleCapturePhoto,
    handleSwitchCamera,
    handleTorch,
  }
}