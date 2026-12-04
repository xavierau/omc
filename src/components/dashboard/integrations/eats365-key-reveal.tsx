'use client'

// EATS-002 AC-1/AC-3 — the one-time panel with the Eats365 SID, Key and CRM
// host URL (same show-once pattern as inbound-credentials-card's reveal). The
// key lives only in the parent's state until "I've saved the key"; closing
// before the key was copied asks to confirm. Pure view + `useEats365Reveal`
// state hook (no jsdom/RTL here: only the view is render-tree-tested).

import { useCallback, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { Eats365Reveal } from '@/hooks/eats365-client'

export type Eats365CopyField = 'sid' | 'key' | 'hostUrl'

const COPY_TEST_ID: Record<Eats365CopyField, string> = { sid: 'sid', key: 'key', hostUrl: 'host-url' }

export interface Eats365KeyRevealViewProps {
  reveal: Eats365Reveal
  copiedField: Eats365CopyField | null
  confirmingClose: boolean
  onCopy: (field: Eats365CopyField) => void
  onDone: () => void
  onConfirmClose: () => void
  onCancelClose: () => void
}

/** Pure/props-driven. */
export function Eats365KeyRevealView(props: Eats365KeyRevealViewProps) {
  const t = useTranslations('integrations.eats365')
  const tc = useTranslations('common')
  const { reveal, copiedField, onCopy } = props
  const row = (field: Eats365CopyField, label: string, value: string) => (
    <div>
      <label className="text-sm font-medium text-foreground mb-1 block" htmlFor={`eats365-reveal-${COPY_TEST_ID[field]}`}>{label}</label>
      <div className="flex items-center gap-2">
        <Input id={`eats365-reveal-${COPY_TEST_ID[field]}`} readOnly value={value} data-testid={`eats365-reveal-${COPY_TEST_ID[field]}`} />
        <Button variant="outline" onClick={() => onCopy(field)} data-testid={`eats365-copy-${COPY_TEST_ID[field]}`}>
          {copiedField === field ? tc('copied') : t('copy')}
        </Button>
      </div>
    </div>
  )

  return (
    <div className="space-y-3 rounded-md border border-amber-300 bg-amber-50 p-4" data-testid="eats365-reveal">
      <p className="text-sm font-medium text-amber-900" data-testid="eats365-reveal-notice">{t('revealNotice')}</p>
      <p className="text-xs text-amber-900">{t('revealHelp')}</p>
      {row('sid', t('sidLabel'), reveal.sid)}
      {row('key', t('keyLabel'), reveal.key)}
      {row('hostUrl', t('hostUrlLabel'), reveal.hostUrl)}
      {props.confirmingClose ? (
        <div className="space-y-2" data-testid="eats365-reveal-close-confirm">
          <p className="text-xs text-amber-900">{t('revealCloseWarning')}</p>
          <div className="flex gap-2">
            <Button onClick={props.onConfirmClose} data-testid="eats365-reveal-close-confirm-button">{t('revealCloseConfirm')}</Button>
            <Button variant="outline" onClick={props.onCancelClose} data-testid="eats365-reveal-close-cancel">{tc('cancel')}</Button>
          </div>
        </div>
      ) : (
        <Button onClick={props.onDone} data-testid="eats365-reveal-done">{t('revealDone')}</Button>
      )}
    </div>
  )
}

/** State for one reveal: copy feedback, and confirm-before-close until the key is copied. */
export function useEats365Reveal(onClosed: () => void) {
  const [reveal, setReveal] = useState<Eats365Reveal | null>(null)
  const [copiedField, setCopiedField] = useState<Eats365CopyField | null>(null)
  const [keyCopied, setKeyCopied] = useState(false)
  const [confirmingClose, setConfirmingClose] = useState(false)

  const close = useCallback(() => {
    setReveal(null)
    setKeyCopied(false)
    setConfirmingClose(false)
    onClosed()
  }, [onClosed])

  const onCopy = async (field: Eats365CopyField) => {
    if (!reveal) return
    try {
      await navigator.clipboard.writeText(reveal[field])
    } catch {
      // Clipboard unavailable: the value stays visible and selectable.
    }
    if (field === 'key') setKeyCopied(true)
    setCopiedField(field)
    setTimeout(() => setCopiedField(null), 2000)
  }

  const viewProps = reveal && {
    reveal,
    copiedField,
    confirmingClose,
    onCopy,
    onDone: () => (keyCopied ? close() : setConfirmingClose(true)),
    onConfirmClose: close,
    onCancelClose: () => setConfirmingClose(false),
  }

  return { show: setReveal, viewProps }
}
