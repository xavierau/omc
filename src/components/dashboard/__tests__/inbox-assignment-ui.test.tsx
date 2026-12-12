// INBOX-002 W2 (spec AC-1..AC-5, AC-7, UI Feedback States; threat R3):
// AC-UI-ASSIGN, AC-UI-SEND, AC-UI-VIEWS, AC-I18N and the draft half of
// AC-LIVE. The repo has no DOM test environment (no new dependency, R9), so
// each flow runs its pure step (assigner, composer reducer, thread merge) and
// renders the resulting state with react-dom/server.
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
import { INBOX_ASSIGNMENT_VIEWS, isInboxView } from '@/domain/inbox/inbox-views'
import { assigneesReadKey, composerReducer, EMPTY_COMPOSER, inboxErrorCode, listUrl, type ComposerState, type InboxAssigneeOption, type InboxLoadStatus } from '@/hooks/use-inbox'
import { assignBody, createAssigner, type AssignNotice, type PostResult } from '@/hooks/inbox-assignment'
import { threadAfterPoll, threadMessages } from '@/hooks/inbox-paging'
import { InboxThreadPanel } from '../inbox/inbox-thread'
import { InboxConversationList, InboxViewTabs, INBOX_TABS } from '../inbox/inbox-list'
import { AssignmentBar } from '../inbox/inbox-assignment'
import { composerMode, isStaleAfterChange, noticeSettled, refusalKey, refusalSettled } from '../inbox/inbox-assignee'
import { staleStep } from '@/hooks/use-clear-on-change'
import { LiveStatus } from '../inbox/inbox-screen'

const CID = '11111111-1111-4111-8111-111111111111'
const ME = 'cccccccc-0000-4000-8000-00000000000c'
const AMY = 'dddddddd-0000-4000-8000-00000000000d'
const LONG = 'María-José Fernández-de-la-Cruz Ñúñez-Østergård'

function msg(patch: Partial<InboxMessageDto> = {}): InboxMessageDto {
  return { id: 'm1', direction: 'in', author: 'diner', staffName: null, type: 'text', text: '我想訂位', purged: false, templateName: null, sentAt: '2026-12-11T02:00:00Z', status: null, statusError: null, retryable: false, media: null, ...patch }
}

type Conv = InboxThreadDto['conversation']
function thread(conversation: Partial<Conv> = {}, messages: InboxMessageDto[] = [msg()], olderCursor: string | null = null): InboxThreadDto {
  return {
    conversation: { id: CID, phone: '+999550000001', contactName: '陳大文', memberId: null, memberName: null, unread: 0, awaitingStaff: false, handoffReason: null, resolved: false, window: { state: 'open', closesAt: null, remainingMinutes: 1200 }, assigneeUserId: null, assigneeName: null, isMine: false, ...conversation },
    messages,
    olderCursor,
  }
}
const unassigned = () => thread()
const mine = (patch: Partial<Conv> = {}) => thread({ assigneeUserId: ME, assigneeName: 'me-staff', isMine: true, ...patch })
const amys = (patch: Partial<Conv> = {}) => thread({ assigneeUserId: AMY, assigneeName: LONG, isMine: false, ...patch })

const USERS: InboxAssigneeOption[] = [{ userId: ME, displayName: 'me-staff' }, { userId: AMY, displayName: LONG }]
const noop = async () => ({ ok: true, error: null, providerError: null })

function panel(t: InboxThreadDto, state: ComposerState = EMPTY_COMPOSER, messages: InboxMessageDto[] = t.messages) {
  return renderToStaticMarkup(
    <InboxThreadPanel thread={t} messages={messages} hasOlder={false} loadingOlder={false} onLoadOlder={() => {}}
      composer={{ state, dispatch: () => {}, submit: () => {} }} templates={{ status: 'ready', templates: [] }}
      onSendTemplate={noop} onRetry={noop} onResolve={noop} onReopen={noop} onOpenMember={() => {}} onBack={() => {}}
      onAssign={async () => null} assignees={USERS} />
  )
}
const count = (html: string, needle: string) => html.split(needle).length - 1
const chipOf = (html: string, testId: string) => new RegExp(`data-testid="${testId}" data-assignee="([a-z]+)"`).exec(html)?.[1]

