'use client'

/**
 * INBOX-001 W2: the staff inbox in the browser. The list and the open thread
 * poll every 10 s while the live channel is down (INBOX-002 W2: live updates,
 * the live safety refetch and the catch-up on a visible tab come from
 * use-inbox-live.ts); the sidebar badge polls every 30 s. A 503
 * is "inbox unavailable" (INBOX_ENCRYPTION_KEY missing, AC-12): no data shown.
 * Sends never clear the draft unless the server says the message went out (AC-8).
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { useTenant } from '@/hooks/use-tenant'
import type { InboxView } from '@/domain/inbox/inbox-views'
import type { InboxConversationSummaryDto, InboxMessageDto, InboxThreadDto } from '@/application/inbox/inbox-dto'
import type { InboxTemplateDto } from '@/application/inbox/read-inbox'
import { createReadTracker, type ReadTracker } from './inbox-timing'
import { listAfterMore, listAfterPoll, threadAfterOlder, threadAfterPoll, threadMessages, walkListPages, type ListWindow } from './inbox-paging'
import { createAssigner, type Assigner } from './inbox-assignment'
import { createRefreshGate, refreshLatest, refreshList, scheduleWindowRefetch } from './inbox-refresh'

export { mergeConversations, mergeMessages } from './inbox-paging'

export const INBOX_POLL_MS = 10_000
export const INBOX_BADGE_POLL_MS = 30_000

export type InboxLoadStatus = 'loading' | 'ready' | 'unavailable' | 'forbidden' | 'not_found' | 'error'

export interface JsonResult {
  status: number
  body: unknown
}

async function requestJson(url: string, init?: { body: unknown }): Promise<JsonResult> {
  try {
    const res = await fetch(url, init ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(init.body) } : { cache: 'no-store' })
    return { status: res.status, body: await res.json().catch(() => null) }
  } catch {
    return { status: 0, body: null }
  }
}

export function inboxLoadStatus(status: number): InboxLoadStatus {
  if (status === 200) return 'ready'
  if (status === 503) return 'unavailable'
  if (status === 403) return 'forbidden'
  if (status === 404) return 'not_found'
  return 'error'
}

/** The server's error code for a refused action ("network" when the request never landed). */
export function inboxErrorCode(result: JsonResult): string {
  if (result.status === 0) return 'network'
  const code = (result.body as { error?: unknown } | null)?.error
  return typeof code === 'string' ? code : 'internal_error'
}

/**
 * Polls `tick` every `ms` while the tab is visible and, with `onVisible`, once when it becomes visible again
 * (the inbox list and thread leave that to the live controller, which catches up in every state: W2 r2 F4).
 */
function usePoll(tick: () => void, ms: number, enabled: boolean, onVisible = true) {
  const latest = useRef(tick)
  useEffect(() => {
    latest.current = tick
  }, [tick])
  useEffect(() => {
    if (!enabled) return
    const run = () => {
      if (document.visibilityState === 'visible') latest.current()
    }
    const timer = setInterval(run, ms)
    if (onVisible) document.addEventListener('visibilitychange', run)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', run)
    }
  }, [ms, enabled, onVisible])
}

interface ListState extends ListWindow {
  key: string
  status: InboxLoadStatus
}

/** INBOX-002 W2: `live` = the live channel is SUBSCRIBED, so the 10 s poll pauses (AC-9). */
export interface InboxPollOptions {
  live?: boolean
}

export const listUrl = (view: InboxView, before: string | null) =>
  `/api/dashboard/inbox?view=${view}${before ? `&before=${encodeURIComponent(before)}` : ''}`

