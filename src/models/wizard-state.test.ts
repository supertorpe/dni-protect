import { describe, it, expect } from 'vitest'
import {
  createWizardState,
  next,
  chooseFrontOnly,
  addBack,
  editSideFromFinal,
  backAction,
  stepIndex,
  stepTotal,
  nextLabelKey,
  type WizardState,
} from './wizard-state'

describe('wizard-state', () => {
  describe('initial state and pills', () => {
    it('starts at front capture with nothing done', () => {
      const s = createWizardState()
      expect(s).toEqual({
        side: 'front',
        step: 'capture',
        frontDone: false,
        backDone: false,
        frontOnly: false,
        editFromFinal: false,
      })
    })

    it('stepIndex maps each step to its pill position', () => {
      const base = createWizardState()
      expect(stepIndex({ ...base, step: 'capture' })).toBe(0)
      expect(stepIndex({ ...base, step: 'detect' })).toBe(1)
      expect(stepIndex({ ...base, step: 'obfuscate' })).toBe(2)
      expect(stepIndex({ ...base, step: 'final' })).toBe(3)
    })

    it('stepTotal is 4 at every step (the pill row always shows all 4)', () => {
      const base = createWizardState()
      expect(stepTotal({ ...base, step: 'capture' })).toBe(4)
      expect(stepTotal({ ...base, step: 'detect' })).toBe(4)
      expect(stepTotal({ ...base, step: 'obfuscate' })).toBe(4)
      expect(stepTotal({ ...base, step: 'final' })).toBe(4)
    })
  })

  describe('forward flow', () => {
    it('capture → detect → obfuscate stays on the front side', () => {
      let s = createWizardState()
      s = next(s)
      expect(s).toMatchObject({ side: 'front', step: 'detect' })
      s = next(s)
      expect(s).toMatchObject({ side: 'front', step: 'obfuscate' })
    })

    it('next from front-obfuscate (back not done) moves to back capture', () => {
      const s: WizardState = { ...createWizardState(), step: 'obfuscate', frontDone: true }
      const n = next(s)
      expect(n).toMatchObject({ side: 'back', step: 'capture', frontDone: true })
    })

    it('next from back-obfuscate moves to final', () => {
      const s: WizardState = { ...createWizardState(), side: 'back', step: 'obfuscate', frontDone: true, backDone: true }
      const n = next(s)
      expect(n).toMatchObject({ step: 'final', editFromFinal: false })
    })

    it('next from final is a no-op', () => {
      const s: WizardState = { ...createWizardState(), step: 'final', frontDone: true }
      expect(next(s)).toEqual(s)
    })
  })

  describe('front-only path', () => {
    it('chooseFrontOnly jumps to final and sets frontOnly', () => {
      const s: WizardState = { ...createWizardState(), step: 'obfuscate', frontDone: true }
      const n = chooseFrontOnly(s)
      expect(n).toMatchObject({ step: 'final', frontOnly: true })
    })

    it('next from front-obfuscate with frontOnly already set goes to final', () => {
      const s: WizardState = { ...createWizardState(), step: 'obfuscate', frontDone: true, frontOnly: true }
      expect(next(s)).toMatchObject({ step: 'final' })
    })
  })

  describe('edit jump round-trip (Review Focus 1)', () => {
    const finalState: WizardState = { ...createWizardState(), step: 'final', frontDone: true, backDone: true }

    it('editSideFromFinal enters the side obfuscate step with the origin flag set', () => {
      const n = editSideFromFinal(finalState, 'back')
      expect(n).toMatchObject({ side: 'back', step: 'obfuscate', editFromFinal: true })
    })

    it('back from the jumped-to obfuscate returns to final, clearing the flag', () => {
      const jumped = editSideFromFinal(finalState, 'back')
      const back = backAction(jumped)
      expect(back).not.toBe('close')
      expect(back).toMatchObject({ step: 'final', editFromFinal: false })
      // NOT the linear previous step (front detect / back detect):
      expect(back).not.toMatchObject({ step: 'detect' })
    })

    it('edit jump works for the front side too', () => {
      const jumped = editSideFromFinal(finalState, 'front')
      expect(jumped).toMatchObject({ side: 'front', step: 'obfuscate', editFromFinal: true })
      expect(backAction(jumped)).toMatchObject({ step: 'final', editFromFinal: false })
    })

    it('forward next from the jumped-to obfuscate clears the flag', () => {
      const jumped = editSideFromFinal(finalState, 'front')
      const n = next(jumped)
      expect(n).toMatchObject({ step: 'final', editFromFinal: false })
    })

    it('back without the jump flag stays linear (obfuscate → detect)', () => {
      const s: WizardState = { ...createWizardState(), side: 'back', step: 'obfuscate', frontDone: true }
      expect(backAction(s)).toMatchObject({ side: 'back', step: 'detect' })
    })
  })

  describe('back-done-then-walk-back (Review Focus 2)', () => {
    it('front-obfuscate with back done: label nextToFinal and next → final', () => {
      const s: WizardState = { ...createWizardState(), step: 'obfuscate', frontDone: true, backDone: true }
      expect(nextLabelKey(s)).toBe('wizard.nextToFinal')
      expect(next(s)).toMatchObject({ step: 'final' })
    })

    it('front-obfuscate without back done: merged next label and next → back capture', () => {
      const s: WizardState = { ...createWizardState(), step: 'obfuscate', frontDone: true }
      expect(nextLabelKey(s)).toBe('wizard.next')
      expect(next(s)).toMatchObject({ side: 'back', step: 'capture' })
    })

    it('back-obfuscate always labels nextToFinal', () => {
      const s: WizardState = { ...createWizardState(), side: 'back', step: 'obfuscate', frontDone: true }
      expect(nextLabelKey(s)).toBe('wizard.nextToFinal')
    })

    it('capture, detect and final have no footer Next label', () => {
      const base = createWizardState()
      expect(nextLabelKey({ ...base, step: 'capture' })).toBeNull()
      expect(nextLabelKey({ ...base, step: 'detect' })).toBeNull()
      expect(nextLabelKey({ ...base, step: 'final' })).toBeNull()
    })
  })

  describe('back navigation', () => {
    it('back from front capture closes', () => {
      expect(backAction(createWizardState())).toBe('close')
    })

    it('back from back capture returns to front obfuscate', () => {
      const s: WizardState = { ...createWizardState(), side: 'back', step: 'capture', frontDone: true }
      expect(backAction(s)).toMatchObject({ side: 'front', step: 'obfuscate' })
    })

    it('back from detect returns to the same side capture', () => {
      const s: WizardState = { ...createWizardState(), step: 'detect' }
      expect(backAction(s)).toMatchObject({ side: 'front', step: 'capture' })
      const b: WizardState = { ...createWizardState(), side: 'back', step: 'detect', frontDone: true }
      expect(backAction(b)).toMatchObject({ side: 'back', step: 'capture' })
    })

    it('back from obfuscate returns to the same side detect', () => {
      const s: WizardState = { ...createWizardState(), step: 'obfuscate', frontDone: true }
      expect(backAction(s)).toMatchObject({ side: 'front', step: 'detect' })
    })

    it('back from final (both sides done) returns to back obfuscate', () => {
      const s: WizardState = { ...createWizardState(), step: 'final', frontDone: true, backDone: true }
      expect(backAction(s)).toMatchObject({ side: 'back', step: 'obfuscate' })
    })

    it('back from final (front-only) returns to front obfuscate', () => {
      const s: WizardState = { ...createWizardState(), step: 'final', frontDone: true, frontOnly: true }
      expect(backAction(s)).toMatchObject({ side: 'front', step: 'obfuscate' })
    })
  })

  describe('addBack', () => {
    it('clears frontOnly, moves to back capture', () => {
      let s = { ...createWizardState(), frontDone: true }
      s = chooseFrontOnly(s)
      const n = addBack(s)
      expect(n).toMatchObject({ side: 'back', step: 'capture', frontOnly: false })
    })
  })
})