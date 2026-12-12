'use client'

/**
 * INBOX-003 W2 (plan D6): the full-size photo. Radix Dialog gives the focus
 * trap, Esc, the click outside and focus back on the thumbnail; the history
 * entry makes the browser Back button close it too.
 */
import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Dialog } from 'radix-ui'
import { ImageOff, XIcon } from 'lucide-react'
import { leaveViewerEntry, pushViewerEntry, viewerEntryOnTop } from './inbox-media'

/** Open/close with the history entry kept in step (Back closes; Esc/outside drop the entry). */
export function useViewerHistory(messageId: string) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const onPop = () => { if (!viewerEntryOnTop(window.history, messageId)) setOpen(false) }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [open, messageId])
  const onOpenChange = (next: boolean) => {
    if (next) pushViewerEntry(window.history, messageId)
    else leaveViewerEntry(window.history, messageId)
    setOpen(next)
  }
  return { open, onOpenChange }
}

function FullImage({ src, alt }: { src: string; alt: string }) {
  const t = useTranslations('inbox.media')
  const [phase, setPhase] = useState<'loading' | 'loaded' | 'error'>('loading')
  if (phase === 'error') {
    return (
      <p role="alert" className="flex items-center gap-2 p-6 text-sm text-white">
        <ImageOff aria-hidden className="h-4 w-4 shrink-0" />{t('photoLoadFailed')}
      </p>
    )
  }
  return (
    <div className={phase === 'loading' ? 'min-h-48 min-w-[min(80vw,20rem)] animate-pulse rounded-md bg-white/10' : undefined}>
      {/* eslint-disable-next-line @next/next/no-img-element -- authenticated, no-store route; next/image would proxy and cache it */}
      <img src={src} alt={alt} onLoad={() => setPhase('loaded')} onError={() => setPhase('error')}
        className="max-h-[85vh] max-w-[92vw] rounded-md object-contain" />
    </div>
  )
}

/** `children` is the thumbnail button: as the dialog's trigger it gets focus back on every close path. */
export function MediaViewer(props: { open: boolean; onOpenChange: (open: boolean) => void; src: string; alt: string; children: React.ReactNode }) {
  const t = useTranslations('inbox.media')
  return (
    <Dialog.Root open={props.open} onOpenChange={props.onOpenChange}>
      <Dialog.Trigger asChild>{props.children}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/85" />
        <Dialog.Content data-testid="inbox-media-viewer" aria-describedby={undefined}
          className="fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2 outline-none">
          <Dialog.Title className="sr-only">{t('viewerTitle')}</Dialog.Title>
          {props.open ? <FullImage src={props.src} alt={props.alt} /> : null}
          <Dialog.Close aria-label={t('close')}
            className="absolute -top-12 right-0 inline-flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
            <XIcon aria-hidden className="h-5 w-5" />
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
