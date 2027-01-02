import { createEffect, createSignal, onCleanup, Show, type JSX } from 'solid-js'
import { useT } from '../../i18n'
import { useEditorState } from '../../models/editor-state'
import { exportPng, exportPdf, shareOrDownload, downloadBlobs, renderFinal } from '../export/exportDocument'
import { loadPdfOptions, savePdfOptions, type PdfOptions, type PdfPageSize } from '../export/pdfOptions'
import { Download, FileDown, Images, Share2 } from '../../components/icons'
import type { Side } from '../../models/types'

interface WizardFinalStepProps {
  /** Click a finished side's card → jump back into that side's editing (D2). */
  onEditSide: (side: Side) => void
  /** Back is missing → go capture it. */
  onAddBack: () => void
  /** Finish/close → start screen (state reset). */
  onFinish: () => void
}

const SIDE_LABEL: Record<Side, 'editor.front' | 'editor.back'> = {
  front: 'editor.front',
  back: 'editor.back',
}

const SIDE_FILE: Record<Side, string> = {
  front: 'dni-copia-anverso.png',
  back: 'dni-copia-reverso.png',
}

/** Thumbnail size (CSS px width); height follows the finished image's ratio. */
const THUMB_WIDTH = 480

/** docura's dropdown-menu item row (WizardDocumentStep menu styling). */
const MENU_ITEM_CLASS =
  'flex w-full items-center gap-2 rounded-xl px-3 py-2 text-sm hover:bg-[#f4f4f4] disabled:opacity-50 dark:hover:bg-black'

/** docura's icon-button shell: 40×40 outline square. */
const ICON_BTN_CLASS = 'btn btn-outline inline-flex h-10 w-10 items-center justify-center p-0'

/** docura's dropdown panel: rounded card pinned under its button. */
const MENU_CLASS =
  'absolute left-0 top-full z-20 mt-2 rounded-[16px] border border-[#e2e2e7] bg-white p-2 shadow-lg dark:border-[rgba(255,255,255,0.12)] dark:bg-[#16181a]'

/** Busy spinner shown inside an icon button while its action runs. */
const SPINNER_CLASS =
  'inline-block size-5 animate-spin rounded-full border-2 border-current border-t-transparent'

function SideCard(props: { side: Side; onEditSide: (side: Side) => void }) {
  const t = useT()
  const state = useEditorState()
  let thumbRef: HTMLCanvasElement | undefined

  // Render the finished image through the export pipeline (bars + watermark
  // included, spec §6) and scale it into the thumbnail. The effect reads
  // the side's state and hands renderFinal explicit inputs, so
  // bar/watermark edits re-render the thumbnail.
  createEffect(() => {
    const crop = state.corrected()[props.side]
    if (!thumbRef || !crop) return

    const canvas = thumbRef
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const final = renderFinal({
      image: crop.canvas,
      width: crop.width,
      height: crop.height,
      bars: state.bars()[props.side],
      watermark: state.watermark()[props.side],
      bw: state.bw()[props.side],
    })
    canvas.width = THUMB_WIDTH
    canvas.height = Math.max(1, Math.round((THUMB_WIDTH * final.height) / final.width))
    ctx.drawImage(final, 0, 0, canvas.width, canvas.height)
  })

  return (
    <button
      type="button"
      class="card flex w-full flex-col gap-3 border border-hairline-light bg-surface-soft p-4 text-left transition-colors hover:border-primary dark:border-hairline-dark dark:bg-surface-elevated"
      onClick={() => props.onEditSide(props.side)}
    >
      <span class="text-sm font-medium text-ink dark:text-on-dark">{t(SIDE_LABEL[props.side])}</span>
      <canvas
        ref={thumbRef}
        class="w-full rounded-lg border border-hairline-light dark:border-hairline-dark"
        aria-label={t(SIDE_LABEL[props.side])}
      />
      <span class="text-xs text-mute dark:text-on-dark-mute">{t('final.editSide')}</span>
    </button>
  )
}

