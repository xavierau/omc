// INBOX-003 domain: media extraction from the payload (R4: never a URL), the
// type policy (AC-R3R5 sniff/allow-list/family/truncation), the binary seal
// (D3: previous keys still open), and the routing stand-in text (D4).
import { describe, it, expect } from 'vitest'
import { randomBytes } from 'node:crypto'
import { buildInboundContent } from '../inbound-content'
import { baseMime, inboundMediaOf } from '../inbound-media'
import { checkMedia, MEDIA_SIZE_CAPS, sizeBucket, sniffMediaMime } from '../media-type-policy'
import { InboxDecryptError, InboxKeyring } from '../inbox-keyring'
import { mediaRoutingText } from '../media-routing'
import { fakeAac, fakeAmr, fakeHtml, fakeJpeg, fakeM4a, fakeMp3, fakeMp4, fakeOgg, fakePng, fakeSvg, fakeWebp } from '@/test-utils/fake-media-bytes'

describe('inboundMediaOf / buildInboundContent (D2, R4)', () => {
  it('reads an image id, declared mime and caption; ignores link/url', () => {
    const message = { type: 'image', image: { id: 'mid-1', mime_type: 'image/jpeg', caption: '幾錢?', link: 'https://evil.invalid/x', url: 'https://evil.invalid/y' } }
    const content = buildInboundContent(message)
    expect(content.type).toBe('image')
    expect(content.text).toBe('[image message]')
    expect(content.media).toEqual({ kind: 'image', providerMediaId: 'mid-1', declaredMime: 'image/jpeg', caption: '幾錢?', voice: false })
    expect(JSON.stringify(content.media)).not.toContain('evil.invalid')
  })

  it('reads a voice note (audio/ogg; codecs=opus, voice: true) with no caption', () => {
    const media = inboundMediaOf('audio', { audio: { id: 'mid-2', mime_type: 'audio/ogg; codecs=opus', voice: true, sha256: 'x' } })
    expect(media).toEqual({ kind: 'audio', providerMediaId: 'mid-2', declaredMime: 'audio/ogg', caption: null, voice: true })
  })

  it('no media for other types, or without a media id', () => {
    expect(buildInboundContent({ type: 'text', text: { body: 'hi' } }).media).toBeNull()
    expect(buildInboundContent({ type: 'video', video: { id: 'v1' } }).media).toBeNull()
    expect(inboundMediaOf('image', { image: { link: 'https://evil.invalid/x' } })).toBeNull()
  })

  it('baseMime normalises and refuses junk', () => {
    expect(baseMime(' Audio/OGG ; codecs=opus')).toBe('audio/ogg')
    expect(baseMime('<script>')).toBeNull()
    expect(baseMime(42)).toBeNull()
  })
})

