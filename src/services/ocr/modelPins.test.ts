import { describe, expect, it } from 'vitest'
import {
  MODEL_PINS,
  SMALL_MODELS,
  TINY_MODELS,
  bosUrl,
  hfUrl,
} from './modelPins'

const HEX64 = /^[0-9a-f]{64}$/

describe('MODEL_PINS', () => {
  it('pins both members for every tiny and small model', () => {
    for (const model of [...TINY_MODELS, ...SMALL_MODELS]) {
      const pins = MODEL_PINS[model]
      expect(pins, `${model} missing`).toBeDefined()
      expect(Object.keys(pins).sort()).toEqual(['inference.onnx', 'inference.yml'])
    }
  })

  it('every digest is a 64-char lowercase hex string', () => {
    for (const [model, members] of Object.entries(MODEL_PINS)) {
      for (const [file, digest] of Object.entries(members)) {
        expect(digest, `${model}/${file}`).toMatch(HEX64)
      }
    }
  })

  it('has no extra models beyond tiny+small', () => {
    expect(Object.keys(MODEL_PINS).sort()).toEqual([...TINY_MODELS, ...SMALL_MODELS].sort())
  })
})

describe('model URLs', () => {
  it('builds the Baidu BOS tar URL', () => {
    expect(bosUrl('PP-OCRv6_tiny_det')).toBe(
      'https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/PP-OCRv6_tiny_det_onnx_infer.tar',
    )
  })

  it('builds the Hugging Face member URL', () => {
    expect(hfUrl('PP-OCRv6_tiny_det', 'inference.yml')).toBe(
      'https://huggingface.co/PaddlePaddle/PP-OCRv6_tiny_det_onnx/resolve/main/inference.yml',
    )
  })
})