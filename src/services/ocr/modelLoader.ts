import { MODEL_PINS, bosUrl, hfUrl } from './modelPins'

const CACHE_NAME = 'dni-protect-models-v1'

export async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Parse an uncompressed (USTAR) tar into a map of member path → bytes.
 * Skips padding and the two-block end-of-archive marker. Checksums are not
 * verified here — member SHA-256 pins are the stronger guarantee.
 */
export function extractTarMembers(tar: Uint8Array): Map<string, Uint8Array> {
  const members = new Map<string, Uint8Array>()
  const decoder = new TextDecoder('utf-8')
  let offset = 0
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512)
    // End-of-archive: a zeroed block.
    if (header.every((b) => b === 0)) break
    const nameBytes = header.subarray(0, 100)
    const name = decoder.decode(nameBytes).replace(/\0.*$/, '')
    if (!name) break
    const sizeField = decoder.decode(header.subarray(124, 136)).replace(/\0.*$/, '').trim()
    const size = parseInt(sizeField, 8)
    if (Number.isNaN(size)) break
    const dataStart = offset + 512
    const dataEnd = dataStart + size
    if (dataEnd > tar.length) break
    members.set(name, tar.slice(dataStart, dataEnd))
    // Advance past data + 512-byte padding.
    offset = dataStart + Math.ceil(size / 512) * 512
  }
  return members
}

/**
 * Verify a set of tar members against a pin map keyed by member filename
 * (`inference.onnx`, `inference.yml`). Member paths in the tar look like
 * `{model}_onnx_infer/inference.onnx`; we match on the basename.
 * Throws on any digest mismatch or missing member — integrity failure is a
 * hard error (spec: no silent fallback).
 */
export async function verifyMembers(
  members: Map<string, Uint8Array>,
  pins: Record<string, string>,
): Promise<void> {
  for (const [file, expected] of Object.entries(pins)) {
    const entry = [...members.entries()].find(
      ([path]) => path.endsWith(`/${file}`) || path === file,
    )
    if (!entry) {
      throw new Error(`Model integrity check failed: missing member ${file}`)
    }
    const actual = await sha256(entry[1])
    if (actual !== expected) {
      throw new Error(`Model integrity check failed for ${file}`)
    }
  }
}

async function openCache(): Promise<Cache | null> {
  if (typeof caches === 'undefined') return null
  try {
    return await caches.open(CACHE_NAME)
  } catch {
    return null
  }
}

/**
 * Read a response body to bytes, reporting received/total as a 0..1
 * fraction when the server sent a content-length. Falls back to a plain
 * arrayBuffer read when there is no readable stream (e.g. mocked
 * responses in tests). Progress is best-effort: a missing length simply
 * means no intermediate reports, never a failed load.
 */
export async function readResponseBytes(
  res: Response,
  onProgress?: (fraction: number) => void,
): Promise<Uint8Array> {
  const reader = res.body?.getReader()
  if (!reader) return new Uint8Array(await res.arrayBuffer())
  const total = Number(res.headers.get('content-length'))
  const chunks: Uint8Array[] = []
  let received = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (value) {
      chunks.push(value)
      received += value.byteLength
      if (total > 0) onProgress?.(Math.min(1, received / total))
    }
  }
  const bytes = new Uint8Array(received)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

/**
 * Fetch and verify one model tar. Tries the Baidu BOS primary first; on a
 * network failure falls back to the flat Hugging Face members. Every path
 * verifies member digests against MODEL_PINS before returning. Verified bytes
 * are stored in Cache Storage for offline reuse. `onProgress` reports the
 * 0..1 fraction of the asset actually fetched (1 once verified).
 */
export async function loadVerifiedTar(
  model: string,
  onProgress?: (fraction: number) => void,
): Promise<Uint8Array> {
  const pins = MODEL_PINS[model]
  if (!pins) throw new Error(`Unknown model: ${model}`)

  const cache = await openCache()
  if (cache) {
    const cached = await cache.match(bosUrl(model))
    if (cached) {
      try {
        const bytes = new Uint8Array(await cached.arrayBuffer())
        const members = extractTarMembers(bytes)
        await verifyMembers(members, pins)
        onProgress?.(1)
        return bytes
      } catch {
        // A cached entry that no longer verifies must not brick later
        // loads: drop it and fall through to a fresh fetch, which is
        // verified the same way before use.
        try {
          await cache.delete(bosUrl(model))
        } catch {
          /* eviction is best-effort; the fresh fetch is still verified */
        }
      }
    }
  }

  let bytes: Uint8Array | null = null
  try {
    const res = await fetch(bosUrl(model))
    if (res.ok) bytes = await readResponseBytes(res, onProgress)
  } catch {
    bytes = null
  }

  if (bytes) {
    const members = extractTarMembers(bytes)
    await verifyMembers(members, pins)
    onProgress?.(1)
  } else {
    // HF fallback: fetch each flat member and rebuild a tar-like container.
    // The SDK consumes the tar structure, so re-pack verified members into one.
    const files = Object.keys(pins)
    const memberBytes: Array<[string, Uint8Array]> = []
    for (const [index, file] of files.entries()) {
      const res = await fetch(hfUrl(model, file))
      if (!res.ok) throw new Error(`Model download failed for ${model}/${file}`)
      const buf = new Uint8Array(await res.arrayBuffer())
      const actual = await sha256(buf)
      if (actual !== pins[file]) {
        throw new Error(`Model integrity check failed for ${model}/${file}`)
      }
      memberBytes.push([`${model}_onnx_infer/${file}`, buf])
      onProgress?.((index + 1) / files.length)
    }
    bytes = packTar(memberBytes)
  }

  if (cache) {
    try {
      await cache.put(bosUrl(model), new Response(bytes as unknown as BodyInit))
    } catch {
      /* caching is best-effort */
    }
  }
  return bytes
}

/** Minimal tar packer (USTAR, no compression) — inverse of extractTarMembers. */
function packTar(files: Array<[string, Uint8Array]>): Uint8Array {
  const encoder = new TextEncoder()
  const blocks: Uint8Array[] = []
  for (const [name, content] of files) {
    const header = new Uint8Array(512)
    encoder.encodeInto(name, header)
    const sizeStr = content.length.toString(8).padStart(11, '0') + '\0'
    encoder.encodeInto(sizeStr, header.subarray(124, 136))
    header[156] = '0'.charCodeAt(0)
    for (let i = 0; i < 512; i++) header[i + 148] = ' '.charCodeAt(0)
    let sum = 0
    for (let i = 0; i < 512; i++) sum += header[i]
    const sumStr = sum.toString(8).padStart(6, '0') + '\0 '
    encoder.encodeInto(sumStr, header.subarray(148, 156))
    const data = new Uint8Array(Math.ceil(content.length / 512) * 512)
    data.set(content)
    blocks.push(header, data)
  }
  blocks.push(new Uint8Array(1024))
  const total = blocks.reduce((acc, b) => acc + b.length, 0)
  const tar = new Uint8Array(total)
  let offset = 0
  for (const b of blocks) {
    tar.set(b, offset)
    offset += b.length
  }
  return tar
}

/** Blob URL for a verified tar, for passing to the OCR SDK's asset override. */
export function tarBlobUrl(tar: Uint8Array): string {
  return URL.createObjectURL(new Blob([tar as unknown as BlobPart], { type: 'application/octet-stream' }))
}