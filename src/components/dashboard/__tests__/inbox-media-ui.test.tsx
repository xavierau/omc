// INBOX-003 W2 (AC-R3, AC-1/2/3/11 support): photos and voice notes in the
// inbox thread and list. Captions render as text; each media state renders its
// test id and copy; no caption shows no placeholder; the viewer's Back/Esc
// history handling and Retry cycle; every key exists in en and zh-HK.
// No DOM in this repo's vitest (node env, no jsdom/testing-library, no new
// deps): Esc, outside click and focus return run in the real-browser walk
// (scripts/inbox-003-w2-walk.mjs); here the wiring that makes them work is pinned.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const usedKeys = new Set<string>()
vi.mock('next-intl', () => ({
  useLocale: () => 'zh-HK',
  useTranslations: (ns: string) => (key: string, vars?: Record<string, unknown>) => {
    usedKeys.add(`${ns}.${key}`)
    return vars ? `${ns}.${key}:${JSON.stringify(vars)}` : `${ns}.${key}`
  },
}))

import en from '@/messages/en.json'
import zhHK from '@/messages/zh-HK.json'
import type { InboxConversationSummaryDto, InboxMediaDto, InboxMessageDto } from '@/application/inbox/inbox-dto'
import { MessageBubble } from '../inbox/inbox-message'
import { InboxConversationList } from '../inbox/inbox-list'
import { PhotoLoadError, VoiceCantPlay } from '../inbox/inbox-media-message'
import { INITIAL_LOAD, inboxMediaUrl, leaveViewerEntry, loadReducer, mediaCaption, pushViewerEntry, revealDuration, seekRevealsDuration, viewerEntryOnTop } from '../inbox/inbox-media'

const ID = 'aaaaaaaa-1111-4111-8111-111111111111'
const XSS = '<img src=x onerror=alert(1)>'
const stored = (kind: InboxMediaDto['kind']): InboxMediaDto => ({ kind, status: 'stored', mime: kind === 'image' ? 'image/jpeg' : 'audio/ogg', bytes: 1234 })
const bare = (kind: InboxMediaDto['kind'], status: InboxMediaDto['status']): InboxMediaDto => ({ kind, status, mime: null, bytes: null })

function msg(patch: Partial<InboxMessageDto> = {}): InboxMessageDto {
  return { id: ID, direction: 'in', author: 'diner', staffName: null, type: 'image', text: null, purged: false, templateName: null, sentAt: '2026-12-12T02:00:00Z', status: null, statusError: null, retryable: false, media: stored('image'), ...patch }
}
const bubble = (m: InboxMessageDto) => renderToStaticMarkup(<ul><MessageBubble message={m} retrying={false} retryError={null} readOnly={false} onRetry={() => {}} /></ul>)

function row(preview: Partial<InboxConversationSummaryDto['preview']> & object): string {
  const c: InboxConversationSummaryDto = {
    id: ID, phone: '+999550000001', contactName: null, memberId: null, memberName: null, lastMessageAt: '2026-12-12T02:00:00Z',
    preview: { direction: 'in', automated: false, type: 'image', text: null, purged: false, templateName: null, status: null, media: stored('image'), ...preview },
    chips: { unread: 0, awaitingStaff: false, window: 'open', failed: false, notMember: false, resolved: false },
    assigneeUserId: null, assigneeName: null, isMine: false,
  }
  return renderToStaticMarkup(<InboxConversationList conversations={[c]} selectedId={null} onSelect={() => {}} hasMore={false} loadingMore={false} onLoadMore={() => {}} now={new Date('2026-12-12T03:00:00Z')} />)
}
const previewText = (html: string) => /<span class="mt-0\.5 block truncate[^"]*"><span>(.*?)<\/span><\/span>/.exec(html)?.[1]

beforeEach(() => usedKeys.clear())

describe('AC-R3 captions are React text, media only via <img>/<audio> on the route', () => {
  it('an XSS caption renders escaped under the photo; the only <img> is the route thumbnail', () => {
    const html = bubble(msg({ text: XSS }))
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html.match(/<img /g)).toHaveLength(1)
    expect(html).toContain(`src="/api/dashboard/inbox/media/${ID}"`)
    expect(html).not.toMatch(/storage\/v1|supabase|kapso|blob:|data:/i)
  })
  it('an XSS caption in the list preview renders as text after the localized label', () => {
    const html = row({ text: XSS })
    expect(html).not.toContain('<img')
    expect(previewText(html)).toBe('inbox.media.withCaption:{&quot;label&quot;:&quot;inbox.media.photo&quot;,&quot;caption&quot;:&quot;&lt;img src=x onerror=alert(1)&gt;&quot;}')
  })
})

