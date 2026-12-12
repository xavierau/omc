/**
 * INBOX-003 W2 (plan D6): pure helpers for inbound photos and voice notes
 * (no React, unit-tested). The bytes only ever come from the staff media
 * route, derived here from the message id (threat R1): no signed or storage
 * URL ever reaches the browser.
 */
import type { InboxMediaDto, InboxPreviewDto } from '@/application/inbox/inbox-dto'

export type InboxMediaKind = InboxMediaDto['kind']

const MEDIA_ROUTE = '/api/dashboard/inbox/media/'
const PLACEHOLDER = /^\[(image|audio) message\]$/

/** The media route; `attempt` > 0 adds ?r=<n> so a Retry is a fresh request. */
export function inboxMediaUrl(messageId: string, opts: { attempt?: number; download?: boolean } = {}): string {
  const base = `${MEDIA_ROUTE}${encodeURIComponent(messageId)}`
  if (opts.download) return `${base}?download=1`
  return opts.attempt ? `${base}?r=${opts.attempt}` : base
}

/** Ruling W2 #1: a media message without a caption has text null; the old placeholder is never a caption either. */
export function mediaCaption(text: string | null): string | null {
  if (text === null || PLACEHOLDER.test(text.trim())) return null
  return text.trim().length > 0 ? text : null
}

/** The list row's media kind: the DTO's media first, then the message type (rows from before migration 118). */
export function previewMediaKind(preview: Pick<InboxPreviewDto, 'media' | 'type'>): InboxMediaKind | null {
  if (preview.media) return preview.media.kind
  return preview.type === 'image' || preview.type === 'audio' ? preview.type : null
}

/** i18n keys under `inbox.media`, per kind. */
export const MEDIA_COPY = {
  image: { label: 'photo', loading: 'photoLoading', unavailable: 'photoUnavailable', loadFailed: 'photoLoadFailed' },
  audio: { label: 'voice', loading: 'voiceLoading', unavailable: 'voiceUnavailable', loadFailed: 'voiceCantPlay' },
} as const satisfies Record<InboxMediaKind, Record<string, string>>

export interface LoadState {
  phase: 'loading' | 'loaded' | 'error'
  attempt: number
}

export const INITIAL_LOAD: LoadState = { phase: 'loading', attempt: 0 }

/** The thumbnail's load cycle. Retry re-requests the route with the next attempt number. */
export function loadReducer(state: LoadState, event: 'loaded' | 'error' | 'retry'): LoadState {
  if (event === 'retry') return { phase: 'loading', attempt: state.attempt + 1 }
  if (state.phase !== 'loading') return state
  return { ...state, phase: event }
}

type HistoryLike = Pick<History, 'state' | 'pushState' | 'back'>
export const VIEWER_HISTORY_KEY = 'inboxMediaViewer'

/**
 * The viewer's history entry, so the browser Back button closes it. The
 * current state is spread so Next.js keeps its own router state (__NA) and
 * treats the pop as a same-URL traversal, never a reload.
 */
export function pushViewerEntry(history: HistoryLike, messageId: string): void {
  const current = history.state && typeof history.state === 'object' ? history.state : {}
  history.pushState({ ...current, [VIEWER_HISTORY_KEY]: messageId }, '')
}

export function viewerEntryOnTop(history: Pick<History, 'state'>, messageId: string): boolean {
  return Boolean(history.state && typeof history.state === 'object' && history.state[VIEWER_HISTORY_KEY] === messageId)
}

/** Closed by Esc, a click outside or the close button: drop our entry so Back stays where the staff member was. */
export function leaveViewerEntry(history: HistoryLike, messageId: string): void {
  if (viewerEntryOnTop(history, messageId)) history.back()
}

type DurationTarget = Pick<HTMLMediaElement, 'duration' | 'currentTime' | 'addEventListener' | 'removeEventListener'>

/**
 * The media route answers 200 without Range support, so an Ogg/Opus voice
 * note reports duration Infinity (the browser can't seek to the last page).
 * In Chromium, seeking far past the end makes it read to the end and learn
 * the duration; then back to 0. In WebKit the same seek leaves the player
 * stuck (probe 2026-12-12, W2 impl note), so it runs only where
 * `navigator.userAgentData` exists: Chromium engines, never WebKit (incl.
 * iOS Chrome) or Firefox, which keep the plain player.
 */
export function seekRevealsDuration(nav: object | undefined = typeof navigator === 'undefined' ? undefined : navigator): boolean {
  return Boolean(nav && 'userAgentData' in nav)
}

export function revealDuration(audio: DurationTarget, nav?: object): void {
  if (Number.isFinite(audio.duration) || !seekRevealsDuration(nav)) return
  const settle = () => {
    if (!Number.isFinite(audio.duration)) return
    audio.removeEventListener('durationchange', settle)
    audio.currentTime = 0
  }
  audio.addEventListener('durationchange', settle)
  audio.currentTime = 1e101
}
