import type { Side } from './types'

/**
 * Pure wizard navigation machine (spec §4/§6, docura wizardState.ts style).
 *
 * Linear pass sequence:
 *   f-capture, f-detect, f-obfuscate, [b-capture, b-detect, b-obfuscate], final
 * The back pass exists unless the user turned the Reverso switch OFF on
 * front-obfuscate (frontOnly) — and re-appears if they later add the back
 * side (addBack clears frontOnly).
 *
 * The machine is deliberately free of Solid imports: every function below is
 * pure and unit-testable without a DOM.
 */

export type WizardStep = 'capture' | 'detect' | 'obfuscate' | 'final'

export interface WizardState {
  side: Side
  step: WizardStep
  /** The front side has a committed corrected crop. */
  frontDone: boolean
  /** The back side has a committed corrected crop. */
  backDone: boolean
  /** The user chose to finish with the front side only. */
  frontOnly: boolean
  /**
   * The obfuscate step was entered by jumping from Final (D2 edit jump —
   * docura's mode:'edit-page' equivalent). While set, Back from obfuscate
   * returns to Final instead of the linear previous step; any forward action
   * clears it (pushback finding 1).
   */
  editFromFinal: boolean
}

export function createWizardState(): WizardState {
  return {
    side: 'front',
    step: 'capture',
    frontDone: false,
    backDone: false,
    frontOnly: false,
    editFromFinal: false,
  }
}

export function next(state: WizardState): WizardState {
  switch (state.step) {
    case 'capture':
      return { ...state, step: 'detect', editFromFinal: false }
    case 'detect':
      return { ...state, step: 'obfuscate', editFromFinal: false }
    case 'obfuscate':
      // Front pass with the back still pending: continue into the back pass.
      // Otherwise (back pass, or back already done) the flow is complete.
      if (state.side === 'front' && !state.backDone && !state.frontOnly) {
        return { ...state, side: 'back', step: 'capture', editFromFinal: false }
      }
      return { ...state, step: 'final', editFromFinal: false }
    case 'final':
      return state
  }
}

/** Reverso switch OFF (D3): jump straight to the final step. */
export function chooseFrontOnly(state: WizardState): WizardState {
  return { ...state, step: 'final', frontOnly: true, editFromFinal: false }
}

/** "Añadir reverso" from the final step: enter the back pass. */
export function addBack(state: WizardState): WizardState {
  return { ...state, side: 'back', step: 'capture', frontOnly: false, editFromFinal: false }
}

/** D2 edit jump: from Final into a side's obfuscate step. */
export function editSideFromFinal(state: WizardState, side: Side): WizardState {
  return { ...state, side, step: 'obfuscate', editFromFinal: true }
}

/**
 * Back action (pass-aware): 'close' when the flow would leave the wizard,
 * otherwise the previous state in the pass sequence. The edit-jump origin
 * flag wins over linearity (pushback finding 1).
 */
export function backAction(state: WizardState): 'close' | WizardState {
  if (state.editFromFinal && state.step === 'obfuscate') {
    return { ...state, step: 'final', editFromFinal: false }
  }
  switch (state.step) {
    case 'capture':
      // Front capture is the flow's first position: Back closes the wizard.
      if (state.side === 'front') return 'close'
      return { ...state, side: 'front', step: 'obfuscate', editFromFinal: false }
    case 'detect':
      return { ...state, step: 'capture', editFromFinal: false }
    case 'obfuscate':
      return { ...state, step: 'detect', editFromFinal: false }
    case 'final':
      // Linear back out of Final: the last obfuscate step of the flow.
      if (state.backDone) return { ...state, side: 'back', step: 'obfuscate', editFromFinal: false }
      return { ...state, side: 'front', step: 'obfuscate', editFromFinal: false }
  }
}

/** Pill position (0-based) of the current step. */
export function stepIndex(state: WizardState): number {
  switch (state.step) {
    case 'capture':
      return 0
    case 'detect':
      return 1
    case 'obfuscate':
      return 2
    case 'final':
      return 3
  }
}

/**
 * Total pills: always 4. The header pill row renders all STEP_KEYS (capture,
 * detect, obfuscate, final) at every step — the "Paso X de Y" counter must
 * agree with the pills shown, not with the per-side subsequence.
 */
export function stepTotal(_state: WizardState): number {
  return 4
}

/**
 * Footer primary label key, derived from STATE, not from the side alone
 * (pushback finding 2): front-obfuscate with the back already done must not
 * offer the back pass. The front-pending branch reuses the shared
 * "Siguiente" label (wizard.next) — the step's Reverso switch decides
 * whether it routes into the back pass or finishes front-only.
 * null = the step renders no footer Next.
 */
export function nextLabelKey(state: WizardState): string | null {
  if (state.step !== 'obfuscate') return null
  if (state.side === 'front' && !state.backDone && !state.frontOnly) {
    return 'wizard.next'
  }
  return 'wizard.nextToFinal'
}