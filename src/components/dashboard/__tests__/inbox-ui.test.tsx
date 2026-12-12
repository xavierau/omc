// INBOX-001 W2 (AC-R8, AC-UI support): inbox components render diner text
// literally, keep the draft on a failed send, show the right banners and
// composer per state, wire the sidebar entry and badge, and every translation
// key they use exists in en and zh-HK.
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
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }), useSearchParams: () => new URLSearchParams(), usePathname: () => '/dashboard/inbox' }))

import en from '@/messages/en.json'
import zhHK from '@/messages/zh-HK.json'
import type { InboxConversationSummaryDto, InboxMessageDto, InboxThreadDto } from '@/application/inbox/inbox-dto'
import type { InboxTemplateDto } from '@/application/inbox/read-inbox'
import { INBOX_VIEWS } from '@/domain/inbox/inbox-views'
import { composerReducer, EMPTY_COMPOSER, inboxErrorCode, inboxLoadStatus, inboxNavFrom, mergeConversations, mergeMessages, newestInbound } from '@/hooks/use-inbox'
import { InboxConversationList, InboxViewTabs } from '../inbox/inbox-list'
import { InboxThreadPanel, ThreadBanners, ThreadState } from '../inbox/inbox-thread'
import { TemplatePanel } from '../inbox/inbox-template-panel'
import { TextComposer } from '../inbox/inbox-composer'
import { InboxPageState } from '../inbox/inbox-screen'
import { displayName, errorKey, groupByDay, INBOX_ERROR_CODES } from '../inbox/inbox-format'
import { inboxNavItem, inboxNavItems } from '../sidebar'

const XSS = '<img src=x onerror=alert(1)><script>alert(2)</script> https://evil.example/?a=<b>'
const CID = '11111111-1111-4111-8111-111111111111'

function msg(patch: Partial<InboxMessageDto> = {}): InboxMessageDto {
  return { id: 'm1', direction: 'in', author: 'diner', staffName: null, type: 'text', text: 'hi', purged: false, templateName: null, sentAt: '2026-12-09T02:00:00Z', status: null, statusError: null, retryable: false, media: null, ...patch }
}

function thread(conversation: Partial<InboxThreadDto['conversation']> = {}, messages: InboxMessageDto[] = [msg()]): InboxThreadDto {
  return {
    conversation: { id: CID, phone: '+999550000001', contactName: '陳大文', memberId: null, memberName: null, unread: 0, awaitingStaff: false, handoffReason: null, resolved: false, window: { state: 'open', closesAt: '2026-12-10T02:00:00Z', remainingMinutes: 1200 }, assigneeUserId: null, assigneeName: null, isMine: false, ...conversation },
    messages,
    olderCursor: null,
  }
}

function summary(patch: Partial<InboxConversationSummaryDto> = {}): InboxConversationSummaryDto {
  return {
    id: CID, phone: '+999550000001', contactName: null, memberId: null, memberName: null, lastMessageAt: '2026-12-09T02:00:00Z',
    preview: { direction: 'in', automated: false, type: 'text', text: 'hi', purged: false, templateName: null, status: null, media: null },
    chips: { unread: 2, awaitingStaff: true, window: 'closing', failed: true, notMember: true, resolved: false },
    assigneeUserId: null,
    assigneeName: null,
    isMine: false,
    ...patch,
  }
}

const noop = async () => ({ ok: true, error: null, providerError: null })
function panel(t: InboxThreadDto, opts: { draft?: string; error?: string | null; templates?: InboxTemplateDto[] } = {}) {
  return renderToStaticMarkup(
    <InboxThreadPanel thread={t} messages={t.messages} hasOlder={false} loadingOlder={false} onLoadOlder={() => {}}
      composer={{ state: { ...EMPTY_COMPOSER, draft: opts.draft ?? '', error: opts.error ?? null }, dispatch: () => {}, submit: () => {} }}
      templates={{ status: 'ready', templates: opts.templates ?? [] }} onSendTemplate={noop} onRetry={noop} onResolve={noop} onReopen={noop}
      onOpenMember={() => {}} onBack={() => {}} onAssign={async () => null} assignees={[]} />
  )
}

beforeEach(() => usedKeys.clear())

function lookup(messages: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), messages)
}