/** A fake server for the assigner: answers each POST, then the thread the refresh would read. */
function server(answer: (body: ReturnType<typeof assignBody>) => { result: PostResult; after: InboxThreadDto }, start: InboxThreadDto) {
  const posts: Array<ReturnType<typeof assignBody>> = []
  let current = start
  let next = start
  let refreshes = 0
  const assigner = createAssigner(async (body) => {
    posts.push(body)
    const { result, after } = answer(body)
    next = after
    return result
  }, async () => {
    refreshes++
    current = next
  })
  return { assigner, posts, current: () => current, refreshes: () => refreshes }
}

beforeEach(() => usedKeys.clear())

describe('AC-UI-ASSIGN who holds it decides the composer and the chips (spec G2, G3, AC-1, AC-3)', () => {
  it('unassigned → text composer open, chip "Unassigned", the header offers Assign to me, no unassign', () => {
    const html = panel(unassigned())
    expect(html).toContain('data-testid="inbox-composer"')
    expect(html).not.toContain('data-testid="inbox-composer-locked"')
    expect(chipOf(html, 'inbox-thread-assignee')).toBe('unassigned')
    expect(html).toContain('inbox.assign.unassigned')
    expect(count(html, 'data-testid="inbox-assign-me"')).toBe(1)
    expect(html).not.toContain('data-testid="inbox-unassign"')
  })

  it('mine → text composer open, chip "Assigned to you", no Assign to me, unassign offered', () => {
    const html = panel(mine())
    expect(html).toContain('data-testid="inbox-composer"')
    expect(chipOf(html, 'inbox-thread-assignee')).toBe('you')
    expect(html).toContain('inbox.assign.you')
    expect(html).not.toContain('data-testid="inbox-assign-me"')
    expect(html).toContain('data-testid="inbox-unassign"')
  })

  it("another user's → inbox-composer-locked naming the holder, with one Assign to me; no text box, no template panel", () => {
    const html = panel(amys())
    expect(html).toContain('data-testid="inbox-composer-locked"')
    expect(html).not.toContain('data-testid="inbox-composer"')
    expect(html).not.toContain('data-testid="inbox-composer-input"')
    expect(html).toContain(`inbox.assign.named:${JSON.stringify({ name: LONG }).replace(/"/g, '&quot;')}`)
    expect(count(html, 'data-testid="inbox-assign-me"')).toBe(1)
    expect(chipOf(html, 'inbox-thread-assignee')).toBe('named')
    // The closed window still shows the lock, not the template panel.
    const closed = panel(amys({ window: { state: 'closed', closesAt: null, remainingMinutes: 0 } }))
    expect(closed).toContain('data-testid="inbox-composer-locked"')
    expect(closed).not.toContain('data-testid="inbox-template-panel"')
  })

  it('a holder without a display name reads "a colleague", never an id', () => {
    const html = panel(amys({ assigneeName: null }))
    expect(html).toContain('inbox.assign.colleague')
    expect(html).not.toContain(`>${AMY}<`)
    expect(chipOf(html, 'inbox-thread-assignee')).toBe('someone')
  })

  it("Assign to me sends {userId:'me', expectedAssigneeUserId: <holder shown>} (W1 r2 F2); 200 → refreshed and unlocked", async () => {
    const s = server(() => ({ result: { status: 200, body: { assigneeUserId: ME, assigneeName: 'me-staff' } }, after: mine() }), amys())
    expect(await s.assigner({ kind: 'me', expectedAssigneeUserId: AMY })).toBeNull()
    expect(s.posts).toEqual([{ userId: 'me', expectedAssigneeUserId: AMY }])
    expect(s.refreshes()).toBe(1)
    const html = panel(s.current())
    expect(html).toContain('data-testid="inbox-composer"')
    expect(html).not.toContain('data-testid="inbox-composer-locked"')
    expect(chipOf(html, 'inbox-thread-assignee')).toBe('you')
  })

  it("Assign to me on an unassigned conversation sends expectedAssigneeUserId null", async () => {
    const s = server(() => ({ result: { status: 200, body: {} }, after: mine() }), unassigned())
    await s.assigner({ kind: 'me', expectedAssigneeUserId: null })
    expect(s.posts).toEqual([{ userId: 'me', expectedAssigneeUserId: null }])
  })

  it("409 → 'Already assigned to <name>' and the state is refreshed (lost the race)", async () => {
    const winner = thread({ assigneeUserId: AMY, assigneeName: 'winner-zoe', isMine: false })
    const s = server(() => ({ result: { status: 409, body: { error: 'assigned_to_other', assigneeUserId: AMY, assigneeName: 'winner-zoe' } }, after: winner }), unassigned())
    const notice = await s.assigner({ kind: 'me', expectedAssigneeUserId: null })
    expect(notice).toEqual({ kind: 'race_lost', name: 'winner-zoe' })
    expect(s.refreshes()).toBe(1)
    const bar = renderToStaticMarkup(<AssignmentBar conversation={s.current().conversation} users={USERS} busy={false} notice={notice} onAssign={() => {}} />)
    expect(bar).toContain('data-testid="inbox-assign-notice"')
    expect(bar).toContain('inbox.assign.raceLost:{&quot;name&quot;:&quot;winner-zoe&quot;}')
    expect(panel(s.current())).toContain('data-testid="inbox-composer-locked"')
  })

  it('reassign → chip and header name the new assignee; my own composer locks', async () => {
    const s = server(() => ({ result: { status: 200, body: {} }, after: amys() }), mine())
    expect(await s.assigner({ kind: 'user', userId: AMY })).toBeNull()
    expect(s.posts).toEqual([{ userId: AMY }])
    const html = panel(s.current())
    expect(chipOf(html, 'inbox-thread-assignee')).toBe('named')
    expect(html).toContain('data-testid="inbox-composer-locked"')
    const row = renderToStaticMarkup(<InboxConversationList conversations={[summary({ assigneeUserId: AMY, assigneeName: LONG })]} selectedId={null} onSelect={() => {}} hasMore={false} loadingMore={false} onLoadMore={() => {}} now={new Date()} />)
    expect(chipOf(row, `inbox-assignee-chip-${CID}`)).toBe('named')
    expect(row).toContain(`title="inbox.assign.named:`)
  })

  it('unassign → chip "Unassigned", composer open to all, the header offers Assign to me again', async () => {
    const s = server(() => ({ result: { status: 200, body: {} }, after: unassigned() }), amys())
    expect(await s.assigner({ kind: 'nobody' })).toBeNull()
    expect(s.posts).toEqual([{ userId: null }])
    const html = panel(s.current())
    expect(chipOf(html, 'inbox-thread-assignee')).toBe('unassigned')
    expect(html).toContain('data-testid="inbox-composer"')
    expect(html).toContain('data-testid="inbox-assign-me"')
  })

  it('a double click on Assign to me sends one request', async () => {
    let release: (r: PostResult) => void = () => {}
    const posts: unknown[] = []
    const assigner = createAssigner((body) => {
      posts.push(body)
      return new Promise<PostResult>((resolve) => (release = resolve))
    }, async () => {})
    const first = assigner({ kind: 'me', expectedAssigneeUserId: AMY })
    const second = assigner({ kind: 'me', expectedAssigneeUserId: AMY })
    expect(await second).toBeNull()
    release({ status: 200, body: {} })
    await first
    expect(posts).toHaveLength(1)
    // The next click after the answer goes through.
    const third = assigner({ kind: 'nobody' })
    release({ status: 200, body: {} })
    await third
    expect(posts).toHaveLength(2)
  })

  it("refusals: reassign 422 → \"Couldn't reassign\" with Retry; unassign failure → \"Couldn't unassign\"; buttons disabled while busy", async () => {
    const s = server((b) => ({ result: { status: b.userId === null ? 500 : 422, body: { error: 'invalid_assignee' } }, after: mine() }), mine())
    const reassign = (await s.assigner({ kind: 'user', userId: AMY })) as AssignNotice
    expect(reassign).toEqual({ kind: 'failed', request: { kind: 'user', userId: AMY } })
    const unassign = (await s.assigner({ kind: 'nobody' })) as AssignNotice
    const bar = (notice: AssignNotice, busy = false) => renderToStaticMarkup(<AssignmentBar conversation={mine().conversation} users={USERS} busy={busy} notice={notice} onAssign={() => {}} />)
    expect(bar(reassign)).toContain('inbox.assign.reassignFailed')
    expect(bar(reassign)).toContain('data-testid="inbox-assign-retry"')
    expect(bar(unassign)).toContain('inbox.assign.unassignFailed')
    expect(bar(unassign, true)).toMatch(/data-testid="inbox-unassign"[^>]*disabled=""/)
    expect(bar(unassign, true)).toMatch(/data-testid="inbox-reassign-picker"[^>]*disabled=""/)
  })

  it('the reassign picker lists this restaurant\'s users by display name; the current holder is marked and disabled; no email', () => {
    const html = renderToStaticMarkup(<AssignmentBar conversation={amys().conversation} users={USERS} busy={false} notice={null} onAssign={() => {}} />)
    expect(html).toContain('data-testid="inbox-reassign-picker"')
    expect(html).toContain(`<option value="${ME}">me-staff</option>`)
    expect(html).toMatch(new RegExp(`<option value="${AMY}" disabled="">${LONG} \\(inbox.assign.current\\)</option>`))
    expect(html).not.toContain('@')
    const loading = renderToStaticMarkup(<AssignmentBar conversation={amys().conversation} users={null} busy={false} notice={null} onAssign={() => {}} />)
    expect(loading).toMatch(/data-testid="inbox-reassign-picker"[^>]*disabled=""/)
  })

  it('a resolved conversation held by someone else keeps a way to take it (header Assign to me), and no composer', () => {
    const html = panel(amys({ resolved: true }))
    expect(composerMode(amys({ resolved: true }).conversation)).toBe('none')
    expect(html).not.toContain('data-testid="inbox-composer-locked"')
    expect(count(html, 'data-testid="inbox-assign-me"')).toBe(1)
  })
})

