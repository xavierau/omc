'use client'

/**
 * INBOX-003 W2 (plan D6, spec UI Feedback States): a diner's photo or voice
 * note in the thread. Photo: a fixed box with a same-size skeleton, lazy
 * <img> from the media route, tap for full size. Voice: the native player.
 * Pending / failed / load-error states per kind. Captions stay React text (R3).
 */
import { useReducer, useState } from 'react'
import { useTranslations } from 'next-intl'
import { ImageOff, MicOff, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { InboxMediaDto } from '@/application/inbox/inbox-dto'
import { INITIAL_LOAD, inboxMediaUrl, loadReducer, MEDIA_COPY, revealDuration } from './inbox-media'
import { MediaViewer, useViewerHistory } from './inbox-media-viewer'

const BOX = 'relative h-48 w-60 max-w-full overflow-hidden rounded-md'

function MediaProblem({ id, kind, reason, children }: { id: string; kind: InboxMediaDto['kind']; reason: string; children?: React.ReactNode }) {
  const t = useTranslations('inbox.media')
  const Icon = kind === 'image' ? ImageOff : MicOff
  const copy = MEDIA_COPY[kind]
  return (
    <div data-testid={`inbox-media-failed-${id}`} data-reason={reason} role="status" className="flex flex-wrap items-center gap-2 rounded-md border border-dashed border-border px-3 py-2 text-sm text-muted-foreground">
      <Icon aria-hidden className="h-4 w-4 shrink-0" />
      <span>{t(reason === 'unavailable' ? copy.unavailable : copy.loadFailed)}</span>
      {children}
    </div>
  )
}

function MediaPending({ id, kind }: { id: string; kind: InboxMediaDto['kind'] }) {
  const t = useTranslations('inbox.media')
  const testId = kind === 'image' ? `inbox-media-image-${id}` : `inbox-media-audio-${id}`
  return (
    <div data-testid={testId} data-load="pending" role="status" className={kind === 'image' ? `${BOX} animate-pulse bg-muted-foreground/15` : 'h-10 w-64 max-w-full animate-pulse rounded-full bg-muted-foreground/15'}>
      <span className={kind === 'image' ? 'absolute inset-x-0 bottom-2 text-center text-xs text-muted-foreground' : 'flex h-full items-center px-4 text-xs text-muted-foreground'}>
        {t(MEDIA_COPY[kind].loading)}
      </span>
    </div>
  )
}

/** A stored photo whose route request failed (expired session, network): Retry re-requests it. */
export function PhotoLoadError({ id, onRetry }: { id: string; onRetry: () => void }) {
  const t = useTranslations('inbox.media')
  return (
    <MediaProblem id={id} kind="image" reason="load_error">
      <Button type="button" size="sm" variant="outline" className="h-7" data-testid={`inbox-media-retry-${id}`} onClick={onRetry}>
        <RotateCw aria-hidden className="h-3.5 w-3.5" />{t('retry')}
      </Button>
    </MediaProblem>
  )
}

/** The browser could not decode (or fetch) the voice note: offer the file instead. */
export function VoiceCantPlay({ id }: { id: string }) {
  const t = useTranslations('inbox.media')
  return (
    <MediaProblem id={id} kind="audio" reason="cant_play">
      <a href={inboxMediaUrl(id, { download: true })} download data-testid={`inbox-media-download-${id}`}
        className="font-medium text-foreground underline underline-offset-2 hover:no-underline">{t('download')}</a>
    </MediaProblem>
  )
}

function StoredPhoto({ id, caption }: { id: string; caption: string | null }) {
  const t = useTranslations('inbox.media')
  const [load, dispatch] = useReducer(loadReducer, INITIAL_LOAD)
  const viewer = useViewerHistory(id)
  const src = inboxMediaUrl(id, { attempt: load.attempt })
  if (load.phase === 'error') return <PhotoLoadError id={id} onRetry={() => dispatch('retry')} />
  const alt = caption ?? t('photo')
  return (
    <MediaViewer open={viewer.open} onOpenChange={viewer.onOpenChange} src={src} alt={alt}>
      <button type="button" data-testid={`inbox-media-image-${id}`} data-load={load.phase} aria-label={t('openPhoto')}
        className={`${BOX} block cursor-zoom-in bg-muted-foreground/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${load.phase === 'loading' ? 'animate-pulse' : ''}`}>
        {/* eslint-disable-next-line @next/next/no-img-element -- authenticated, no-store route; next/image would proxy and cache it */}
        <img key={load.attempt} src={src} alt={alt} loading="lazy" decoding="async"
          ref={(img) => { if (img?.complete && img.naturalWidth > 0) dispatch('loaded') }}
          onLoad={() => dispatch('loaded')} onError={() => dispatch('error')}
          className={`absolute inset-0 h-full w-full object-cover transition-opacity ${load.phase === 'loaded' ? 'opacity-100' : 'opacity-0'}`} />
      </button>
    </MediaViewer>
  )
}

function StoredVoice({ id }: { id: string }) {
  const t = useTranslations('inbox.media')
  const [broken, setBroken] = useState(false)
  if (broken) return <VoiceCantPlay id={id} />
  return (
    <audio data-testid={`inbox-media-audio-${id}`} controls preload="metadata" src={inboxMediaUrl(id)}
      aria-label={t('voice')} onLoadedMetadata={(e) => revealDuration(e.currentTarget)} onError={() => setBroken(true)} className="h-10 w-64 max-w-full" />
  )
}

export function MessageMedia({ id, media, caption }: { id: string; media: InboxMediaDto; caption: string | null }) {
  let body: React.ReactNode
  if (media.status === 'pending') body = <MediaPending id={id} kind={media.kind} />
  else if (media.status === 'failed') body = <MediaProblem id={id} kind={media.kind} reason="unavailable" />
  else body = media.kind === 'image' ? <StoredPhoto id={id} caption={caption} /> : <StoredVoice id={id} />
  return (
    <div className="space-y-1">
      {body}
      {caption ? <p className="whitespace-pre-wrap break-words text-sm [overflow-wrap:anywhere]">{caption}</p> : null}
    </div>
  )
}
