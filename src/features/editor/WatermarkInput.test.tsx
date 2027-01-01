import { describe, expect, it, vi } from 'vitest'
import { render } from '@solidjs/testing-library'
import { WatermarkInput } from './WatermarkInput'
import { WATERMARK_FONT_MIN, WATERMARK_FONT_MAX } from '../../models/constants'

describe('WatermarkInput', () => {
  it('emits onChange with the typed text', () => {
    const onChange = vi.fn()
    const { container } = render(() => (
      <WatermarkInput value="" onChange={onChange} />
    ))
    const input = container.querySelector('input') as HTMLInputElement
    input.value = 'KOPIA'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    expect(onChange).toHaveBeenCalledWith('KOPIA')
  })

  it('renders A- and A+ buttons wired to the bump callbacks', () => {
    const onBump = vi.fn()
    const { container } = render(() => (
      <WatermarkInput value="" onChange={() => {}} onFontSizeBump={onBump} />
    ))
    const buttons = container.querySelectorAll('button')
    expect(buttons).toHaveLength(2)
    buttons[0].click()
    buttons[1].click()
    expect(onBump).toHaveBeenNthCalledWith(1, -1)
    expect(onBump).toHaveBeenNthCalledWith(2, 1)
  })

  it('disables A- at the font-size floor', () => {
    const { container } = render(() => (
      <WatermarkInput
        value=""
        onChange={() => {}}
        onFontSizeBump={() => {}}
        fontSize={WATERMARK_FONT_MIN}
      />
    ))
    const [minus] = container.querySelectorAll('button')
    expect((minus as HTMLButtonElement).disabled).toBe(true)
  })

  it('disables A+ at the font-size ceiling', () => {
    const { container } = render(() => (
      <WatermarkInput
        value=""
        onChange={() => {}}
        onFontSizeBump={() => {}}
        fontSize={WATERMARK_FONT_MAX}
      />
    ))
    const [, plus] = container.querySelectorAll('button')
    expect((plus as HTMLButtonElement).disabled).toBe(true)
  })

  it('enables both buttons at a mid-range font size', () => {
    const { container } = render(() => (
      <WatermarkInput
        value=""
        onChange={() => {}}
        onFontSizeBump={() => {}}
        fontSize={0.05}
      />
    ))
    const [minus, plus] = container.querySelectorAll('button')
    expect((minus as HTMLButtonElement).disabled).toBe(false)
    expect((plus as HTMLButtonElement).disabled).toBe(false)
  })
})