describe('AC-UI-SEND the send paths (spec G3, AC-3, UI Feedback States)', () => {
  it('send on unassigned → the bubble shows and the header reads "Assigned to you"', () => {
    const sending = composerReducer(composerReducer(EMPTY_COMPOSER, { type: 'edit', draft: '7 點 4 位 OK' }), { type: 'send' })
    expect(panel(unassigned(), sending)).toContain('data-testid="inbox-message-pending"')
    const sent = composerReducer(sending, { type: 'sent' })
    const after = mine({}, )
    after.messages = [msg(), msg({ id: 'm2', direction: 'out', author: 'staff', staffName: 'me-staff', text: '7 點 4 位 OK', status: 'sent' })]
    const html = panel(after, sent)
    expect(html).toContain('data-testid="inbox-message-m2"')
    expect(html).toContain('7 點 4 位 OK')
    expect(chipOf(html, 'inbox-thread-assignee')).toBe('you')
    expect(html).toContain('>inbox.assign.you<')
  })

  it("send 409 assigned_to_other → the draft is kept and the composer locks, naming the holder; Assign to me brings the draft back", () => {
    const typed = '  今晚 7 點，4 位 🙏 '
    const sending = composerReducer(composerReducer(EMPTY_COMPOSER, { type: 'edit', draft: typed }), { type: 'send' })
    const code = inboxErrorCode({ status: 409, body: { error: 'assigned_to_other', assigneeUserId: AMY, assigneeName: LONG } })
    expect(code).toBe('assigned_to_other')
    const refused = composerReducer(sending, { type: 'failed', error: code, providerError: null })
    expect(refused).toMatchObject({ draft: typed, sending: false, error: 'assigned_to_other' })
    const locked = panel(amys(), refused)
    expect(locked).toContain('data-testid="inbox-composer-locked"')
    expect(locked).toContain('data-testid="inbox-composer-locked-raced"')
    expect(locked).toContain('inbox.assign.raceLost')
    expect(locked).toContain('inbox.assign.draftKept')
    expect(locked).not.toContain('data-testid="inbox-message-pending"')
    // Taken over: the refusal is cleared, the exact draft is back in the box.
    const cleared = composerReducer(refused, { type: 'clear_error' })
    expect(cleared).toEqual({ draft: typed, sending: false, error: null, providerError: null })
    const unlocked = panel(mine(), cleared)
    expect(unlocked).toContain(`>${typed}</textarea>`)
    expect(unlocked).not.toContain('data-testid="inbox-composer-error"')
  })

  it('send 409 conversation_resolved → the resolved state (banner + Reopen, no composer); the draft stays in memory', () => {
    const sending = composerReducer(composerReducer(EMPTY_COMPOSER, { type: 'edit', draft: 'keep me' }), { type: 'send' })
    const refused = composerReducer(sending, { type: 'failed', error: inboxErrorCode({ status: 409, body: { error: 'conversation_resolved' } }), providerError: null })
    expect(refused.draft).toBe('keep me')
    const html = panel(mine({ resolved: true }), refused)
    expect(html).toContain('data-testid="inbox-banner-resolved"')
    expect(html).toContain('data-testid="inbox-reopen"')
    expect(html).not.toContain('data-testid="inbox-composer"')
    expect(html).not.toContain('data-testid="inbox-composer-locked"')
  })
})