describe('AC-1 / AC-11 photo states', () => {
  it('stored: a lazy thumbnail button in a fixed box, wired as the viewer trigger, caption under it', () => {
    const html = bubble(msg({ text: '呢個套餐幾錢？' }))
    expect(html).toMatch(new RegExp(`<button[^>]*data-testid="inbox-media-image-${ID}"[^>]*>`))
    expect(html).toContain('aria-haspopup="dialog"')
    expect(html).toContain('data-load="loading"')
    expect(html).toContain('loading="lazy"')
    expect(html).toMatch(/class="relative h-48 w-60 max-w-full/)
    expect(html).toContain('<p class="whitespace-pre-wrap break-words text-sm [overflow-wrap:anywhere]">呢個套餐幾錢？</p>')
  })
  it('ruling #1: no caption (text null) → no caption line and no "(no text)" placeholder', () => {
    const html = bubble(msg({ text: null }))
    expect(html).toContain(`inbox-media-image-${ID}`)
    expect(html).not.toContain('inbox.noText')
    expect(html).not.toContain('whitespace-pre-wrap')
  })
  it('the legacy placeholder is never shown as a caption', () => {
    expect(mediaCaption('[image message]')).toBeNull()
    expect(mediaCaption('[audio message]')).toBeNull()
    expect(bubble(msg({ text: '[image message]' }))).not.toContain('[image message]')
  })
  it('pending: the same-size skeleton with the loading label, no request to the route', () => {
    const html = bubble(msg({ media: bare('image', 'pending') }))
    expect(html).toMatch(new RegExp(`data-testid="inbox-media-image-${ID}" data-load="pending"`))
    expect(html).toContain('inbox.media.photoLoading')
    expect(html).toMatch(/class="relative h-48 w-60 max-w-full/)
    expect(html).not.toContain('/api/dashboard/inbox/media/')
  })
  it('failed: "Photo unavailable", no Retry, no request', () => {
    const html = bubble(msg({ media: bare('image', 'failed') }))
    expect(html).toContain(`data-testid="inbox-media-failed-${ID}"`)
    expect(html).toContain('inbox.media.photoUnavailable')
    expect(html).not.toContain('inbox-media-retry-')
    expect(html).not.toContain('/api/dashboard/inbox/media/')
  })
  it('purged: the existing purged copy, no media', () => {
    for (const kind of ['image', 'audio'] as const) {
      const html = bubble(msg({ type: kind, media: bare(kind, 'purged'), text: null }))
      expect(html).toContain(`inbox-message-${ID}-purged`)
      expect(html).toContain('inbox.purged')
      expect(html).not.toContain('inbox-media-')
    }
  })
  it('load error: "Photo could not be loaded" + Retry; Retry re-requests the route with a fresh ?r=', () => {
    const html = renderToStaticMarkup(<PhotoLoadError id={ID} onRetry={() => {}} />)
    expect(html).toContain(`data-testid="inbox-media-failed-${ID}"`)
    expect(html).toContain('inbox.media.photoLoadFailed')
    expect(html).toContain(`data-testid="inbox-media-retry-${ID}"`)
    const failed = loadReducer(INITIAL_LOAD, 'error')
    expect(failed).toEqual({ phase: 'error', attempt: 0 })
    const retried = loadReducer(failed, 'retry')
    expect(retried).toEqual({ phase: 'loading', attempt: 1 })
    expect(inboxMediaUrl(ID, { attempt: retried.attempt })).toBe(`/api/dashboard/inbox/media/${ID}?r=1`)
    expect(loadReducer(retried, 'loaded')).toEqual({ phase: 'loaded', attempt: 1 })
    expect(loadReducer({ phase: 'loaded', attempt: 1 }, 'error')).toEqual({ phase: 'loaded', attempt: 1 })
  })
})

describe('AC-2 / AC-11 voice states', () => {
  it('stored: the native player with metadata preload on the route', () => {
    const html = bubble(msg({ type: 'audio', media: stored('audio') }))
    expect(html).toMatch(new RegExp(`<audio data-testid="inbox-media-audio-${ID}" controls="" preload="metadata" src="/api/dashboard/inbox/media/${ID}"`))
  })
  it('decode/load error: the "can\'t play" copy + a download link to the same route', () => {
    const html = renderToStaticMarkup(<VoiceCantPlay id={ID} />)
    expect(html).toContain('inbox.media.voiceCantPlay')
    expect(html).toContain(`data-testid="inbox-media-download-${ID}"`)
    expect(html).toContain(`href="/api/dashboard/inbox/media/${ID}?download=1"`)
  })
  it('revealDuration (no Range support → Infinity for Ogg): Chromium seeks to learn the duration, then back to 0', () => {
    const chromium = { userAgentData: {} }
    const listeners: Record<string, () => void> = {}
    const a = { duration: Infinity, currentTime: 0, addEventListener: vi.fn((n: string, f: () => void) => { listeners[n] = f }), removeEventListener: vi.fn() }
    revealDuration(a as unknown as HTMLMediaElement, chromium)
    expect(a.currentTime).toBe(1e101)
    listeners.durationchange()
    expect(a.currentTime).toBe(1e101)
    a.duration = 3.6
    listeners.durationchange()
    expect(a.currentTime).toBe(0)
    expect(a.removeEventListener).toHaveBeenCalledWith('durationchange', listeners.durationchange)
    const known = { duration: 3.6, currentTime: 0, addEventListener: vi.fn(), removeEventListener: vi.fn() }
    revealDuration(known as unknown as HTMLMediaElement, chromium)
    expect(known.currentTime).toBe(0)
    expect(known.addEventListener).not.toHaveBeenCalled()
  })
  it('revealDuration never seeks in WebKit / Firefox (the seek leaves WebKit\'s player stuck)', () => {
    const webkit = { userAgent: 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 CriOS/131 Mobile Safari' }
    const a = { duration: Infinity, currentTime: 0, addEventListener: vi.fn(), removeEventListener: vi.fn() }
    revealDuration(a as unknown as HTMLMediaElement, webkit)
    expect(a.currentTime).toBe(0)
    expect(a.addEventListener).not.toHaveBeenCalled()
    expect(seekRevealsDuration(undefined)).toBe(false)
  })
  it('pending and failed', () => {
    expect(bubble(msg({ type: 'audio', media: bare('audio', 'pending') }))).toContain('inbox.media.voiceLoading')
    const failed = bubble(msg({ type: 'audio', media: bare('audio', 'failed') }))
    expect(failed).toContain(`data-testid="inbox-media-failed-${ID}"`)
    expect(failed).toContain('inbox.media.voiceUnavailable')
    expect(failed).not.toContain('<audio')
  })
})

describe('AC-3 list preview', () => {
  it('photo / voice note with and without a caption (ruling #1: text null → just the label)', () => {
    expect(previewText(row({ text: null }))).toBe('inbox.media.photo')
    expect(previewText(row({ text: '好味' }))).toBe('inbox.media.withCaption:{&quot;label&quot;:&quot;inbox.media.photo&quot;,&quot;caption&quot;:&quot;好味&quot;}')
    expect(en.inbox.media.withCaption).toBe('{label}: {caption}')
    expect(zhHK.inbox.media.withCaption).toBe('{label}：{caption}')
    expect(previewText(row({ type: 'audio', media: stored('audio'), text: null }))).toBe('inbox.media.voice')
  })
  it('falls back to the message type when media is null (rows from before migration 118)', () => {
    expect(previewText(row({ type: 'image', media: null, text: '[image message]' }))).toBe('inbox.media.photo')
    expect(previewText(row({ type: 'audio', media: null, text: '[audio message]' }))).toBe('inbox.media.voice')
  })
  it('a media null text message keeps today\'s preview', () => {
    expect(previewText(row({ type: 'text', media: null, text: 'hello' }))).toBe('hello')
  })
})

describe('AC-1 viewer: Back closes it, Esc/outside drop the history entry', () => {
  function fakeHistory() {
    const stack: unknown[] = [{ __NA: true, tree: 'T' }]
    return {
      get state() { return stack[stack.length - 1] },
      pushState: vi.fn((s: unknown) => { stack.push(s) }),
      back: vi.fn(() => { stack.pop() }),
      stack,
    } as unknown as History & { stack: unknown[] }
  }
  it('open pushes an entry that keeps Next.js state; close by Esc pops it; opening twice works', () => {
    const h = fakeHistory()
    for (let i = 0; i < 2; i++) {
      pushViewerEntry(h, ID)
      expect(h.state).toEqual({ __NA: true, tree: 'T', inboxMediaViewer: ID })
      expect(viewerEntryOnTop(h, ID)).toBe(true)
      leaveViewerEntry(h, ID)
      expect(h.state).toEqual({ __NA: true, tree: 'T' })
    }
    expect(h.back).toHaveBeenCalledTimes(2)
  })
  it('after the browser Back already popped it, closing does not go back a second time', () => {
    const h = fakeHistory()
    pushViewerEntry(h, ID)
    ;(h as unknown as { stack: unknown[] }).stack.pop()
    leaveViewerEntry(h, ID)
    expect(h.back).not.toHaveBeenCalled()
  })
})

describe('i18n', () => {
  it('every inbox.media key used exists in en and zh-HK', () => {
    bubble(msg({ text: 'x' }))
    bubble(msg({ media: bare('image', 'pending') }))
    bubble(msg({ media: bare('image', 'failed') }))
    bubble(msg({ type: 'audio', media: bare('audio', 'failed') }))
    bubble(msg({ type: 'audio', media: bare('audio', 'pending') }))
    bubble(msg({ type: 'audio', media: stored('audio') }))
    renderToStaticMarkup(<PhotoLoadError id={ID} onRetry={() => {}} />)
    renderToStaticMarkup(<VoiceCantPlay id={ID} />)
    row({ text: null })
    row({ type: 'audio', media: stored('audio') })
    const media = [...usedKeys].filter((k) => k.startsWith('inbox.media.'))
    expect(media.length).toBeGreaterThan(8)
    const get = (o: unknown, k: string) => k.split('.').reduce<unknown>((n, p) => (n as Record<string, unknown>)?.[p], o)
    for (const k of media) {
      expect(typeof get(en, k), `en ${k}`).toBe('string')
      expect(typeof get(zhHK, k), `zh-HK ${k}`).toBe('string')
    }
    expect(Object.keys(en.inbox.media).sort()).toEqual(Object.keys(zhHK.inbox.media).sort())
  })
})