describe('media type policy (AC-R3R5, R3)', () => {
  const ok = (kind: 'image' | 'audio', bytes: Buffer, declared: string | null = null) =>
    checkMedia({ kind, declaredMime: declared, bytes, expectedBytes: bytes.length })

  it.each([
    ['image', fakeJpeg(), 'image/jpeg'],
    ['image', fakePng(), 'image/png'],
    ['image', fakeWebp(), 'image/webp'],
    ['audio', fakeOgg(), 'audio/ogg'],
    ['audio', fakeMp3(), 'audio/mpeg'],
    ['audio', fakeM4a(), 'audio/mp4'],
    ['audio', fakeAmr(), 'audio/amr'],
    ['audio', fakeAac(), 'audio/aac'],
  ] as const)('%s magic %s is accepted as %s', (kind, bytes, mime) => {
    expect(ok(kind, bytes)).toEqual({ ok: true, mime })
  })

  it('an SVG declared image/jpeg is refused', () => {
    expect(ok('image', fakeSvg(), 'image/jpeg')).toEqual({ ok: false, reason: 'unknown_type' })
  })

  it('HTML is refused', () => {
    expect(ok('image', fakeHtml(), 'image/png')).toEqual({ ok: false, reason: 'unknown_type' })
    expect(sniffMediaMime(fakeHtml())).toBeNull()
  })

  it('truncated: cut short against the announced size, or missing the image end marker', () => {
    const jpeg = fakeJpeg()
    expect(checkMedia({ kind: 'image', declaredMime: 'image/jpeg', bytes: jpeg.subarray(0, 1000), expectedBytes: jpeg.length })).toEqual({ ok: false, reason: 'truncated' })
    expect(ok('image', jpeg.subarray(0, 1000))).toEqual({ ok: false, reason: 'truncated' })
    expect(ok('image', fakePng().subarray(0, 100))).toEqual({ ok: false, reason: 'truncated' })
    expect(ok('image', Buffer.from([0xff, 0xd8]))).toEqual({ ok: false, reason: 'unknown_type' })
  })

  // INBOX-003 W1a-fix1 F7: the end-of-image marker is found by walking the segments, not in a 32-byte tail.
  it('a JPEG with bytes after its end marker (a phone trailer, a motion clip) is accepted', () => {
    expect(ok('image', fakeJpeg(60_000, { trailer: 40 }))).toEqual({ ok: true, mime: 'image/jpeg' })
    expect(ok('image', fakeJpeg(200_000, { trailer: 120_000 }))).toEqual({ ok: true, mime: 'image/jpeg' })
  })

  it('a truncated JPEG is refused even when an EXIF thumbnail carries its own end marker', () => {
    const jpeg = fakeJpeg(20_000, { thumbnail: true })
    expect(ok('image', jpeg)).toEqual({ ok: true, mime: 'image/jpeg' })
    expect(ok('image', jpeg.subarray(0, 10_000))).toEqual({ ok: false, reason: 'truncated' })
  })

  // F7: audio/mp4 only for audio brands; generic ISO brands only when every track is sound.
  it.each([
    ['M4A major', { major: 'M4A ', compatible: ['M4A ', 'mp42', 'isom'], tracks: ['soun'] }],
    ['M4B major', { major: 'M4B ', compatible: ['M4B ', 'isom'] }],
    ['mp42 with one sound track', { major: 'mp42', compatible: ['isom', 'mp42'], tracks: ['soun'] }],
    ['isom with one sound track', { major: 'isom', compatible: ['isom', 'iso2', 'mp41'], tracks: ['soun'] }],
  ])('%s → audio/mp4', (_, options) => {
    expect(ok('audio', fakeMp4(options))).toEqual({ ok: true, mime: 'audio/mp4' })
  })

  it.each([
    ['HEIC photo', { major: 'heic', compatible: ['mif1', 'heic'] }],
    ['HEIF (mif1) photo', { major: 'mif1', compatible: ['mif1', 'heix'] }],
    ['AVIF photo', { major: 'avif', compatible: ['avif', 'mif1'] }],
    ['QuickTime movie', { major: 'qt  ', compatible: ['qt  '], tracks: ['vide', 'soun'] }],
    ['mp42 video', { major: 'mp42', compatible: ['isom', 'mp42'], tracks: ['vide', 'soun'] }],
    ['isom with no track info', { major: 'isom', compatible: ['isom'] }],
    ['M4A brand with a video track', { major: 'M4A ', compatible: ['M4A '], tracks: ['vide'] }],
    ['3GP video', { major: '3gp4', compatible: ['3gp4', 'isom'], tracks: ['vide'] }],
  ])('%s is not audio/mp4', (_, options) => {
    const bytes = fakeMp4(options)
    expect(sniffMediaMime(bytes)).toBeNull()
    expect(ok('audio', bytes)).toEqual({ ok: false, reason: 'unknown_type' })
  })

  it('family mismatch: audio bytes as an image, image bytes as audio, or a declared type of the other family', () => {
    expect(ok('image', fakeOgg())).toEqual({ ok: false, reason: 'family_mismatch' })
    expect(ok('audio', fakeJpeg())).toEqual({ ok: false, reason: 'family_mismatch' })
    expect(ok('image', fakeJpeg(), 'audio/ogg')).toEqual({ ok: false, reason: 'family_mismatch' })
  })

  it('caps are 5 MB image / 16 MB audio; log size buckets carry no exact size', () => {
    expect(MEDIA_SIZE_CAPS).toEqual({ image: 5 * 1024 * 1024, audio: 16 * 1024 * 1024 })
    expect(sizeBucket(5 * 1024 * 1024 + 1)).toBe('le_16m')
    expect(sizeBucket(null)).toBe('unknown')
  })
})

describe('InboxKeyring binary seal (D3)', () => {
  it('round-trips bytes, differs from the plaintext, and a previous key still opens', () => {
    const oldKey = randomBytes(32)
    const plain = fakeJpeg(4096)
    const sealed = InboxKeyring.fromKeys(oldKey).sealBytes(plain)
    expect(Buffer.from(sealed.bytes).equals(plain)).toBe(false)
    const rotated = InboxKeyring.fromKeys(randomBytes(32), [oldKey])
    expect(rotated.openBytes(sealed).equals(plain)).toBe(true)
  })

  it('tampered bytes or an unknown key id never open', () => {
    const ring = InboxKeyring.fromKeys(randomBytes(32))
    const sealed = ring.sealBytes(fakeOgg())
    const tampered = Buffer.from(sealed.bytes)
    tampered[tampered.length - 1] ^= 0xff
    expect(() => ring.openBytes({ bytes: tampered, keyId: sealed.keyId })).toThrow(InboxDecryptError)
    expect(() => ring.openBytes({ bytes: sealed.bytes, keyId: 'nope' })).toThrow(InboxDecryptError)
  })
})

describe('mediaRoutingText (D4)', () => {
  it('caption, else the stand-in', () => {
    expect(mediaRoutingText('image', '  幾錢?  ')).toBe('幾錢?')
    expect(mediaRoutingText('image', null)).toBe('[photo]')
    expect(mediaRoutingText('audio', '   ')).toBe('[voice message]')
  })
})