/** ThreadColumn's F5 effect, step by step: records the conversation the refusal showed against, clears once it changed. */
function refusalEffect() {
  let seen: string | null = null
  return (state: ComposerState, conversation: InboxThreadDto['conversation']): ComposerState => {
    const step = staleStep(seen, { showing: isStaleAfterChange(state.error), key: refusalKey(conversation), settled: refusalSettled(state.error, conversation) })
    seen = step.seen
    return step.stale ? composerReducer(state, { type: 'clear_error' }) : state
  }
}

describe('AC-F5 a stale-looking refusal clears only when the conversation changed since it showed (W2 r2 F5)', () => {
  const typed = 'María-José, 今晚 7 點 🙏'
  const refusedOn = (error: string) =>
    composerReducer(composerReducer(composerReducer(EMPTY_COMPOSER, { type: 'edit', draft: typed }), { type: 'send' }), { type: 'failed', error, providerError: null })

  it('409 assigned_to_other with a failed refresh: the screen still shows it unassigned, and the error stays', () => {
    const effect = refusalEffect()
    const stale = unassigned() // the refresh after the 409 failed, so this is still what the screen shows
    let state = effect(refusedOn('assigned_to_other'), stale.conversation)
    state = effect(state, stale.conversation) // a re-render
    state = effect(state, unassigned().conversation) // another failed refresh: same holder, same resolved
    expect(state.error).toBe('assigned_to_other')
    expect(composerMode(stale.conversation)).toBe('text') // the W2 rule (text mode → clear) would have dropped it here
    expect(panel(stale, state)).toContain('data-testid="inbox-composer-error"')
  })

  it('then a refresh shows the assignee changed to me: the error clears and the draft is kept', () => {
    const effect = refusalEffect()
    let state = effect(refusedOn('assigned_to_other'), unassigned().conversation)
    state = effect(state, mine().conversation)
    expect(state).toEqual({ draft: typed, sending: false, error: null, providerError: null })
    const html = panel(mine(), state)
    expect(html).toContain(`>${typed}</textarea>`)
    expect(html).not.toContain('data-testid="inbox-composer-error"')
  })

  it('the usual path: refresh shows the holder (locked, raced line); taking it over clears; a reopen clears conversation_resolved', () => {
    const effect = refusalEffect()
    let state = effect(refusedOn('assigned_to_other'), amys().conversation)
    expect(panel(amys(), state)).toContain('data-testid="inbox-composer-locked-raced"')
    state = effect(state, mine().conversation)
    expect(state.error).toBeNull()
    const reopen = refusalEffect()
    let resolved = reopen(refusedOn('conversation_resolved'), mine({ resolved: true }).conversation)
    resolved = reopen(resolved, mine({ resolved: true }).conversation)
    expect(resolved.error).toBe('conversation_resolved')
    expect(reopen(resolved, mine().conversation)).toMatchObject({ draft: typed, error: null })
  })

  it('other errors are never cleared by a conversation change (the user clears them by editing)', () => {
    const effect = refusalEffect()
    let state = effect(refusedOn('send_failed'), unassigned().conversation)
    state = effect(state, mine().conversation)
    expect(state.error).toBe('send_failed')
  })
})

