import type { InboxMediaKind } from './inbound-media'
import { jpegIsComplete } from './jpeg-structure'
import { isAudioMp4 } from './mp4-brands'

/**
 * INBOX-003 threat R3 / R5: which downloaded bytes the inbox may store.
 *
 * The type is decided from the bytes' magic number, never from the payload's
 * mime type alone: the declared type's family (image / audio) must agree with
 * the sniffed one and with the message kind. Anything else (an SVG or HTML
 * page posing as an image, a polyglot, an unknown format) is refused; an
 * ISO-BMFF file is audio/mp4 only by the brand and track allow-list of
 * mp4-brands.ts (a HEIC still or a video is refused, W1a-fix1 F7). Size
 * caps (spec OQ4): images ≤ 5 MB, audio ≤ 16 MB, enforced while streaming.
 * Pure: no IO.
 */
export const MEDIA_SIZE_CAPS: Readonly<Record<InboxMediaKind, number>> = {
  image: 5 * 1024 * 1024,
  audio: 16 * 1024 * 1024,
}

export const ALLOWED_MEDIA_MIMES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'audio/ogg',
  'audio/mpeg',
  'audio/mp4',
  'audio/aac',
  'audio/amr',
] as const

export type AllowedMediaMime = (typeof ALLOWED_MEDIA_MIMES)[number]

export type MediaRejection = 'unknown_type' | 'family_mismatch' | 'truncated'

export type MediaVerdict = { ok: true; mime: AllowedMediaMime } | { ok: false; reason: MediaRejection }

const ascii = (bytes: Uint8Array, at: number, value: string): boolean =>
  bytes.length >= at + value.length && [...value].every((ch, i) => bytes[at + i] === ch.charCodeAt(0))

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

function isMp3Frame(b0: number, b1: number): boolean {
  return b0 === 0xff && (b1 & 0xe0) === 0xe0 && ((b1 >> 1) & 0x03) !== 0
}

function isAdtsFrame(b0: number, b1: number): boolean {
  return b0 === 0xff && (b1 & 0xf6) === 0xf0
}

/** The allow-listed type the bytes start with, or null. */
export function sniffMediaMime(bytes: Uint8Array): AllowedMediaMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (PNG.every((v, i) => bytes[i] === v)) return 'image/png'
  if (ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WEBP')) return 'image/webp'
  if (ascii(bytes, 0, 'OggS')) return 'audio/ogg'
  if (ascii(bytes, 0, '#!AMR')) return 'audio/amr'
  if (isAudioMp4(bytes)) return 'audio/mp4'
  if (ascii(bytes, 0, 'ID3')) return 'audio/mpeg'
  if (bytes.length >= 2 && isAdtsFrame(bytes[0], bytes[1])) return 'audio/aac'
  if (bytes.length >= 2 && isMp3Frame(bytes[0], bytes[1])) return 'audio/mpeg'
  return null
}

function tailHas(bytes: Uint8Array, marker: readonly number[], window: number): boolean {
  const from = Math.max(0, bytes.length - window)
  for (let i = bytes.length - marker.length; i >= from; i -= 1) {
    if (marker.every((v, j) => bytes[i + j] === v)) return true
  }
  return false
}

/** Structural end checks for the image formats (an image cut short renders half or not at all). */
function looksComplete(mime: AllowedMediaMime, bytes: Uint8Array): boolean {
  if (mime === 'image/jpeg') return jpegIsComplete(bytes)
  if (mime === 'image/png') return tailHas(bytes, [0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82], 8)
  if (mime === 'image/webp') {
    const riffSize = (bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24)) >>> 0
    return riffSize + 8 <= bytes.length
  }
  return bytes.length >= 16
}

const familyOf = (mime: string): string => mime.split('/')[0] ?? ''

export interface MediaCheckInput {
  kind: InboxMediaKind
  declaredMime: string | null
  bytes: Uint8Array
  /** The size the provider announced; a different received length is a cut-short download. */
  expectedBytes: number | null
}

/** R3: the stored type, or why the bytes are refused. */
export function checkMedia(input: MediaCheckInput): MediaVerdict {
  const { kind, declaredMime, bytes, expectedBytes } = input
  if (expectedBytes !== null && bytes.length !== expectedBytes) return { ok: false, reason: 'truncated' }
  const mime = sniffMediaMime(bytes)
  if (!mime) return { ok: false, reason: 'unknown_type' }
  if (familyOf(mime) !== kind) return { ok: false, reason: 'family_mismatch' }
  if (declaredMime !== null && familyOf(declaredMime) !== kind) return { ok: false, reason: 'family_mismatch' }
  if (!looksComplete(mime, bytes)) return { ok: false, reason: 'truncated' }
  return { ok: true, mime }
}

/** R8: logs carry a size bucket, never an exact size. */
export function sizeBucket(bytes: number | null): string {
  if (bytes === null) return 'unknown'
  if (bytes <= 100 * 1024) return 'le_100k'
  if (bytes <= 1024 * 1024) return 'le_1m'
  if (bytes <= MEDIA_SIZE_CAPS.image) return 'le_5m'
  if (bytes <= MEDIA_SIZE_CAPS.audio) return 'le_16m'
  return 'over_16m'
}
