/**
 * SHA-256 pins for the PaddleOCR.js model tars, verified per-member.
 *
 * Each tar contains `{model}_onnx_infer/inference.onnx` and
 * `{model}_onnx_infer/inference.yml`. The flat Hugging Face files
 * (`inference.onnx`, `inference.yml`) are byte-identical to the tar members
 * (verified during spec finalization), so one pin table covers both sources.
 *
 * Verification is per-member, not per-tar (spec pushback ruling): a tar whose
 * members all match the pins is accepted even if the tar container bytes
 * differ (re-packing changes the tar digest but not the model).
 */
export const MODEL_PINS: Record<string, Record<string, string>> = {
  'PP-OCRv6_tiny_det': {
    'inference.onnx': '193bab7a04fca699a6c82e6abb5b81bdb28177f0abd4062552b04908dafb19f8',
    'inference.yml': '3ac018be6f97499a08faa3bbdeb33640968d9307f6736d152902747a9f259593',
  },
  'PP-OCRv6_tiny_rec': {
    'inference.onnx': '9ef676d6ed3c88256a2d92c640c44f25b0c40947e111b14b8be8f594091563e6',
    'inference.yml': '66170210bad538e83fff3c4a3867e547d6bf20b50d64b20347c4b913f3034ea1',
  },
  'PP-OCRv6_small_det': {
    'inference.onnx': 'd73e0058b7a8086bbd57f3d10b8bcd4ff95363f67e06e2762b5e814fe9c9410e',
    'inference.yml': '193f435274bf9f0b5f71a929bbfbcf148282df7e633b34e7c373e8f44741b516',
  },
  'PP-OCRv6_small_rec': {
    'inference.onnx': '5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634',
    'inference.yml': 'ab078671bb49f06228eadccd34f1bb501e157f7a047095ffb943ba81512c77d1',
  },
}

export const TINY_MODELS = ['PP-OCRv6_tiny_det', 'PP-OCRv6_tiny_rec'] as const
export const SMALL_MODELS = ['PP-OCRv6_small_det', 'PP-OCRv6_small_rec'] as const

/** The single Baidu BOS host the app fetches model bytes from (pinned). */
export const BOS_ORIGIN = 'https://paddle-model-ecology.bj.bcebos.com'
const BOS_BASE = `${BOS_ORIGIN}/paddlex/official_inference_model/paddle3.0.0`

/** Primary source: the official PaddleX tar on Baidu BOS. */
export function bosUrl(model: string): string {
  return `${BOS_BASE}/${model}_onnx_infer.tar`
}

/** Fallback source: the flat member file on Hugging Face (307 → LFS cache). */
export function hfUrl(model: string, member: string): string {
  return `https://huggingface.co/PaddlePaddle/${model}_onnx/resolve/main/${member}`
}