describe('AC-R8 message text and names are React text only', () => {
  it('AC-R8 a diner message, a staff message and a contact name with HTML render escaped; no link is made', () => {
    const t = thread({ contactName: XSS }, [msg({ text: XSS }), msg({ id: 'm2', direction: 'out', author: 'staff', staffName: XSS, text: XSS, status: 'sent' })])
    const html = panel(t)
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('<a ')
    expect(html).not.toContain('href="https://evil')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;&lt;script&gt;alert(2)&lt;/script&gt;')
    const list = renderToStaticMarkup(<InboxConversationList conversations={[summary({ contactName: XSS, preview: { ...summary().preview!, text: XSS } })]} selectedId={null} onSelect={() => {}} hasMore={false} loadingMore={false} onLoadMore={() => {}} now={new Date('2026-12-09T03:00:00Z')} />)
    expect(list).not.toContain('<img')
    expect(list).not.toContain('<script')
    expect(list).toContain('&lt;script&gt;')
  })

  it('AC-R8 the source has no dangerouslySetInnerHTML and no auto-linking in the inbox components', async () => {
    const { readFileSync, readdirSync } = await import('node:fs')
    const dir = 'src/components/dashboard/inbox'
    for (const file of readdirSync(dir)) {
      const src = readFileSync(`${dir}/${file}`, 'utf8')
      expect({ file, html: src.includes('dangerouslySetInnerHTML') }).toEqual({ file, html: false })
      expect({ file, linkify: /linkify|autolink/i.test(src) }).toEqual({ file, linkify: false })
    }
  })

  it('client-ready names: empty name falls back to the number; a long name and a Chinese name show as typed; emoji text is kept', () => {
    expect(displayName('', null, '+999550000001')).toBe('+999550000001')
    expect(displayName('   ', 'Member Name', '+999550000001')).toBe('Member Name')
    expect(displayName('陳大文', null, '+999')).toBe('陳大文')
    const long = 'Bartholomew-Alexander Montgomery-Featherstonehaugh the Third of Kowloon'
    const html = panel(thread({ contactName: long }, [msg({ text: '🍜🍣🥟 今晚 7 點 4 位 🎉🎉' })]))
    expect(html).toContain(`title="${long}"`)
    expect(html).toContain('🍜🍣🥟 今晚 7 點 4 位 🎉🎉')
  })
})

describe('AC-8 the composer keeps the draft on a failed send', () => {
  it('reducer: send → failed keeps the exact draft and shows the error; send → sent clears it', () => {
    const typed = '  今晚 7 點，4 位 🙏\n多謝！ '
    const editing = composerReducer(EMPTY_COMPOSER, { type: 'edit', draft: typed })
    const sending = composerReducer(editing, { type: 'send' })
    expect(sending).toMatchObject({ draft: typed, sending: true })
    const failed = composerReducer(sending, { type: 'failed', error: 'send_failed', providerError: '131026 kapso_send_error' })
    expect(failed).toEqual({ draft: typed, sending: false, error: 'send_failed', providerError: '131026 kapso_send_error' })
    expect(composerReducer(failed, { type: 'edit', draft: typed + '!' }).error).toBeNull()
    expect(composerReducer(sending, { type: 'sent' })).toEqual(EMPTY_COMPOSER)
  })

  it('the composer shows the kept draft, the inline error and the provider error', () => {
    const html = renderToStaticMarkup(<TextComposer state={{ draft: 'keep me', sending: false, error: 'send_failed', providerError: '131026 kapso_send_error' }} dispatch={() => {}} onSubmit={() => {}} />)
    expect(html).toContain('>keep me</textarea>')
    expect(html).toContain('data-testid="inbox-composer-error"')
    expect(html).toContain('inbox.errors.send_failed')
    expect(html).toContain('131026 kapso_send_error')
  })

  it('send is disabled while sending and for an empty draft; quick replies are listed', () => {
    const sending = renderToStaticMarkup(<TextComposer state={{ draft: 'x', sending: true, error: null, providerError: null }} dispatch={() => {}} onSubmit={() => {}} />)
    expect(sending).toMatch(/data-testid="inbox-composer-send"[^>]*disabled=""/)
    const empty = renderToStaticMarkup(<TextComposer state={EMPTY_COMPOSER} dispatch={() => {}} onSubmit={() => {}} />)
    expect(empty).toMatch(/data-testid="inbox-composer-send"[^>]*disabled=""/)
    expect(empty).toContain('data-testid="inbox-quick-reply-0"')
  })

  it('the hook helpers: 503 is unavailable, the error code comes from the body, network is its own code', () => {
    expect(inboxLoadStatus(503)).toBe('unavailable')
    expect(inboxLoadStatus(404)).toBe('not_found')
    expect(inboxErrorCode({ status: 422, body: { error: 'window_closed' } })).toBe('window_closed')
    expect(inboxErrorCode({ status: 0, body: null })).toBe('network')
    expect(errorKey('window_closed')).toBe('errors.window_closed')
    expect(errorKey('something_new')).toBe('errors.generic')
  })
})

