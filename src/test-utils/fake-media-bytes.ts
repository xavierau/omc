/**
 * INBOX-003: synthetic media for tests (the repo is public: no real diner
 * media, ever). Each builder returns bytes that pass the magic-number sniff
 * and the structural end check of its format, padded to `size` bytes.
 */
const pad = (head: number[], size: number, tail: number[] = []): Buffer => {
  const body = Buffer.alloc(Math.max(size, head.length + tail.length), 0x11)
  Buffer.from(head).copy(body, 0)
  Buffer.from(tail).copy(body, body.length - tail.length)
  return body
}

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0))

export const fakeJpeg = (size = 2048) => pad([0xff, 0xd8, 0xff, 0xe0], size, [0xff, 0xd9])
export const fakePng = (size = 2048) =>
  pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], size, [0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82])
export function fakeWebp(size = 2048): Buffer {
  const b = pad([...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBPVP8 ')], size)
  b.writeUInt32LE(b.length - 8, 4)
  return b
}
export const fakeOgg = (size = 4096) => pad([...ascii('OggS'), 0x00, 0x02], size)
export const fakeMp3 = (size = 4096) => pad([...ascii('ID3'), 0x04, 0x00], size)
export const fakeM4a = (size = 4096) => pad([0, 0, 0, 0x20, ...ascii('ftypM4A ')], size)
export const fakeAmr = (size = 4096) => pad(ascii('#!AMR\n'), size)
export const fakeAac = (size = 4096) => pad([0xff, 0xf1, 0x50, 0x80], size)
export const fakeSvg = () => Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
export const fakeHtml = () => Buffer.from('<!doctype html><html><body><script>alert(1)</script></body></html>')

/**
 * A Response whose body is pulled chunk by chunk and counts what was read, so a
 * test can prove a download stopped early (R5: abort past the cap).
 */
export function countingResponse(bytes: Uint8Array, init: { status?: number; chunk?: number } = {}) {
  const chunk = init.chunk ?? 64 * 1024
  const counter = { pulled: 0, cancelled: false }
  let offset = 0
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) return controller.close()
      const next = bytes.subarray(offset, offset + chunk)
      offset += next.length
      counter.pulled += next.length
      controller.enqueue(next)
    },
    cancel() {
      counter.cancelled = true
    },
  }, { highWaterMark: 0 })
  return { response: new Response(stream, { status: init.status ?? 200 }), counter }
}
