import { Show, createEffect, createSignal, onMount } from 'solid-js'
import { useEditorState, wizardReset } from './models/editor-state'
import { applyDocumentLocale } from './i18n'
import { Home } from './features/home/Home'
import { WizardModal } from './features/wizard/WizardModal'
import { Layout } from './components/Layout'
import PwaPrompts from './components/PwaPrompts'
import { warmOcr } from './services/ocr/ocr.service'
import { warmupDetection } from './services/document-detection.service'

export default function App() {
  const state = useEditorState()
  const [wizardOpen, setWizardOpen] = createSignal(false)

  // Reactive (F-01): <html lang> follows locale changes, not just mount.
  createEffect(() => {
    applyDocumentLocale()
  })

  // Prefetch heavy OCR/detection bundles and models in the background so
  // step 2/3 don't pay the download cost on first navigation.
  onMount(() => {
    const warm = () => {
      void warmupDetection().catch(() => {})
      warmOcr(state.settings().highAccuracy)
    }
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(warm, { timeout: 2000 })
    } else {
      setTimeout(warm, 500)
    }
  })

  return (
    <>
      <PwaPrompts />
      <Layout>
        <Home onStart={() => setWizardOpen(true)} />
      </Layout>

      <Show when={wizardOpen()}>
        <WizardModal
          onClose={() => {
            // Closing discards the session: fresh machine + cleared domain
            // (epoch bump invalidates any in-flight detection — F-17).
            wizardReset()
            setWizardOpen(false)
          }}
          wizard={state.wizard}
          wizardGo={state.wizardGo}
          wizardBack={state.wizardBack}
          wizardChooseFrontOnly={state.wizardChooseFrontOnly}
          wizardAddBack={state.wizardAddBack}
          wizardEditSideFromFinal={state.wizardEditSideFromFinal}
          wizardRetake={state.wizardRetake}
        />
      </Show>
    </>
  )
}