describe('AC-NITS F6 the assign notice clears when the holder changes (W2 r2 F6)', () => {
  it('race-lost notice shown against Amy stays through re-renders, and clears once the holder is someone else', () => {
    const notice: AssignNotice = { kind: 'race_lost', name: LONG }
    const at = (c: InboxThreadDto['conversation']) => ({ showing: true, key: c.assigneeUserId ?? '', settled: noticeSettled(notice, c) })
    let step = staleStep(null, at(amys().conversation))
    step = staleStep(step.seen, at(amys().conversation))
    expect(step.stale).toBe(false)
    const shown = renderToStaticMarkup(<AssignmentBar conversation={amys().conversation} users={USERS} busy={false} notice={notice} onAssign={() => {}} />)
    expect(shown).toContain('data-testid="inbox-assign-notice"')
    step = staleStep(step.seen, at(mine().conversation))
    expect(step).toEqual({ seen: null, stale: true })
    const after = renderToStaticMarkup(<AssignmentBar conversation={mine().conversation} users={USERS} busy={false} notice={null} onAssign={() => {}} />)
    expect(after).not.toContain('data-testid="inbox-assign-notice"')
  })

  it('the failed notice (Retry) clears too when the conversation is unassigned meanwhile; no notice → nothing to clear', () => {
    const failed: AssignNotice = { kind: 'failed', request: { kind: 'nobody' } }
    const at = (c: InboxThreadDto['conversation']) => ({ showing: true, key: c.assigneeUserId ?? '', settled: noticeSettled(failed, c) })
    let step = staleStep(null, at(mine().conversation))
    step = staleStep(step.seen, at(unassigned().conversation))
    expect(step.stale).toBe(true)
    expect(staleStep(null, { showing: false, key: ME, settled: true })).toEqual({ seen: null, stale: false })
  })
})

