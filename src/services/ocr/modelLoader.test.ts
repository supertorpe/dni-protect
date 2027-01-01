import { afterEach, describe, expect, it, vi } from 'vitest'
import { extractTarMembers, loadVerifiedTar, readResponseBytes, sha256, verifyMembers } from './modelLoader'
import { bosUrl, hfUrl } from './modelPins'

const encoder = new TextEncoder()

/** Build a minimal uncompressed tar (USTAR, no prefix) in memory. */
function buildTar(files: Array<{ name: string; content: Uint8Array }>): Uint8Array {
  const blocks: Uint8Array[] = []
  for (const file of files) {
    const header = new Uint8Array(512)
    encoder.encodeInto(file.name, header)
    // size at offset 124, 12 bytes, octal, NUL/space terminated
    const sizeStr = file.content.length.toString(8).padStart(11, '0') + '\0'
    encoder.encodeInto(sizeStr, header.subarray(124, 136))
    header[156] = '0'.charCodeAt(0) // regular file
    // checksum: sum of all header bytes with checksum field treated as spaces
    for (let i = 0; i < 512; i++) header[i + 148] = ' '.charCodeAt(0)
    let sum = 0
    for (let i = 0; i < 512; i++) sum += header[i]
    const sumStr = sum.toString(8).padStart(6, '0') + '\0 '
    encoder.encodeInto(sumStr, header.subarray(148, 156))

    const data = new Uint8Array(Math.ceil(file.content.length / 512) * 512)
    data.set(file.content)

    blocks.push(header, data)
  }
  blocks.push(new Uint8Array(1024)) // end-of-archive: two zero blocks
  const total = blocks.reduce((acc, b) => acc + b.length, 0)
  const tar = new Uint8Array(total)
  let offset = 0
  for (const b of blocks) {
    tar.set(b, offset)
    offset += b.length
  }
  return tar
}

describe('sha256', () => {
  it('matches the known digest of "abc"', async () => {
    const digest = await sha256(encoder.encode('abc'))
    expect(digest).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
  })
})

describe('extractTarMembers', () => {
  it('extracts names and contents from a hand-built tar', () => {
    const onnx = encoder.encode('fake-onnx-bytes')
    const yml = encoder.encode('fake-yml:')
    const tar = buildTar([
      { name: 'PP-OCRv6_tiny_det_onnx_infer/inference.onnx', content: onnx },
      { name: 'PP-OCRv6_tiny_det_onnx_infer/inference.yml', content: yml },
    ])
    const members = extractTarMembers(tar)
    expect([...members.keys()].sort()).toEqual([
      'PP-OCRv6_tiny_det_onnx_infer/inference.onnx',
      'PP-OCRv6_tiny_det_onnx_infer/inference.yml',
    ])
    // NOTE: vitest 5 + jsdom compares Uint8Array instances with toEqual
    // unreliably ("no visual difference" failures); compare via spread.
    expect([...(members.get('PP-OCRv6_tiny_det_onnx_infer/inference.onnx') ?? [])]).toEqual([...onnx])
    expect([...(members.get('PP-OCRv6_tiny_det_onnx_infer/inference.yml') ?? [])]).toEqual([...yml])
  })

  it('handles contents that are not a multiple of 512 bytes', () => {
    const content = encoder.encode('x'.repeat(600))
    const tar = buildTar([{ name: 'a/inference.onnx', content }])
    const members = extractTarMembers(tar)
    expect([...(members.get('a/inference.onnx') ?? [])]).toEqual([...content])
  })
})

describe('verifyMembers', () => {
  const good = encoder.encode('trusted-content')

  it('accepts members whose digests match the pins', async () => {
    const digest = await sha256(good)
    const okPins = { 'inference.onnx': digest }
    const members = new Map([['a_onnx_infer/inference.onnx', good]])
    await expect(verifyMembers(members, okPins)).resolves.toBeUndefined()
  })

  it('throws when a member digest does not match', async () => {
    const digest = await sha256(good)
    const first = digest[0] === 'a' ? 'b' : 'a'
    const badPins = { 'inference.onnx': first + digest.slice(1) }
    const members = new Map([['a_onnx_infer/inference.onnx', good]])
    await expect(verifyMembers(members, badPins)).rejects.toThrow(/integrity/i)
  })

  it('throws when a pinned member is missing from the tar', async () => {
    await expect(verifyMembers(new Map(), { 'inference.yml': 'x' })).rejects.toThrow(/missing member/i)
  })
})

