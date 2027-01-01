import { createEffect, onCleanup } from 'solid-js'
import { createCornerEditor } from 'scanic'
import type { CornerEditor } from 'scanic'
import type { CornerPoints } from '../../models/types'
import { useT } from '../../i18n'

interface CornerAdjustProps {
  image: HTMLImageElement | HTMLCanvasElement
  initialCorners?: CornerPoints
  onConfirm: (corners: CornerPoints) => void
  onCancel: () => void
  /**
   * The accept (confirm) action lives in the wizard footer ("Siguiente"),
   * not inside this component: the parent lifts the editor instance so the
   * footer can call confirm(). Fires with the instance right after creation
   * and with null right before it is destroyed (locale re-run, unmount).
   */
  onEditorReady?: (editor: CornerEditor | null) => void
}

export function CornerAdjust(props: CornerAdjustProps) {
  const t = useT()
  let containerRef: HTMLDivElement | undefined

  createEffect(() => {
    if (!containerRef) return
    // Defensive: never hand scanic a null/undefined image — createCornerEditor
    // throws "No image provided". A transient null render during a crop
    // commit must not crash the corner screen.
    if (!props.image) return

    const editorInstance = createCornerEditor({
      container: containerRef,
      image: props.image,
      corners: props.initialCorners,
      toolbar: {
        enabled: true,
        reset: true,
        // Cancel is keyboard-only (Escape routes to onCancel); scanic's
        // toolbar cancel button would duplicate the wizard's own navigation.
        cancel: false,
        // The accept action lives in the wizard footer ("Siguiente"), driven
        // through the lifted instance's confirm() — not in the toolbar.
        apply: false,
        labels: {
          reset: t('editor.resetDefaults'),
        },
      },
      keyboard: true,
      onConfirm: (corners) => {
        props.onConfirm(corners)
      },
      onCancel: () => {
        props.onCancel()
      },
    })
    props.onEditorReady?.(editorInstance)

    // Per-run cleanup (F-33): destroy THIS instance when the effect re-runs
    // or the component unmounts. destroy(), NOT cancel(): scanic's cancel()
    // invokes the onCancel callback, which would route the wizard into its
    // retake flow on every unmount — including a legitimate confirm commit.
    // An outer onCleanup would only ever see the latest instance, so a re-run
    // (locale switch, image change) would stack a second editor — DOM,
    // listeners and ResizeObserver leak.
    onCleanup(() => {
      editorInstance.destroy()
      props.onEditorReady?.(null)
    })
  })

  return (
    <div class="flex flex-col gap-3">
      <div ref={containerRef} class="w-full" style={{ 'min-height': '300px' }} />
    </div>
  )
}