/**
 * Final step (plan Task 15, spec §6 / D2–D3): a card per finished side with
 * its export-pipeline thumbnail; clicking jumps back into that side. Share
 * and per-side PNG downloads work with one or both sides; the combined PDF
 * still requires both. Busy/success/failure banners follow ExportPanel's
 * conventions (raw error messages are logged, never shown).
 *
 * Export/share actions live in docura's toolbar pattern (WizardDocumentStep):
 * two 40×40 icon buttons (Download / Share2) opening dropdown menus with the
 * same classes, ARIA and outside-pointerdown behavior as docura. Menu items
 * close the menu on click — unlike docura (which keeps it open to show a
 * progress counter) the busy spinner on the button plus the banners below
 * report the outcome here.
 *
 * Supersedes src/features/export/ExportPanel.tsx (deleted in Task 20).
 */
export function WizardFinalStep(props: WizardFinalStepProps): JSX.Element {
  const t = useT()
  const state = useEditorState()
  const [busy, setBusy] = createSignal<string | null>(null)
  const [done, setDone] = createSignal<string | null>(null)
  // Success and failure are distinct outcomes: failures render as an alert
  // banner (editor convention), never through the success message.
  const [failed, setFailed] = createSignal(false)
  // docura's toolbar menu state: which dropdown is open ('export' | 'share').
  const [menu, setMenu] = createSignal<'export' | 'share' | null>(null)
  // PDF size dialog (docura's pendingPdfAction): set when a PDF menu item
  // is clicked, cleared on confirm or cancel. Options persist on change.
  const [pdfOptions, setPdfOptionsState] = createSignal<PdfOptions>(loadPdfOptions())
  const [pendingPdfAction, setPendingPdfAction] = createSignal<'export' | 'share' | null>(null)

  function setPdfOptions(next: PdfOptions) {
    setPdfOptionsState(next)
    savePdfOptions(next)
  }

  let exportMenuRef: HTMLDivElement | undefined
  let shareMenuRef: HTMLDivElement | undefined
  let exportBtnRef: HTMLButtonElement | undefined
  let shareBtnRef: HTMLButtonElement | undefined

  const hasFront = () => state.corrected().front !== null
  const hasBack = () => state.corrected().back !== null
  const hasBoth = () => hasFront() && hasBack()

  function closeMenu(restoreFocus = true) {
    const open = menu()
    setMenu(null)
    if (!restoreFocus) return
    if (open === 'export') exportBtnRef?.focus()
    if (open === 'share') shareBtnRef?.focus()
  }

  // docura's menu dismissal: an outside pointerdown closes without stealing
  // focus; Escape closes and restores focus to the button that opened it.
  createEffect(() => {
    const open = menu()
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node
      const inExport = !!exportMenuRef?.contains(target) || !!exportBtnRef?.contains(target)
      const inShare = !!shareMenuRef?.contains(target) || !!shareBtnRef?.contains(target)
      if (!inExport && !inShare) closeMenu(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Consume the press: without preventDefault the native <dialog>
        // cancel event would also fire and arm the wizard's close-confirm
        // behind the menu (same mechanism ConfirmDialog uses, review I7).
        e.preventDefault()
        closeMenu(true)
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    onCleanup(() => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    })
  })

  async function handleExportPng(side: Side) {
    setBusy(side)
    setDone(null)
    setFailed(false)
    try {
      const blob = await exportPng(side)
      downloadBlobs([{ name: SIDE_FILE[side], blob }])
      setDone(t('export.saved'))
    } catch (err) {
      // Never pass raw error messages through t(): log them, show the key.
      console.error('Export failed:', err)
      setFailed(true)
    } finally {
      setBusy(null)
    }
  }

  function openPdfOptions(from: 'export' | 'share') {
    closeMenu(false)
    setPendingPdfAction(from)
  }

  function confirmPdfOptions() {
    const action = pendingPdfAction()
    setPendingPdfAction(null)
    if (!action) return
    void runPdfExport(action, pdfOptions())
  }

  /**
   * Combined-PDF flow, reachable from either menu. `from` selects which
   * icon button shows the busy spinner ('export' → Download, 'share' →
   * Share2) and whether to force a download or use Web Share.
   */
  async function runPdfExport(from: 'export' | 'share', options: PdfOptions) {
    setBusy(from)
    setDone(null)
    setFailed(false)
    try {
      // Independent renders: run them concurrently instead of serializing
      // two canvas paints (F-27). Promise.all rejects as a unit, so a
      // failed render still lands in the outer catch like before.
      const [front, back] = await Promise.all([exportPng('front'), exportPng('back')])
      try {
        const pdf = await exportPdf(front, back, options)
        if (from === 'export') {
          downloadBlobs([{ name: 'dni-copia.pdf', blob: pdf }])
          setDone(t('export.saved'))
        } else {
          const result = await shareOrDownload([{ name: 'dni-copia.pdf', blob: pdf }], {
            title: t('export.shareTitle'),
          })
          if (result !== 'cancelled') setDone(t('export.saved'))
        }
      } catch (err) {
        // PDF failure → PNG fallback (spec §10): never block the export.
        // Log the original failure so a PNG fallback stays distinguishable
        // from a PDF success in the only log available.
        console.error('PDF export failed, falling back to PNG:', err)
        const fallback = [
          { name: SIDE_FILE.front, blob: front },
          { name: SIDE_FILE.back, blob: back },
        ]
        if (from === 'export') {
          downloadBlobs(fallback)
          setDone(t('export.saved'))
        } else {
          // A dismissed share sheet here is a cancel like everywhere else.
          const result = await shareOrDownload(fallback, { title: t('export.shareTitle') })
          if (result !== 'cancelled') setDone(t('export.saved'))
        }
      }
    } catch (err) {
      // Never pass raw error messages through t(): log them, show the key.
      console.error('Export failed:', err)
      setFailed(true)
    } finally {
      setBusy(null)
    }
  }

  async function handleShare() {
    setBusy('share')
    setDone(null)
    setFailed(false)
    try {
      // Spec D3: share works with one OR both sides — only the sides that
      // exist are exported and shared.
      const blobs: { name: string; blob: Blob }[] = []
      if (hasFront()) blobs.push({ name: SIDE_FILE.front, blob: await exportPng('front') })
      if (hasBack()) blobs.push({ name: SIDE_FILE.back, blob: await exportPng('back') })
      const result = await shareOrDownload(blobs, { title: t('export.shareTitle') })
      if (result !== 'cancelled') setDone(t('export.saved'))
    } catch (err) {
      // Never pass raw error messages through t(): log them, show the key.
      console.error('Export failed:', err)
      setFailed(true)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div class="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <h2 class="text-lg font-semibold text-ink dark:text-on-dark">{t('final.title')}</h2>

      {/* docura toolbar: Export + Share icon buttons with dropdown menus. */}
      <div class="flex flex-wrap items-center gap-2">
        <div class="relative">
          <button
            ref={exportBtnRef}
            id="doc-export-btn"
            type="button"
            class={ICON_BTN_CLASS}
            aria-label={t('export.export')}
            title={t('export.export')}
            disabled={busy() !== null}
            aria-busy={busy() !== null}
            aria-haspopup="menu"
            aria-expanded={menu() === 'export'}
            aria-controls="export-menu"
            onClick={() => setMenu(menu() === 'export' ? null : 'export')}
          >
            <Show
              when={busy() !== null && busy() !== 'share'}
              fallback={<Download class="size-5" />}
            >
              <span class={SPINNER_CLASS} aria-hidden="true" />
            </Show>
          </button>
          <Show when={menu() === 'export'}>
            <div
              ref={exportMenuRef}
              id="export-menu"
              role="menu"
              aria-label={t('export.export')}
              class={`${MENU_CLASS} min-w-44`}
            >
              <button
                type="button"
                role="menuitem"
                disabled={busy() !== null}
                class={MENU_ITEM_CLASS}
                onClick={() => {
                  closeMenu(false)
                  void handleExportPng('front')
                }}
              >
                <Images class="size-4" />
                {t('export.pngFront')}
              </button>
              <Show when={hasBack()}>
                <button
                  type="button"
                  role="menuitem"
                  disabled={busy() !== null}
                  class={MENU_ITEM_CLASS}
                  onClick={() => {
                    closeMenu(false)
                    void handleExportPng('back')
                  }}
                >
                  <Images class="size-4" />
                  {t('export.pngBack')}
                </button>
              </Show>
              <button
                type="button"
                role="menuitem"
                disabled={busy() !== null || !hasBoth()}
                class={MENU_ITEM_CLASS}
                onClick={() => openPdfOptions('export')}
              >
                <FileDown class="size-4" />
                {t('export.pdf')}
              </button>
            </div>
          </Show>
        </div>
        <div class="relative">
          <button
            ref={shareBtnRef}
            id="doc-share-btn"
            type="button"
            class={ICON_BTN_CLASS}
            aria-label={t('export.share')}
            title={t('export.share')}
            disabled={busy() !== null}
            aria-busy={busy() !== null}
            aria-haspopup="menu"
            aria-expanded={menu() === 'share'}
            aria-controls="share-menu"
            onClick={() => setMenu(menu() === 'share' ? null : 'share')}
          >
            <Show when={busy() === 'share'} fallback={<Share2 class="size-5" />}>
              <span class={SPINNER_CLASS} aria-hidden="true" />
            </Show>
          </button>
          <Show when={menu() === 'share'}>
            <div
              ref={shareMenuRef}
              id="share-menu"
              role="menu"
              aria-label={t('export.share')}
              class={`${MENU_CLASS} min-w-52`}
            >
              <p class="px-3 py-2 text-xs font-medium text-[#505a63] dark:text-[rgba(255,255,255,0.72)]">
                {t('export.chooseFormat')}
              </p>
              <button
                type="button"
                role="menuitem"
                disabled={busy() !== null}
                class={MENU_ITEM_CLASS}
                onClick={() => {
                  closeMenu(false)
                  void handleShare()
                }}
              >
                <Images class="size-4" />
                {t('export.shareImages')}
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={busy() !== null || !hasBoth()}
                class={MENU_ITEM_CLASS}
                onClick={() => openPdfOptions('share')}
              >
                <FileDown class="size-4" />
                {t('export.sharePdf')}
              </button>
            </div>
          </Show>
        </div>
      </div>

      <Show when={busy() !== null}>
        <div class="alert alert-info" role="status">
          {t('editor.processing')}
        </div>
      </Show>

      <Show when={done() !== null}>
        <div class="alert alert-success" role="status">
          {done()}
        </div>
      </Show>

      <Show when={failed()}>
        <div class="alert alert-error justify-between" role="alert">
          <span class="text-sm">{t('error.generic')}</span>
          <button type="button" class="btn btn-ghost btn-sm" onClick={() => setFailed(false)}>
            {t('editor.dismissError')}
          </button>
        </div>
      </Show>

      {/* Finished sides */}
      <div class="grid gap-4 sm:grid-cols-2">
        <Show when={hasFront()}>
          <SideCard side="front" onEditSide={props.onEditSide} />
        </Show>
        <Show when={hasBack()}>
          <SideCard side="back" onEditSide={props.onEditSide} />
        </Show>
        <Show when={!hasBack() && hasFront()}>
          <button
            type="button"
            class="card flex min-h-[120px] w-full items-center justify-center gap-2 border border-dashed border-hairline-light p-4 text-sm font-medium text-mute transition-colors hover:border-primary hover:text-ink dark:border-hairline-dark dark:text-on-dark-mute dark:hover:text-on-dark"
            onClick={props.onAddBack}
          >
            {t('final.addBack')}
          </button>
        </Show>
      </div>

      <button type="button" class="btn btn-soft w-full" onClick={props.onFinish}>
        {t('wizard.finish')}
      </button>

      {/* PDF size dialog: second popup after a PDF menu item, like docura. */}
      <Show when={pendingPdfAction() !== null}>
        <div
          class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          tabIndex={-1}
          onClick={(e) => {
            if (e.target === e.currentTarget) setPendingPdfAction(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setPendingPdfAction(null)
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('export.options')}
            class="w-full max-w-md rounded-[20px] border border-[#e2e2e7] bg-white p-5 shadow-2xl dark:border-[rgba(255,255,255,0.12)] dark:bg-[#16181a]"
          >
            <h2 class="text-base font-semibold text-[#191c1f] dark:text-white">{t('export.options')}</h2>
            <div class="mt-4 grid gap-3 sm:grid-cols-2">
              <label class="block text-sm">
                <span class="mb-1 block text-[#505a63] dark:text-[rgba(255,255,255,0.72)]">{t('export.pageSize')}</span>
                <select
                  class="w-full rounded-xl border border-[#e2e2e7] bg-white px-3 py-2 text-sm dark:border-[rgba(255,255,255,0.12)] dark:bg-[#16181a] dark:text-white"
                  value={pdfOptions().pageSize}
                  onChange={(e) => setPdfOptions({ ...pdfOptions(), pageSize: e.currentTarget.value as PdfPageSize })}
                >
                  <option value="a4">A4</option>
                  <option value="letter">Letter</option>
                  <option value="fit">{t('export.fit')}</option>
                </select>
              </label>
              <label class="block text-sm">
                <span class="mb-1 block text-[#505a63] dark:text-[rgba(255,255,255,0.72)]">{t('export.orientation')}</span>
                <select
                  class="w-full rounded-xl border border-[#e2e2e7] bg-white px-3 py-2 text-sm dark:border-[rgba(255,255,255,0.12)] dark:bg-[#16181a] dark:text-white"
                  value={pdfOptions().orientation}
                  onChange={(e) =>
                    setPdfOptions({ ...pdfOptions(), orientation: e.currentTarget.value as PdfOptions['orientation'] })
                  }
                >
                  <option value="portrait">{t('export.portrait')}</option>
                  <option value="landscape">{t('export.landscape')}</option>
                </select>
              </label>
              <label class="block text-sm">
                <span class="mb-1 block text-[#505a63] dark:text-[rgba(255,255,255,0.72)]">{t('export.margin')}</span>
                <input
                  type="number"
                  min="0"
                  max="50"
                  step="1"
                  class="w-full rounded-xl border border-[#e2e2e7] bg-white px-3 py-2 text-sm dark:border-[rgba(255,255,255,0.12)] dark:bg-[#16181a] dark:text-white"
                  value={pdfOptions().marginMm}
                  onInput={(e) => setPdfOptions({ ...pdfOptions(), marginMm: Math.min(50, Math.max(0, Number(e.currentTarget.value || 0))) })}
                />
              </label>
            </div>
            <p class="mt-3 text-xs text-[#505a63] dark:text-[rgba(255,255,255,0.72)]">
              {t('export.filename')}: dni-copia.pdf
            </p>
            <div class="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" class="btn btn-outline" onClick={() => setPendingPdfAction(null)}>
                {t('nav.close')}
              </button>
              <button type="button" class="btn btn-primary" onClick={confirmPdfOptions}>
                {pendingPdfAction() === 'share' ? t('export.sharePdf') : t('export.pdf')}
              </button>
            </div>
          </div>
        </div>
      </Show>
    </div>
  )
}