describe('AC-NITS N4 a refusal or notice is never cleared by the refresh that shows the very change it reports (W2 r3 N4)', () => {
  const typed = 'María-José, 今晚 7 點 🙏'
  const refusedOn = (error: string) =>
    composerReducer(composerReducer(composerReducer(EMPTY_COMPOSER, { type: 'edit', draft: typed }), { type: 'send' }), { type: 'failed', error, providerError: null })

  it('assigned_to_other recorded against a stale "unassigned" snapshot survives the refresh that shows holder=B, and clears when it becomes mine', () => {
    const effect = refusalEffect()
    let state = effect(refusedOn('assigned_to_other'), unassigned().conversation)
    state = effect(state, amys().conversation) // the refresh that shows what the refusal reports
    expect(state.error).toBe('assigned_to_other')
    expect(panel(amys(), state)).toContain('data-testid="inbox-composer-locked-raced"')
    state = effect(state, amys().conversation)
    expect(state.error).toBe('assigned_to_other')
    state = effect(state, mine().conversation)
    expect(state).toEqual({ draft: typed, sending: false, error: null, providerError: null })
  })

  it('recorded against a stale "mine" snapshot: holder=B keeps it, taking it back clears it', () => {
    const effect = refusalEffect()
    let state = effect(refusedOn('assigned_to_other'), mine().conversation)
    state = effect(state, amys().conversation)
    expect(state.error).toBe('assigned_to_other')
    state = effect(state, mine().conversation)
    expect(state.error).toBeNull()
  })

  it('assigned_to_other is not cleared by the conversation becoming unassigned (only by it becoming mine)', () => {
    const effect = refusalEffect()
    let state = effect(refusedOn('assigned_to_other'), amys().conversation)
    state = effect(state, unassigned().conversation)
    expect(state.error).toBe('assigned_to_other')
  })

  it('conversation_resolved shown against a stale open snapshot: the refresh that shows it resolved keeps it; a reopen clears it', () => {
    const effect = refusalEffect()
    let state = effect(refusedOn('conversation_resolved'), mine().conversation)
    state = effect(state, mine({ resolved: true }).conversation)
    expect(state.error).toBe('conversation_resolved')
    state = effect(state, mine().conversation)
    expect(state).toMatchObject({ draft: typed, error: null })
  })

  it('race_lost notice against a stale unassigned snapshot survives holder=B; clears when unassigned, or when mine', () => {
    const notice: AssignNotice = { kind: 'race_lost', name: LONG }
    const at = (c: InboxThreadDto['conversation']) => ({ showing: true, key: c.assigneeUserId ?? '', settled: noticeSettled(notice, c) })
    let step = staleStep(null, at(unassigned().conversation))
    step = staleStep(step.seen, at(amys().conversation))
    expect(step.stale).toBe(false)
    expect(staleStep(step.seen, at(unassigned().conversation)).stale).toBe(true)
    expect(staleStep(step.seen, at(mine().conversation)).stale).toBe(true)
  })
})

/**
 * useInboxAssignees' effect rule: React runs the read again when its deps [restaurant, readKey] change and
 * readKey is set. Each step is one render: the status the hook holds and the conversation open in it.
 */
function assigneeReads(renders: Array<{ status: InboxLoadStatus | null; open: string | null }>): number {
  let previous: string | null = null
  let reads = 0
  for (const r of renders) {
    const readKey = assigneesReadKey(r.status, r.open)
    if (readKey !== null && readKey !== previous) reads++
    previous = readKey
  }
  return reads
}
const C2 = '22222222-2222-4222-8222-222222222222'
const C3 = '33333333-3333-4333-8333-333333333333'
const C4 = '44444444-4444-4444-8444-444444444444'
const pickerDisabled = (status: InboxLoadStatus) => {
  const users = status === 'ready' ? USERS : null // InboxScreen's mapping
  const html = renderToStaticMarkup(<AssignmentBar conversation={mine().conversation} users={users} busy={false} notice={null} onAssign={() => {}} />)
  return /<select[^>]*data-testid="inbox-reassign-picker"[^>]*disabled=""/.test(html)
}