describe('AC-6 / AC-7 / AC-9 thread states', () => {
  it('open window: text composer, no template panel, no banners', () => {
    const html = panel(thread())
    expect(html).toContain('data-testid="inbox-composer"')
    expect(html).not.toContain('data-testid="inbox-template-panel"')
    expect(html).not.toContain('inbox-banner-')
  })

  it('window closing: closing banner with hours and minutes', () => {
    const html = panel(thread({ window: { state: 'closing', closesAt: null, remainingMinutes: 135 } }))
    expect(html).toContain('data-testid="inbox-banner-closing"')
    expect(html).toContain('inbox.bannerClosing:{&quot;hours&quot;:2,&quot;minutes&quot;:15}')
  })

  it('window closed: the composer becomes the template panel; pending and unsupported templates are not sendable', () => {
    const templates: InboxTemplateDto[] = [
      { id: 't1', name: 'order_ready', language: 'zh_HK', category: 'UTILITY', status: 'approved', bodyText: 'Hi {{name}}', variables: ['name'], sendable: true },
      { id: 't2', name: 'promo', language: 'en', category: 'MARKETING', status: 'pending', bodyText: 'Hi', variables: [], sendable: false },
      { id: 't3', name: 'with_image', language: 'en', category: 'UTILITY', status: 'approved', bodyText: 'Hi', variables: [], sendable: false },
    ]
    const html = panel(thread({ window: { state: 'closed', closesAt: null, remainingMinutes: 0 } }), { templates })
    expect(html).toContain('data-testid="inbox-banner-closed"')
    expect(html).toContain('data-testid="inbox-template-panel"')
    expect(html).not.toContain('data-testid="inbox-composer"')
    expect(html).toMatch(/data-testid="inbox-template-t2"[^>]*disabled=""/)
    expect(html).toContain('data-testid="inbox-template-t2-not-sendable"')
    expect(html).toMatch(/data-testid="inbox-template-t3"[^>]*disabled=""/)
    expect(html).not.toMatch(/data-testid="inbox-template-t1"[^>]*disabled=""/)
    expect(html).toMatch(/data-testid="inbox-template-send"[^>]*disabled=""/)
  })

  it('template panel: empty list and load error states', () => {
    expect(renderToStaticMarkup(<TemplatePanel templates={[]} status="ready" onSend={noop} />)).toContain('data-testid="inbox-template-empty"')
    expect(renderToStaticMarkup(<TemplatePanel templates={[]} status="error" onSend={noop} />)).toContain('data-testid="inbox-template-load-error"')
  })

  it('W2c F7: a contact_us handover shows its own reason label, not the generic one', () => {
    const html = renderToStaticMarkup(<ThreadBanners conversation={thread({ awaitingStaff: true, handoffReason: 'contact_us' }).conversation} busy={false} onReopen={() => {}} />)
    expect(html).toContain('inbox.handoffReason.contact_us')
    expect(html).not.toContain('inbox.handoffReason.other')
    expect(lookup(en, 'inbox.handoffReason.contact_us')).toBe('the diner tapped Contact us')
    expect(lookup(zhHK, 'inbox.handoffReason.contact_us')).toBe('食客按了「聯絡我們」')
  })

  it('awaiting staff: banner with the reason; resolved: read-only with Reopen, no composer, no Retry', () => {
    expect(renderToStaticMarkup(<ThreadBanners conversation={thread({ awaitingStaff: true, handoffReason: 'keyword' }).conversation} busy={false} onReopen={() => {}} />))
      .toContain('data-testid="inbox-banner-awaiting"')
    const failed = msg({ id: 'f1', direction: 'out', author: 'staff', status: 'failed', statusError: '131026 x', retryable: true })
    const resolved = panel(thread({ resolved: true }, [failed]))
    expect(resolved).toContain('data-testid="inbox-banner-resolved"')
    expect(resolved).toContain('data-testid="inbox-banner-reopen"')
    expect(resolved).toContain('data-testid="inbox-reopen"')
    expect(resolved).not.toContain('data-testid="inbox-composer"')
    expect(resolved).not.toContain('data-testid="inbox-template-panel"')
    expect(resolved).not.toContain('data-testid="inbox-message-f1-retry"')
    expect(resolved).toContain('data-testid="inbox-message-f1-error"')
  })

  it('bubbles: author (staff name or Automated), ticks, template badge, purged placeholder, failed with Retry, day groups', () => {
    const messages = [
      msg({ id: 'a', sentAt: '2026-12-08T15:30:00Z' }),
      msg({ id: 'b', direction: 'out', author: 'automated', status: 'read', sentAt: '2026-12-08T15:31:00Z' }),
      msg({ id: 'c', direction: 'out', author: 'staff', staffName: 'amy', status: 'delivered', templateName: 'order_ready', sentAt: '2026-12-08T16:30:00Z' }),
      msg({ id: 'd', text: null, purged: true, sentAt: '2026-12-08T16:31:00Z' }),
      msg({ id: 'e', direction: 'out', author: 'staff', staffName: 'amy', status: 'failed', statusError: '131026 kapso_send_error', retryable: true, sentAt: '2026-12-08T16:32:00Z' }),
    ]
    const html = panel(thread({}, messages))
    expect(groupByDay(messages).map((g) => g.day)).toEqual(['2026-12-08', '2026-12-09'])
    expect(html).toContain('data-testid="inbox-day-2026-12-08"')
    expect(html).toContain('data-testid="inbox-day-2026-12-09"')
    expect(html).toContain('inbox.automated')
    expect(html).toContain('>amy<')
    expect(html).toMatch(/data-testid="inbox-message-b-status"[^>]*data-status="read"/)
    expect(html).toContain('data-testid="inbox-message-c-template"')
    expect(html).toContain('data-testid="inbox-message-d-purged"')
    expect(html).toContain('data-testid="inbox-message-e-retry"')
    expect(html).toContain('inbox.sendFailedLine:{&quot;error&quot;:&quot;131026 kapso_send_error&quot;}')
  })

  it('pending send shows a pending bubble with the typed text', () => {
    const html = renderToStaticMarkup(
      <InboxThreadPanel thread={thread()} messages={thread().messages} hasOlder loadingOlder={false} onLoadOlder={() => {}}
        composer={{ state: { ...EMPTY_COMPOSER, draft: '🍜 typed', sending: true }, dispatch: () => {}, submit: () => {} }}
        templates={{ status: 'ready', templates: [] }} onSendTemplate={noop} onRetry={noop} onResolve={noop} onReopen={noop} onOpenMember={() => {}} onBack={() => {}} onAssign={async () => null} assignees={[]} />
    )
    expect(html).toContain('data-testid="inbox-message-pending"')
    expect(html).toContain('🍜 typed')
    expect(html).toContain('data-testid="inbox-thread-older"')
  })

  it('customer info: a member gets a member link, a non-member the chip', () => {
    expect(panel(thread({ memberId: 'mem-1', memberName: 'Amy Chan' }))).toContain('data-testid="inbox-customer-member"')
    expect(panel(thread())).toContain('data-testid="inbox-customer-not-member"')
  })

  it('read helpers: newest inbound id; merges keep older pages and loaded rows', () => {
    expect(newestInbound([msg({ id: 'x' }), msg({ id: 'y', direction: 'out' })])).toBe('x')
    expect(newestInbound([msg({ direction: 'out' })])).toBeNull()
    expect(mergeMessages([msg({ id: 'o' }), msg({ id: 'n' })], [msg({ id: 'n', text: 'new' })]).map((m) => [m.id, m.text])).toEqual([['o', 'hi'], ['n', 'new']])
    const a = summary({ id: 'a' })
    const b = summary({ id: 'b' })
    expect(mergeConversations([a], [a, b], true).map((c) => c.id)).toEqual(['a', 'b'])
    expect(mergeConversations([a], [a, b], false).map((c) => c.id)).toEqual(['a'])
  })
})