export function useInboxList(view: InboxView, { live = false }: InboxPollOptions = {}) {
  const { restaurantId } = useTenant()
  const key = `${restaurantId ?? ''}|${view}`
  const [state, setState] = useState<ListState | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  // W2e (review r2 #3): a poll reads again every page loaded so far for this key.
  const loadedPages = useRef({ key, pages: 1 })
  // INBOX-002 W2 r2 F2: an older response never overwrites a newer one; a read overtaken by "load more" reads again.
  const [gate] = useState(createRefreshGate)

  const refresh = useCallback(() => refreshList({
    gate,
    pages: () => (loadedPages.current.key === key ? loadedPages.current.pages : 1),
    load: (requested) => walkListPages((before) => requestJson(listUrl(view, before)), requested),
    apply: (walk) => {
      const status = inboxLoadStatus(walk.status)
      setState((prev) => {
        const same = prev?.key === key ? prev : null
        if (status !== 'ready') return same && same.status === 'ready' && status === 'error' ? same : { key, status, conversations: [], nextCursor: null, pages: 1 }
        const next = listAfterPoll(same, walk)
        return next ? { key, status, ...next } : same
      })
    },
  }), [key, view, gate])

  useEffect(() => {
    let active = true
    void (async () => {
      if (active) await refresh()
    })()
    return () => {
      active = false
    }
  }, [refresh])
  usePoll(() => void refresh(), INBOX_POLL_MS, !live && state?.key === key && state.status === 'ready', false)

  const loadMore = useCallback(async () => {
    if (!state?.nextCursor || loadingMore) return
    setLoadingMore(true)
    const res = await requestJson(listUrl(view, state.nextCursor))
    setLoadingMore(false)
    if (res.status !== 200) return
    const body = res.body as { conversations: InboxConversationSummaryDto[]; nextCursor: string | null }
    // F2: a refresh in flight now sees one more page loaded, and reads again.
    loadedPages.current = { key, pages: (loadedPages.current.key === key ? loadedPages.current.pages : 1) + 1 }
    setState((prev) => prev && prev.key === key ? { ...prev, ...listAfterMore(prev, body) } : prev)
  }, [state, loadingMore, view, key])

  const current = state?.key === key ? state : null
  useEffect(() => {
    loadedPages.current = { key, pages: current?.pages ?? 1 }
  }, [key, current?.pages])
  return {
    status: current?.status ?? 'loading',
    conversations: current?.conversations ?? [],
    hasMore: Boolean(current?.nextCursor),
    loadingMore,
    loadMore,
    reload: refresh,
  }
}

interface ThreadState {
  id: string
  status: InboxLoadStatus
  thread: InboxThreadDto | null
  older: InboxMessageDto[]
  olderCursor: string | null
}

export interface ActionResult {
  ok: boolean
  error: string | null
  providerError: string | null
}

function actionResult(res: JsonResult): ActionResult {
  if (res.status === 200) return { ok: true, error: null, providerError: null }
  const providerError = (res.body as { providerError?: unknown } | null)?.providerError
  return { ok: false, error: inboxErrorCode(res), providerError: typeof providerError === 'string' ? providerError : null }
}

/** The newest diner message in what the staff member is looking at (AC-9: read up to it). */
export function newestInbound(messages: InboxMessageDto[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].direction === 'in') return messages[i].id
  return null
}