describe('AC-R3 the staff list is read again after an error, still once when ready (W2 r3 R3)', () => {
  it('the first read errors; opening another conversation triggers exactly one new read; the picker becomes enabled', () => {
    const first = [{ status: null, open: CID }, { status: 'error' as const, open: CID }, { status: 'error' as const, open: CID }]
    expect(assigneeReads(first)).toBe(1)
    expect(pickerDisabled('error')).toBe(true)
    const thenOpen = [...first, { status: 'error' as const, open: C2 }, { status: 'error' as const, open: C2 }]
    expect(assigneeReads(thenOpen)).toBe(2)
    const answered = [...thenOpen, { status: 'ready' as const, open: C2 }, { status: 'ready' as const, open: C3 }]
    expect(assigneeReads(answered)).toBe(2)
    expect(pickerDisabled('ready')).toBe(false)
  })

  it('back to the list and into the same conversation after an error also reads again', () => {
    expect(assigneeReads([{ status: null, open: CID }, { status: 'error', open: CID }, { status: 'error', open: null }, { status: 'error', open: CID }])).toBe(2)
  })

  it('a ready result is read once across 3 thread switches (F8 stays)', () => {
    const renders = [{ status: null, open: CID }, { status: 'ready' as const, open: CID }, { status: 'ready' as const, open: C2 }, { status: 'ready' as const, open: C3 }, { status: 'ready' as const, open: C4 }]
    expect(assigneeReads(renders)).toBe(1)
    expect(assigneesReadKey('ready', C2)).toBeNull()
    expect(assigneesReadKey(null, null)).toBeNull()
  })
})

function summary(patch: Partial<InboxConversationSummaryDto> = {}): InboxConversationSummaryDto {
  return {
    id: CID, phone: '+999550000001', contactName: '陳大文', memberId: null, memberName: null, lastMessageAt: '2026-12-11T02:00:00Z',
    preview: { direction: 'in', automated: false, type: 'text', text: '我想訂位', purged: false, templateName: null, status: null, media: null },
    chips: { unread: 1, awaitingStaff: false, window: 'open', failed: false, notMember: false, resolved: false },
    assigneeUserId: null, assigneeName: null, isMine: false, ...patch,
  }
}

describe('AC-UI-VIEWS Mine and Unassigned (spec AC-5)', () => {
  it('the tabs show Mine and Unassigned right after Open, then the slice-1 views', () => {
    expect(INBOX_TABS).toEqual(['open', 'mine', 'unassigned', 'awaiting_staff', 'window_closed', 'failed', 'resolved'])
    const html = renderToStaticMarkup(<InboxViewTabs view="mine" onChange={() => {}} />)
    expect(html).toContain('data-testid="inbox-view-mine"')
    expect(html).toContain('data-testid="inbox-view-unassigned"')
    expect(html).toMatch(/aria-selected="true"[^>]*data-testid="inbox-view-mine"/)
  })

  it('each view filters on the server through ?view=mine|unassigned', () => {
    for (const v of INBOX_ASSIGNMENT_VIEWS) {
      expect(isInboxView(v)).toBe(true)
      expect(listUrl(v, null)).toBe(`/api/dashboard/inbox?view=${v}`)
    }
  })

  it('their own empty states; the slice-1 views keep the generic one', () => {
    const empty = (view?: 'mine' | 'unassigned' | 'failed') => renderToStaticMarkup(<InboxConversationList view={view} conversations={[]} selectedId={null} onSelect={() => {}} hasMore={false} loadingMore={false} onLoadMore={() => {}} now={new Date()} />)
    expect(empty('mine')).toContain('inbox.emptyMineTitle')
    expect(empty('mine')).toContain('data-view="mine"')
    expect(empty('unassigned')).toContain('inbox.emptyUnassignedTitle')
    expect(empty('failed')).toContain('inbox.emptyTitle')
  })

  it('rows carry the assignee chip: you / a name / unassigned', () => {
    const rows = renderToStaticMarkup(<InboxConversationList conversations={[
      summary({ id: 'r-mine', assigneeUserId: ME, assigneeName: 'me-staff', isMine: true }),
      summary({ id: 'r-amy', assigneeUserId: AMY, assigneeName: LONG }),
      summary({ id: 'r-none' }),
    ]} selectedId={null} onSelect={() => {}} hasMore={false} loadingMore={false} onLoadMore={() => {}} now={new Date()} />)
    expect(chipOf(rows, 'inbox-assignee-chip-r-mine')).toBe('you')
    expect(chipOf(rows, 'inbox-assignee-chip-r-amy')).toBe('named')
    expect(chipOf(rows, 'inbox-assignee-chip-r-none')).toBe('unassigned')
  })
})

