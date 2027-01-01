import { describe, expect, it, vi, beforeEach } from 'vitest'
import { createSignal, Show } from 'solid-js'
import { render } from '@solidjs/testing-library'
import { WizardCaptureStep } from './WizardCaptureStep'

const fake = vi.hoisted(() => ({
  torchCapable: false,
  acquireImpl: async (_deviceId?: string) => null as unknown as MediaStream,
  decodeImpl: async (_file: File) => null as unknown as ImageBitmap,
}))

vi.mock('../capture/usePreviewDetection', () => ({
  createPreviewDetection: vi.fn(() => ({
    detectedQuad: () => null,
    ready: () => false,
    start: vi.fn(),
    stop: vi.fn(),
  })),
}))

vi.mock('../capture/captureImage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../capture/captureImage')>()
  return {
    ...actual,
    // Small cap so the size-guard test can use a tiny file.
    MAX_IMPORT_FILE_BYTES: 100,
    decodeImageFile: vi.fn(async (file: File) => fake.decodeImpl(file)),
    acquireCameraStream: vi.fn(async (deviceId?: string) => fake.acquireImpl(deviceId)),
    attachStreamToVideo: vi.fn(async (video: HTMLVideoElement) => {
      ;(video as unknown as { srcObject: unknown }).srcObject = {}
    }),
    captureFrame: vi.fn(async () => ({ bitmap: true } as unknown as ImageBitmap)),
    getTorchCapability: vi.fn(() => fake.torchCapable),
    listVideoDevices: vi.fn(async () => [] as MediaDeviceInfo[]),
    setTorch: vi.fn(async () => {}),
    stopCamera: vi.fn(),
  }
})

function makeTrack(deviceId = 'cam-0') {
  return {
    stop: vi.fn(),
    getSettings: () => ({ deviceId }),
    getCapabilities: () => (fake.torchCapable ? { torch: true } : {}),
    applyConstraints: vi.fn(async () => {}),
    label: 'camera',
  }
}
function makeStream() {
  return { getVideoTracks: () => [makeTrack()], getTracks: () => [makeTrack()] } as unknown as MediaStream
}

function setup(onImageReady = vi.fn()) {
  const { container } = render(() => (
    <WizardCaptureStep side="front" onImageReady={onImageReady} />
  ))
  return { container, onImageReady }
}

function clickByText(container: HTMLElement, label: string): HTMLElement {
  const btn = [...container.querySelectorAll('button')].find((b) =>
    b.textContent?.includes(label),
  ) as HTMLElement
  if (!btn) throw new Error(`no button containing "${label}"`)
  btn.click()
  return btn
}

function makeFile(bytes: number, name = 'x.png'): File {
  return new File([new Uint8Array(bytes)], name, { type: 'image/png' })
}

function setFiles(input: HTMLInputElement, files: File[]) {
  Object.defineProperty(input, 'files', { value: files, configurable: true })
}

beforeEach(() => {
  fake.torchCapable = false
  fake.acquireImpl = async () => makeStream()
  fake.decodeImpl = async () => ({ bitmap: true } as unknown as ImageBitmap)
})

