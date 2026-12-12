/**
 * INBOX-003 W1a-fix1 F7: is a JPEG complete? Walks the marker segments from
 * SOI: each header segment is skipped by its length (so an EXIF thumbnail's
 * own end marker inside APP1 never counts), each scan's entropy-coded data is
 * read up to the next real marker (FF00 stuffing and RST0-7 skipped), and the
 * file is complete once the end-of-image marker (FFD9) is reached. Anything
 * after it (a phone's trailer, a motion-photo clip) is ignored. Pure.
 */
const SOS = 0xda
const EOI = 0xd9

const isRestart = (m: number) => m >= 0xd0 && m <= 0xd7
const isStandalone = (m: number) => m === 0x01 || isRestart(m)

/** The index of the next marker's 0xFF after a scan's entropy-coded data, or -1. */
function endOfScan(bytes: Uint8Array, from: number): number {
  for (let i = from; i + 1 < bytes.length; i += 1) {
    const next = bytes[i + 1]
    if (bytes[i] === 0xff && next !== 0x00 && next !== 0xff && !isRestart(next)) return i
  }
  return -1
}

/** Index past a run of 0xFF fill bytes and one marker byte, or -1 when there is no marker here. */
function afterMarker(bytes: Uint8Array, at: number): number {
  if (bytes[at] !== 0xff) return -1
  let i = at
  while (i < bytes.length && bytes[i] === 0xff) i += 1
  return i < bytes.length ? i + 1 : -1
}

/** Where the walk goes after the segment whose marker byte sits at `markerAt`; -1 = cut short or malformed. */
function nextSegment(bytes: Uint8Array, markerAt: number): number {
  const marker = bytes[markerAt]
  const body = markerAt + 1
  if (isStandalone(marker)) return body
  if (body + 2 > bytes.length) return -1
  const end = body + ((bytes[body] << 8) | bytes[body + 1])
  if (end > bytes.length) return -1
  return marker === SOS ? endOfScan(bytes, end) : end
}

export function jpegIsComplete(bytes: Uint8Array): boolean {
  let at = 2
  while (at >= 0 && at < bytes.length) {
    const next = afterMarker(bytes, at)
    if (next < 0) return false
    if (bytes[next - 1] === EOI) return true
    at = nextSegment(bytes, next - 1)
  }
  return false
}