export function useInboxThread(conversationId: string | null, onChanged: () => void, { live = false }: InboxPollOptions = {}) {
  const [state, setState] = useState<ThreadState | null>(null)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const reads = useRef<ReadTracker>(createReadTracker())
  // INBOX-002 W2 r2 F2: an older response never overwrites a newer one.
  const [gate] = useState(createRefreshGate)

  const refresh = useCallback(async () => {
    if (!conversationId) return
    await refreshLatest(gate, () => requestJson(`/api/dashboard/inbox/${conversationId}`), (res) => {
      const status = inboxLoadStatus(res.status)
      setState((prev) => {
        const same = prev?.id === conversationId ? prev : null
        if (status !== 'ready') return same && same.status === 'ready' && status === 'error' ? same : { id: conversationId, status, thread: null, older: [], olderCursor: null }
        const thread = res.body as InboxThreadDto
        // W2e (review r2 #1): the previous newest page joins the older pages, so no message drops out between them.
        const loaded = same?.thread ? { older: same.older, latest: same.thread.messages, olderCursor: same.olderCursor } : null
        const { older, olderCursor } = threadAfterPoll(loaded, thread)
        return { id: conversationId, status, thread, older, olderCursor }
      })
    })
  }, [conversationId, gate])

  useEffect(() => {
    reads.current.reset()
    let active = true
    void (async () => {
      if (active) await refresh()
    })()
    return () => {
      active = false
    }
  }, [refresh])
  usePoll(() => void refresh(), INBOX_POLL_MS, !live && state?.id === conversationId && state?.status === 'ready', false)

  const current = state?.id === conversationId ? state : null
  // F1: the window changing state (closing, closed) changes the composer; refetch then, signal or not.
  // W2 r3 R1: armed again after every applied snapshot, so a boundary refetch that came back unchanged retries.
  const snapshot = current?.thread ?? null
  useEffect(() => (snapshot ? scheduleWindowRefetch(snapshot.conversation.window, () => void refresh()) : undefined), [snapshot, refresh])
  const messages = current?.thread ? threadMessages({ older: current.older, latest: current.thread.messages, olderCursor: current.olderCursor }) : []

  // AC-9: read up to the newest diner message shown, once per newest message.
  // W2c F9: a failed POST is forgotten, so the next poll (a new thread object) sends it again.
  const unread = current?.thread?.conversation.unread ?? 0
  const newest = newestInbound(messages)
  const polled = current?.thread
  useEffect(() => {
    if (!conversationId || !newest || !reads.current.shouldRead(newest, unread)) return
    void requestJson(`/api/dashboard/inbox/${conversationId}/read`, { body: { upToMessageId: newest } }).then((res) => {
      if (res.status === 200) onChanged()
      else reads.current.failed(newest)
    })
  }, [conversationId, unread, newest, onChanged, polled])

  const loadOlder = useCallback(async () => {
    if (!current?.olderCursor || loadingOlder || !conversationId) return
    setLoadingOlder(true)
    const res = await requestJson(`/api/dashboard/inbox/${conversationId}?before=${encodeURIComponent(current.olderCursor)}`)
    setLoadingOlder(false)
    if (res.status !== 200) return
    const page = res.body as InboxThreadDto
    setState((prev) => {
      if (!prev || prev.id !== conversationId) return prev
      const { older, olderCursor } = threadAfterOlder({ older: prev.older, latest: prev.thread?.messages ?? [], olderCursor: prev.olderCursor }, page)
      return { ...prev, older, olderCursor }
    })
  }, [current, loadingOlder, conversationId])

  const act = useCallback(async (path: string, body: unknown): Promise<ActionResult> => {
    if (!conversationId) return { ok: false, error: 'not_found', providerError: null }
    const res = await requestJson(`/api/dashboard/inbox/${conversationId}/${path}`, { body })
    // A failed send is stored too (failed bubble + Retry), so refresh either way.
    await refresh()
    onChanged()
    return actionResult(res)
  }, [conversationId, refresh, onChanged])

  // INBOX-002 W2: assign to me / reassign / unassign, one request at a time, then refresh.
  const assign: Assigner = useMemo(() => createAssigner(
    async (body) => (conversationId ? requestJson(`/api/dashboard/inbox/${conversationId}/assign`, { body }) : { status: 404, body: null }),
    async () => {
      await refresh()
      onChanged()
    }
  ), [conversationId, refresh, onChanged])

  return {
    status: current?.status ?? 'loading',
    thread: current?.thread ?? null,
    messages,
    hasOlder: Boolean(current?.olderCursor),
    loadingOlder,
    loadOlder,
    reload: refresh,
    sendText: (text: string) => act('messages', { text }),
    sendTemplate: (templateId: string, variables: Record<string, string>) => act('template', { templateId, variables }),
    retry: (messageId: string) => act(`messages/${messageId}/retry`, {}),
    resolve: () => act('resolve', {}),
    reopen: () => act('reopen', {}),
    assign,
  }
}

/** INBOX-002 W2 (D5, R2): the reassign picker's users, ids and display names of this restaurant only. */
export interface InboxAssigneeOption {
  userId: string
  displayName: string | null
}

/**
 * W2 r3 R3: what the staff-list read is keyed on. Nothing while no conversation is open or once a list is
 * ready (F8: once per restaurant); otherwise the open conversation, so after an error opening another
 * conversation (or the same one again) reads again.
 */
export function assigneesReadKey(status: InboxLoadStatus | null, openConversationId: string | null): string | null {
  return openConversationId === null || status === 'ready' ? null : openConversationId
}

/** W2 r2 F8: read once per restaurant (the screen holds it, so switching conversations asks again for nothing). */
export function useInboxAssignees(openConversationId: string | null) {
  const { restaurantId } = useTenant()
  const [result, setResult] = useState<{ key: string; status: InboxLoadStatus; users: InboxAssigneeOption[] } | null>(null)
  const key = restaurantId ?? ''
  const read = assigneesReadKey(result?.key === key ? result.status : null, openConversationId)
  useEffect(() => {
    if (read === null) return
    let active = true
    void requestJson('/api/dashboard/inbox/assignees').then((res) => {
      if (!active) return
      const status = inboxLoadStatus(res.status)
      setResult({ key, status, users: status === 'ready' && Array.isArray(res.body) ? (res.body as InboxAssigneeOption[]) : [] })
    })
    return () => {
      active = false
    }
  }, [key, read])
  const current = result?.key === key ? result : null
  return { status: current?.status ?? 'loading', users: current?.users ?? [] }
}