describe('AC-LIVE (draft) a refetch while typing keeps the draft and adds no duplicate bubble (spec AC-7)', () => {
  it('a live refetch carrying the same message plus a new one: each bubble once, the draft untouched', () => {
    const typing: ComposerState = { draft: '正在輸入…半句', sending: false, error: null, providerError: null }
    const before = mine({}, )
    const loaded = { older: [], latest: before.messages, olderCursor: null }
    const fresh = mine()
    fresh.messages = [msg(), msg({ id: 'm2', text: '仲有位嗎？', sentAt: '2026-12-11T02:01:00Z' })]
    const merged = threadMessages(threadAfterPoll(loaded, fresh))
    const html = panel(fresh, typing, merged)
    expect(count(html, 'data-testid="inbox-message-m1"')).toBe(1)
    expect(count(html, 'data-testid="inbox-message-m2"')).toBe(1)
    expect(html).toContain('>正在輸入…半句</textarea>')
    // A second identical refetch changes nothing.
    const again = threadMessages(threadAfterPoll({ older: [], latest: merged, olderCursor: null }, fresh))
    expect(again.map((m) => m.id)).toEqual(['m1', 'm2'])
  })

  it('the reconnecting banner shows only while not live', () => {
    expect(renderToStaticMarkup(<LiveStatus state="reconnecting" />)).toContain('data-testid="inbox-live-status"')
    expect(renderToStaticMarkup(<LiveStatus state="reconnecting" />)).toContain('inbox.liveReconnecting')
    expect(renderToStaticMarkup(<LiveStatus state="live" />)).toBe('')
    expect(renderToStaticMarkup(<LiveStatus state="connecting" />)).toBe('')
  })
})

describe('AC-I18N every key the W2 surfaces use exists in en and zh-HK', () => {
  function lookup(messages: unknown, path: string): unknown {
    return path.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), messages)
  }
  it('renders every W2 state, then checks each key in both files', () => {
    panel(unassigned())
    panel(mine())
    panel(amys())
    panel(amys({ assigneeName: null }), { ...EMPTY_COMPOSER, error: 'assigned_to_other' })
    renderToStaticMarkup(<AssignmentBar conversation={mine().conversation} users={null} busy={false} notice={{ kind: 'race_lost', name: null }} onAssign={() => {}} />)
    for (const request of [{ kind: 'me', expectedAssigneeUserId: null }, { kind: 'user', userId: AMY }, { kind: 'nobody' }] as const) {
      renderToStaticMarkup(<AssignmentBar conversation={mine().conversation} users={USERS} busy={false} notice={{ kind: 'failed', request }} onAssign={() => {}} />)
    }
    for (const view of ['mine', 'unassigned'] as const) renderToStaticMarkup(<InboxConversationList view={view} conversations={[]} selectedId={null} onSelect={() => {}} hasMore={false} loadingMore={false} onLoadMore={() => {}} now={new Date()} />)
    renderToStaticMarkup(<InboxViewTabs view="open" onChange={() => {}} />)
    renderToStaticMarkup(<LiveStatus state="reconnecting" />)
    const keys = [...usedKeys, 'inbox.errors.assigned_to_other', 'inbox.assign.someone']
    expect(keys).toEqual(expect.arrayContaining(['inbox.assign.lockedHint', 'inbox.assign.raceLost', 'inbox.assign.unassignFailed', 'inbox.views.mine', 'inbox.liveReconnecting']))
    for (const key of keys) {
      expect({ key, en: typeof lookup(en, key) }).toEqual({ key, en: 'string' })
      expect({ key, zh: typeof lookup(zhHK, key) }).toEqual({ key, zh: 'string' })
    }
  })

  it('R8 (slice 1) the new components render names as text: no dangerouslySetInnerHTML', async () => {
    const { readFileSync } = await import('node:fs')
    for (const file of ['inbox-assignment.tsx', 'inbox-assignee.ts', 'inbox-screen.tsx']) {
      expect(readFileSync(`src/components/dashboard/inbox/${file}`, 'utf8')).not.toContain('dangerouslySetInnerHTML')
    }
    const html = panel(amys({ assigneeName: '<img src=x onerror=alert(1)>' }))
    expect(html).not.toContain('<img src=x')
  })
})