describe('readResponseBytes', () => {
  it('reports received/total as it streams chunks', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3, 4]))
        controller.enqueue(new Uint8Array([5, 6, 7, 8, 9, 10]))
        controller.close()
      },
    })
    const fractions: number[] = []
    const bytes = await readResponseBytes(
      new Response(stream, { headers: { 'content-length': '10' } }),
      (fraction) => fractions.push(fraction),
    )
    expect([...bytes]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(fractions).toEqual([0.4, 1])
  })

  it('falls back to a plain read when there is no stream', async () => {
    const onProgress = vi.fn()
    const res = {
      headers: { get: () => null },
      arrayBuffer: async () => new Uint8Array([7, 8]).buffer,
    } as unknown as Response
    const bytes = await readResponseBytes(res, onProgress)
    expect([...bytes]).toEqual([7, 8])
    expect(onProgress).not.toHaveBeenCalled()
  })
})

describe('loadVerifiedTar cache handling (safety net)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('evicts a cached entry that fails verification and refetches', async () => {
    const badTar = buildTar([
      { name: 'PP-OCRv6_tiny_det_onnx_infer/inference.onnx', content: encoder.encode('stale') },
      { name: 'PP-OCRv6_tiny_det_onnx_infer/inference.yml', content: encoder.encode('stale') },
    ])
    const cache = {
      match: vi.fn(async (url: string) =>
        url === bosUrl('PP-OCRv6_tiny_det')
          ? new Response(badTar as unknown as BodyInit)
          : undefined,
      ),
      put: vi.fn(async () => undefined),
      delete: vi.fn(async () => true),
    }
    vi.stubGlobal('caches', { open: vi.fn(async () => cache) })
    const fetchMock = vi.fn(async () => {
      throw new Error('offline')
    })
    vi.stubGlobal('fetch', fetchMock)

    // The stale entry is dropped and a fresh fetch is attempted (which
    // fails here only because the network is stubbed offline).
    await expect(loadVerifiedTar('PP-OCRv6_tiny_det')).rejects.toThrow('offline')
    expect(cache.delete).toHaveBeenCalledWith(bosUrl('PP-OCRv6_tiny_det'))
    expect(fetchMock).toHaveBeenCalled()
  })
})

describe('loadVerifiedTar source selection', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function memberResponse(content: string): Response {
    return { ok: true, arrayBuffer: async () => encoder.encode(content).buffer } as unknown as Response
  }

  it('falls back to per-member fetch when the primary tar fetch is not OK', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === bosUrl('PP-OCRv6_tiny_det')) {
        return { ok: false, status: 500, arrayBuffer: async () => new ArrayBuffer(0) } as unknown as Response
      }
      if (url === hfUrl('PP-OCRv6_tiny_det', 'inference.onnx')) return memberResponse('not-the-pinned-bytes')
      throw new Error(`unexpected fetch: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(loadVerifiedTar('PP-OCRv6_tiny_det')).rejects.toThrow(/integrity/i)
    expect(fetchMock).toHaveBeenCalledWith(hfUrl('PP-OCRv6_tiny_det', 'inference.onnx'))
  })

  it('falls back to per-member fetch when the primary tar fetch throws', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === bosUrl('PP-OCRv6_tiny_det')) throw new Error('network down')
      if (url === hfUrl('PP-OCRv6_tiny_det', 'inference.onnx')) return memberResponse('not-the-pinned-bytes')
      throw new Error(`unexpected fetch: ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(loadVerifiedTar('PP-OCRv6_tiny_det')).rejects.toThrow(/integrity/i)
    expect(fetchMock).toHaveBeenCalledWith(hfUrl('PP-OCRv6_tiny_det', 'inference.onnx'))
  })

  it('rejects when a per-member fallback response is not OK', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === bosUrl('PP-OCRv6_tiny_det')) throw new Error('network down')
        return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) } as unknown as Response
      }),
    )

    await expect(loadVerifiedTar('PP-OCRv6_tiny_det')).rejects.toThrow(/download failed/i)
  })
})