describe('AC-5 list, views, page states and wiring', () => {
  it('views tabs: Open, Awaiting staff, Window closed, Failed, Resolved', () => {
    const html = renderToStaticMarkup(<InboxViewTabs view="failed" onChange={() => {}} />)
    for (const v of INBOX_VIEWS) expect(html).toContain(`data-testid="inbox-view-${v}"`)
    expect(html).toMatch(/aria-selected="true"[^>]*data-testid="inbox-view-failed"/)
  })

  it('row chips: unread, awaiting, window closing, failed, not a member; empty state', () => {
    const html = renderToStaticMarkup(<InboxConversationList conversations={[summary()]} selectedId={CID} onSelect={() => {}} hasMore onLoadMore={() => {}} loadingMore={false} now={new Date('2026-12-09T03:00:00Z')} />)
    for (const id of ['unread', 'awaiting', 'window', 'failed', 'not-member']) expect(html).toContain(`data-testid="inbox-row-${CID}-${id}"`)
    expect(html).toContain('data-state="closing"')
    expect(html).toContain('data-testid="inbox-list-more"')
    expect(html).toContain('>+999550000001<')
    expect(renderToStaticMarkup(<InboxConversationList conversations={[]} selectedId={null} onSelect={() => {}} hasMore={false} onLoadMore={() => {}} loadingMore={false} now={new Date()} />))
      .toContain('data-testid="inbox-list-empty"')
  })

  it('AC-12 inbox unavailable shows its own state and no data; loading, error and thread states', () => {
    expect(renderToStaticMarkup(<InboxPageState status="unavailable" onRetry={() => {}} />)).toContain('data-testid="inbox-unavailable"')
    expect(renderToStaticMarkup(<InboxPageState status="error" onRetry={() => {}} />)).toContain('data-testid="inbox-error"')
    expect(renderToStaticMarkup(<InboxPageState status="loading" onRetry={() => {}} />)).toContain('data-testid="inbox-loading"')
    for (const s of ['idle', 'loading', 'not_found', 'error'] as const) {
      expect(renderToStaticMarkup(<ThreadState status={s} onRetry={() => {}} onBack={() => {}} />)).toContain(`data-testid="inbox-thread-${s === 'not_found' ? 'not-found' : s}"`)
    }
  })

  it('AC-UI reachable: the sidebar Inbox entry points at /dashboard/inbox with the unread badge; none at zero or unknown', () => {
    const t = (k: string, vars?: Record<string, number>) => (vars ? `t:${k}:${vars.count}` : `t:${k}`)
    expect(inboxNavItem(t, 7)).toMatchObject({ label: 't:inbox', href: '/dashboard/inbox', badge: { count: 7, label: 't:inboxUnread:7', testId: 'nav-inbox-unread' } })
    expect(inboxNavItem(t, 0).badge).toBeUndefined()
    expect(inboxNavItem(t, null).badge).toBeUndefined()
  })

  it('W2d AC-UI the sidebar has no Inbox entry while the unread endpoint answers 404 (switched off) or has not answered', () => {
    const t = (k: string, vars?: Record<string, number>) => (vars ? `t:${k}:${vars.count}` : `t:${k}`)
    const off = inboxNavFrom({ status: 404, body: { error: 'not_found' } })
    expect(off).toEqual({ visible: false, unread: null })
    expect(inboxNavItems(t, off!)).toEqual([])
    expect(inboxNavItems(t, { visible: false, unread: null })).toEqual([])
    const on = inboxNavFrom({ status: 200, body: { total: 4 } })
    expect(inboxNavItems(t, on!)).toEqual([expect.objectContaining({ href: '/dashboard/inbox', badge: expect.objectContaining({ count: 4 }) })])
    // On but unavailable or forbidden: the entry stays, without a badge (W2 behaviour).
    for (const status of [503, 403, 500]) expect(inboxNavItems(t, inboxNavFrom({ status, body: null })!)).toEqual([expect.objectContaining({ badge: undefined })])
    // A network failure keeps the last answer.
    expect(inboxNavFrom({ status: 0, body: null })).toBeNull()
  })

  it('every inbox and nav key used here exists in en and zh-HK, and every error code has a sentence', () => {
    // Render each surface once more so every key is collected.
    panel(thread({ awaitingStaff: true, handoffReason: 'agent', window: { state: 'closing', closesAt: null, remainingMinutes: 10 }, memberId: 'm', memberName: 'x' }), { error: 'send_failed' })
    panel(thread({ window: { state: 'closed', closesAt: null, remainingMinutes: 0 } }), { templates: [{ id: 't', name: 'n', language: 'en', category: 'MARKETING', status: 'pending', bodyText: 'x', variables: [], sendable: false }] })
    renderToStaticMarkup(<InboxConversationList conversations={[summary({ chips: { unread: 1, awaitingStaff: true, window: 'closed', failed: true, notMember: true, resolved: true } })]} selectedId={null} onSelect={() => {}} hasMore onLoadMore={() => {}} loadingMore={false} now={new Date()} />)
    const keys = [...usedKeys, ...INBOX_ERROR_CODES.map((c) => `inbox.errors.${c}`), 'inbox.errors.generic', ...INBOX_VIEWS.map((v) => `inbox.views.${v}`),
      ...['keyword', 'agent', 'staff_reply', 'contact_us', 'other'].map((r) => `inbox.handoffReason.${r}`), ...['pending', 'sent', 'delivered', 'read', 'failed'].map((s) => `inbox.status.${s}`),
      'nav.inbox', 'nav.inboxUnread']
    for (const key of keys) {
      expect({ key, en: typeof lookup(en, key) }).toEqual({ key, en: 'string' })
      expect({ key, zh: typeof lookup(zhHK, key) }).toEqual({ key, zh: 'string' })
    }
  })
})