describe('WizardCaptureStep', () => {
  it('renders the two choice cards with localized labels', () => {
    const { container } = setup()
    expect(container.textContent).toContain('Foto')
    expect(container.textContent).toContain('Importar')
  })

  it('selecting Foto starts the camera', async () => {
    const { container } = setup()
    clickByText(container, 'Foto')
    // Let the async camera start settle.
    await vi.waitFor(() => {
      expect(container.querySelector('video')).not.toBeNull()
    })
  })

  it('camera mode gives the frame a definite-height parent so the controls keep their space', async () => {
    const { container } = setup()
    clickByText(container, 'Foto')
    await vi.waitFor(() => {
      expect(container.querySelector('video')).not.toBeNull()
    })
    // Mobile bug root cause: the wizard panel is a block scroll container, so
    // an auto-height step lets the frame grow to the video's intrinsic
    // aspect-ratio height (width x streamH/streamW) and push the
    // capture/cancel buttons below the fold. The step must fill the panel
    // with a DEFINITE height (h-full) so the frame's flex-1/min-h-0 chain
    // actually constrains it and the controls' space is reserved.
    const frame = container.querySelector('video')!.parentElement!
    const step = frame.parentElement!
    const controls = frame.nextElementSibling as HTMLElement
    expect(step.className).toContain('h-full')
    expect(step.className).not.toContain('flex-1')
    // The frame shrinks into the leftover space; the controls never shrink.
    expect(frame.className).toContain('flex-1')
    expect(frame.className).toContain('min-h-0')
    expect(controls.className).toContain('shrink-0')
  })

  it('a denied camera shows the denied banner', async () => {
    fake.acquireImpl = async () => {
      const err = new Error('no')
      err.name = 'NotAllowedError'
      throw err
    }
    const { container } = setup()
    clickByText(container, 'Foto')
    await vi.waitFor(() => {
      expect(container.textContent).toContain('Has denegado el acceso a la cámara')
    })
  })

  it('shows the torch button only when capable', async () => {
    fake.torchCapable = true
    const { container } = setup()
    clickByText(container, 'Foto')
    // Wait for the async camera start to finish (canTorch is set after the
    // stream attaches), then the torch control must be present.
    await vi.waitFor(() => {
      expect(container.querySelector('[aria-label*="linterna"]')).not.toBeNull()
    })
  })

  it('hides the torch button when not capable', async () => {
    fake.torchCapable = false
    const { container } = setup()
    clickByText(container, 'Foto')
    await vi.waitFor(() => {
      expect(container.querySelector('video')).not.toBeNull()
    })
    expect(container.querySelector('[aria-label*="linterna"]')).toBeNull()
  })

  it('shows an auto-capture toggle, enabled by default, that flips on click', async () => {
    const { container } = setup()
    clickByText(container, 'Foto')
    await vi.waitFor(() => {
      expect(container.querySelector('video')).not.toBeNull()
    })
    const toggle = container.querySelector('[aria-label="Captura automática"]') as HTMLButtonElement
    expect(toggle).not.toBeNull()
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    toggle.click()
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
  })

  it('rejects an over-limit file without decoding', async () => {
    const { container, onImageReady } = setup()
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    setFiles(input, [makeFile(200)])
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await vi.waitFor(() => {
      expect(container.textContent).toContain('demasiado grande')
    })
    const { decodeImageFile } = await import('../capture/captureImage')
    expect(decodeImageFile).not.toHaveBeenCalled()
    expect(onImageReady).not.toHaveBeenCalled()
  })

  it('decodes a valid file and calls onImageReady', async () => {
    const bitmap = { bitmap: true } as unknown as ImageBitmap
    fake.decodeImpl = async () => bitmap
    const { container, onImageReady } = setup()
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    setFiles(input, [makeFile(50)])
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await vi.waitFor(() => {
      expect(onImageReady).toHaveBeenCalledWith(bitmap)
    })
  })

  it('shows the file error banner when decoding fails', async () => {
    fake.decodeImpl = async () => {
      throw new Error('bad image')
    }
    const { container, onImageReady } = setup()
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    setFiles(input, [makeFile(50)])
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await vi.waitFor(() => {
      expect(container.textContent).toContain('No se pudo leer la imagen')
    })
    expect(onImageReady).not.toHaveBeenCalled()
  })

  // --- Review I5: the decode await is not lifecycle-bound to the wizard ---

  it('a decode resolving after unmount does not deliver the photo', async () => {
    let resolveDecode!: (b: ImageBitmap) => void
    fake.decodeImpl = () =>
      new Promise<ImageBitmap>((resolve) => {
        resolveDecode = resolve
      })
    const onImageReady = vi.fn()
    const [show, setShow] = createSignal(true)
    const { container } = render(() => (
      <Show when={show()}>
        <WizardCaptureStep side="front" onImageReady={onImageReady} />
      </Show>
    ))
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    setFiles(input, [makeFile(50)])
    input.dispatchEvent(new Event('change', { bubbles: true }))

    const { decodeImageFile } = await import('../capture/captureImage')
    await vi.waitFor(() => {
      expect(decodeImageFile).toHaveBeenCalledTimes(1)
    })

    // The wizard closes (or navigates away) while the decode is in flight.
    setShow(false)
    resolveDecode({ bitmap: true } as unknown as ImageBitmap)
    await new Promise((r) => setTimeout(r, 0))

    // The discarded session must not be resurrected by the late resolution.
    expect(onImageReady).not.toHaveBeenCalled()
  })

  it('reports an in-flight import as pending and clears it when settled', async () => {
    let resolveDecode!: (b: ImageBitmap) => void
    fake.decodeImpl = () =>
      new Promise<ImageBitmap>((resolve) => {
        resolveDecode = resolve
      })
    const bitmap = { bitmap: true } as unknown as ImageBitmap
    const onImageReady = vi.fn()
    const onImportPendingChange = vi.fn()
    const { container } = render(() => (
      <WizardCaptureStep
        side="front"
        onImageReady={onImageReady}
        onImportPendingChange={onImportPendingChange}
      />
    ))
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    setFiles(input, [makeFile(50)])
    input.dispatchEvent(new Event('change', { bubbles: true }))

    await vi.waitFor(() => {
      expect(onImportPendingChange).toHaveBeenCalledWith(true)
    })

    resolveDecode(bitmap)
    await vi.waitFor(() => {
      expect(onImageReady).toHaveBeenCalledWith(bitmap)
      expect(onImportPendingChange).toHaveBeenCalledWith(false)
    })
  })

  it('clears the pending flag on unmount so the modal is never stuck', async () => {
    let resolveDecode!: (b: ImageBitmap) => void
    fake.decodeImpl = () =>
      new Promise<ImageBitmap>((resolve) => {
        resolveDecode = resolve
      })
    const onImportPendingChange = vi.fn()
    const [show, setShow] = createSignal(true)
    const { container } = render(() => (
      <Show when={show()}>
        <WizardCaptureStep
          side="front"
          onImageReady={vi.fn()}
          onImportPendingChange={onImportPendingChange}
        />
      </Show>
    ))
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    setFiles(input, [makeFile(50)])
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await vi.waitFor(() => {
      expect(onImportPendingChange).toHaveBeenCalledWith(true)
    })

    // Navigating away mid-import (e.g. Back on the back pass) unmounts the
    // step: the modal must not keep counting a phantom pending import.
    setShow(false)
    expect(onImportPendingChange).toHaveBeenCalledWith(false)

    // The late decode must not re-raise the flag after unmount.
    resolveDecode({ bitmap: true } as unknown as ImageBitmap)
    await new Promise((r) => setTimeout(r, 0))
    expect(onImportPendingChange).toHaveBeenLastCalledWith(false)
  })
})