export function useInboxTemplates(enabled: boolean) {
  const { restaurantId } = useTenant()
  const [result, setResult] = useState<{ key: string; status: InboxLoadStatus; templates: InboxTemplateDto[] } | null>(null)
  const key = restaurantId ?? ''
  useEffect(() => {
    if (!enabled) return
    let active = true
    void requestJson('/api/dashboard/inbox/templates').then((res) => {
      if (!active) return
      const status = inboxLoadStatus(res.status)
      setResult({ key, status, templates: status === 'ready' ? ((res.body as { templates?: InboxTemplateDto[] })?.templates ?? []) : [] })
    })
    return () => {
      active = false
    }
  }, [enabled, key])
  const current = result?.key === key ? result : null
  return { status: current?.status ?? 'loading', templates: current?.templates ?? [] }
}

/**
 * The sidebar's Inbox entry: hidden until the unread endpoint has answered, and
 * while it answers 404 (W2d, spec O7: the restaurant's inbox is switched off).
 * `unread` is this restaurant's total, or null (no inbox access, inbox
 * unavailable). A network failure keeps the last answer.
 */
export interface InboxNav {
  visible: boolean
  unread: number | null
}

const HIDDEN_NAV: InboxNav = { visible: false, unread: null }

export function inboxNavFrom(res: JsonResult): InboxNav | null {
  if (res.status === 0) return null
  if (res.status === 404) return HIDDEN_NAV
  const total = res.status === 200 ? (res.body as { total?: unknown } | null)?.total : null
  return { visible: true, unread: typeof total === 'number' ? total : null }
}

export function useInboxNav(): InboxNav {
  const { restaurantId } = useTenant()
  const [nav, setNav] = useState<{ key: string; value: InboxNav } | null>(null)
  const key = restaurantId ?? ''
  const refresh = useCallback(async () => {
    const value = inboxNavFrom(await requestJson('/api/dashboard/inbox/unread'))
    if (value) setNav({ key, value })
  }, [key])
  useEffect(() => {
    let active = true
    void (async () => {
      if (active) await refresh()
    })()
    return () => {
      active = false
    }
  }, [refresh])
  useEffect(() => {
    const onChange = () => void refresh()
    window.addEventListener(INBOX_CHANGED_EVENT, onChange)
    return () => window.removeEventListener(INBOX_CHANGED_EVENT, onChange)
  }, [refresh])
  const current = nav?.key === key ? nav.value : null
  // A switched-off restaurant answers 404: stop polling until the tenant changes.
  usePoll(() => void refresh(), INBOX_BADGE_POLL_MS, current?.visible !== false)
  return current ?? HIDDEN_NAV
}

/** Fired by the inbox page after a read or a resolve, so the badge does not wait for its next poll. */
export const INBOX_CHANGED_EVENT = 'inbox:changed'
export function announceInboxChanged() {
  window.dispatchEvent(new Event(INBOX_CHANGED_EVENT))
}

/* ---------- composer draft (AC-8: a failed send keeps the draft) ---------- */

export interface ComposerState {
  draft: string
  sending: boolean
  error: string | null
  providerError: string | null
}

export type ComposerAction =
  | { type: 'edit'; draft: string }
  | { type: 'send' }
  | { type: 'sent' }
  | { type: 'failed'; error: string; providerError: string | null }
  | { type: 'reset' }
  /** INBOX-002 W2: the refusal no longer applies (assigned to me, reopened); the draft stays. */
  | { type: 'clear_error' }

export const EMPTY_COMPOSER: ComposerState = { draft: '', sending: false, error: null, providerError: null }

export function composerReducer(state: ComposerState, action: ComposerAction): ComposerState {
  switch (action.type) {
    case 'edit':
      return { ...state, draft: action.draft, error: state.sending ? state.error : null, providerError: state.sending ? state.providerError : null }
    case 'send':
      return { ...state, sending: true, error: null, providerError: null }
    case 'sent':
      return EMPTY_COMPOSER
    case 'failed':
      return { ...state, sending: false, error: action.error, providerError: action.providerError }
    case 'reset':
      return EMPTY_COMPOSER
    case 'clear_error':
      return state.error === null ? state : { ...state, error: null, providerError: null }
  }
}

/**
 * One send at a time: a second click while a send is in flight is ignored
 * (the button is disabled too), so a double click makes one message.
 */
export function useComposer(send: (text: string) => Promise<ActionResult>) {
  const [state, dispatch] = useReducer(composerReducer, EMPTY_COMPOSER)
  const inFlight = useRef(false)
  const submit = useCallback(async (text: string) => {
    if (inFlight.current) return
    inFlight.current = true
    dispatch({ type: 'send' })
    const result = await send(text)
    inFlight.current = false
    dispatch(result.ok ? { type: 'sent' } : { type: 'failed', error: result.error ?? 'send_failed', providerError: result.providerError })
  }, [send])
  return { state, dispatch, submit }
}
