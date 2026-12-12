/**
 * INBOX-003 W1a-fix1 F7: is an ISO-BMFF file (`ftyp`) an audio file? The
 * allow-list (documented in the W1a-fix1 impl note):
 *   - audio brands M4A / M4B / F4A / F4B as the MAJOR brand: audio, unless a
 *     track in moov is video;
 *   - the generic brands isom / iso2 / mp41 / mp42 as the major brand: audio
 *     only when moov holds at least one sound track ('soun') and no video track
 *     ('vide'), since these brands say nothing about the content;
 *   - anything else is refused: HEIC/HEIF/AVIF stills (heic, heix, mif1, msf1,
 *     avif), QuickTime (qt), 3GP and every other video brand.
 * Compatible brands never admit a file on their own. Pure.
 */
const AUDIO_BRANDS = new Set(['M4A ', 'M4B ', 'F4A ', 'F4B '])
const GENERIC_BRANDS = new Set(['isom', 'iso2', 'mp41', 'mp42'])

interface Box {
  type: string
  start: number
  end: number
}

const text4 = (b: Uint8Array, at: number) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3])
const u32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0

/** The size and header length of the box at `at` (64-bit sizes included; 0 = to the end), or null. */
function boxSize(b: Uint8Array, at: number, end: number): { size: number; header: number } | null {
  const size = u32(b, at)
  if (size === 0) return { size: end - at, header: 8 }
  if (size !== 1) return { size, header: 8 }
  return at + 16 <= end ? { size: u32(b, at + 8) * 2 ** 32 + u32(b, at + 12), header: 16 } : null
}

/** The child boxes of [start, end); stops at the first box that does not fit. */
function boxes(b: Uint8Array, start: number, end: number): Box[] {
  const out: Box[] = []
  for (let at = start; at + 8 <= end; ) {
    const s = boxSize(b, at, end)
    if (!s || s.size < s.header || at + s.size > end) break
    out.push({ type: text4(b, at + 4), start: at + s.header, end: at + s.size })
    at += s.size
  }
  return out
}

const child = (b: Uint8Array, parent: Box, type: string) => boxes(b, parent.start, parent.end).find((x) => x.type === type)

/** The handler type ('soun', 'vide', …) of every trak in moov; empty when there is no moov. */
function trackHandlers(b: Uint8Array): string[] {
  const moov = boxes(b, 0, b.length).find((x) => x.type === 'moov')
  if (!moov) return []
  return boxes(b, moov.start, moov.end)
    .filter((x) => x.type === 'trak')
    .map((trak) => {
      const mdia = child(b, trak, 'mdia')
      const hdlr = mdia ? child(b, mdia, 'hdlr') : undefined
      return hdlr && hdlr.start + 12 <= hdlr.end ? text4(b, hdlr.start + 8) : ''
    })
}

/** True for an ftyp file the allow-list above admits as audio/mp4. */
export function isAudioMp4(bytes: Uint8Array): boolean {
  if (bytes.length < 12 || text4(bytes, 4) !== 'ftyp') return false
  const major = text4(bytes, 8)
  const handlers = trackHandlers(bytes)
  if (handlers.includes('vide')) return false
  if (AUDIO_BRANDS.has(major)) return true
  return GENERIC_BRANDS.has(major) && handlers.includes('soun')
}
