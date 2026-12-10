'use client'

/**
 * INBOX-001 W2: the staff inbox in the browser. The list and the open thread
 * poll every 10 s (slice 1: no SSE); the sidebar badge polls every 30 s. A 503
 * is "inbox unavailable" (INBOX_ENCRYPTION_KEY missing, AC-12): no data shown.
 * Sends never clear the draft unless the server says the message went out (AC-8).
 */
import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { useTenant } from '@/hooks/use-tenant'
import type { InboxView } from '@/domain/inbox/inbox-views'
import type { InboxConversationSummaryDto, InboxMessageDto, InboxThreadDto } from '@/application/inbox/inbox-dto'
import type { InboxTemplateDto } from '@/application/inbox/read-inbox'
import { createReadTracker, type ReadTracker } from './inbox-timing'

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

/** Keeps every row already loaded, refreshing those the newest page carries, newest first. */
export function mergeConversations(fresh: InboxConversationSummaryDto[], loaded: InboxConversationSummaryDto[], hasOlder: boolean) {
  if (!hasOlder) return fresh
  const ids = new Set(fresh.map((c) => c.id))
  return [...fresh, ...loaded.filter((c) => !ids.has(c.id))]
}

/** Older pages stay when the latest page is polled; the latest page wins for its own ids. Oldest first. */
export function mergeMessages(older: InboxMessageDto[], latest: InboxMessageDto[]) {
  const ids = new Set(latest.map((m) => m.id))
  return [...older.filter((m) => !ids.has(m.id)), ...latest]
}

/** Polls `tick` every `ms` while the tab is visible, and once when it becomes visible again. */
function usePoll(tick: () => void, ms: number, enabled: boolean) {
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
    document.addEventListener('visibilitychange', run)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', run)
    }
  }, [ms, enabled])
}

interface ListState {
  key: string
  status: InboxLoadStatus
  conversations: InboxConversationSummaryDto[]
  nextCursor: string | null
  olderLoaded: boolean
}

export function useInboxList(view: InboxView) {
  const { restaurantId } = useTenant()
  const key = `${restaurantId ?? ''}|${view}`
  const [state, setState] = useState<ListState | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)

  const refresh = useCallback(async () => {
    const res = await requestJson(`/api/dashboard/inbox?view=${view}`)
    const status = inboxLoadStatus(res.status)
    const body = res.body as { conversations?: InboxConversationSummaryDto[]; nextCursor?: string | null } | null
    setState((prev) => {
      const same = prev?.key === key ? prev : null
      if (status !== 'ready') return same && same.status === 'ready' && status === 'error' ? same : { key, status, conversations: [], nextCursor: null, olderLoaded: false }
      const fresh = body?.conversations ?? []
      const olderLoaded = same?.olderLoaded ?? false
      return {
        key,
        status,
        conversations: mergeConversations(fresh, same?.conversations ?? [], olderLoaded),
        nextCursor: olderLoaded ? (same?.nextCursor ?? null) : (body?.nextCursor ?? null),
        olderLoaded,
      }
    })
  }, [key, view])

  useEffect(() => {
    let active = true
    void (async () => {
      if (active) await refresh()
    })()
    return () => {
      active = false
    }
  }, [refresh])
  usePoll(() => void refresh(), INBOX_POLL_MS, state?.key === key && state.status === 'ready')

  const loadMore = useCallback(async () => {
    if (!state?.nextCursor || loadingMore) return
    setLoadingMore(true)
    const res = await requestJson(`/api/dashboard/inbox?view=${view}&before=${encodeURIComponent(state.nextCursor)}`)
    setLoadingMore(false)
    if (res.status !== 200) return
    const body = res.body as { conversations: InboxConversationSummaryDto[]; nextCursor: string | null }
    setState((prev) => prev && prev.key === key
      ? { ...prev, conversations: mergeConversations(prev.conversations, body.conversations, true), nextCursor: body.nextCursor, olderLoaded: true }
      : prev)
  }, [state, loadingMore, view, key])

  const current = state?.key === key ? state : null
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

export function useInboxThread(conversationId: string | null, onChanged: () => void) {
  const [state, setState] = useState<ThreadState | null>(null)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const reads = useRef<ReadTracker>(createReadTracker())

  const refresh = useCallback(async () => {
    if (!conversationId) return
    const res = await requestJson(`/api/dashboard/inbox/${conversationId}`)
    const status = inboxLoadStatus(res.status)
    setState((prev) => {
      const same = prev?.id === conversationId ? prev : null
      if (status !== 'ready') return same && same.status === 'ready' && status === 'error' ? same : { id: conversationId, status, thread: null, older: [], olderCursor: null }
      const thread = res.body as InboxThreadDto
      const hasOlder = (same?.older.length ?? 0) > 0
      return { id: conversationId, status, thread, older: same?.older ?? [], olderCursor: hasOlder ? (same?.olderCursor ?? null) : thread.olderCursor }
    })
  }, [conversationId])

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
  usePoll(() => void refresh(), INBOX_POLL_MS, state?.id === conversationId && state?.status === 'ready')

  const current = state?.id === conversationId ? state : null
  const messages = current?.thread ? mergeMessages(current.older, current.thread.messages) : []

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
    setState((prev) => prev && prev.id === conversationId
      ? { ...prev, older: mergeMessages(page.messages, prev.older), olderCursor: page.olderCursor }
      : prev)
  }, [current, loadingOlder, conversationId])

  const act = useCallback(async (path: string, body: unknown): Promise<ActionResult> => {
    if (!conversationId) return { ok: false, error: 'not_found', providerError: null }
    const res = await requestJson(`/api/dashboard/inbox/${conversationId}/${path}`, { body })
    // A failed send is stored too (failed bubble + Retry), so refresh either way.
    await refresh()
    onChanged()
    return actionResult(res)
  }, [conversationId, refresh, onChanged])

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
  }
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
