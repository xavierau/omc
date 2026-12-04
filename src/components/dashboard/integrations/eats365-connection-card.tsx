'use client'

// EATS-002 AC-2..AC-5 — the Eats365 card on an eats365 integration's detail
// page, in place of the generic secret/welcome/consent/outbound cards. Everyone
// sees SID, host URL, key last 4, status and when the key was replaced; admins
// can replace the key (one-time reveal) and switch it on/off, each after a
// confirm (switching on needs none). Pure view + container.

import { useState, type ReactNode } from 'react'
import { useFormatter, useTranslations } from 'next-intl'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import type { PublicIntegration } from '@/hooks/integrations-client'
import { rotateEats365KeyRequest, setEats365StatusRequest, type Eats365Status } from '@/hooks/eats365-client'
import { Eats365KeyRevealView, useEats365Reveal } from '@/components/dashboard/integrations/eats365-key-reveal'

export type Eats365CardAction = 'idle' | 'confirmRotate' | 'rotating' | 'confirmOff' | 'switching'

/** r2 (review M1): a 409 means another admin changed it first; say so. */
export function eats365ErrorKey<K extends 'rotateFailed' | 'statusFailed'>(error: string, fallback: K): K | 'changedElsewhere' {
  return error === 'conflict' ? 'changedElsewhere' : fallback
}
type CopyField = 'sid' | 'hostUrl'

export interface Eats365ConnectionViewProps {
  sid: string
  hostUrl: string
  keyLast4: string | null
  keyRotatedAtText: string | null
  status: Eats365Status
  isAdmin: boolean
  action: Eats365CardAction
  error: string | null
  copiedField: CopyField | null
  revealSlot: ReactNode
  onCopy: (field: CopyField) => void
  onRequestRotate: () => void
  onConfirmRotate: () => void
  onRequestStatus: () => void
  onConfirmSwitchOff: () => void
  onCancel: () => void
}

/** Pure/props-driven. */
export function Eats365ConnectionView(props: Eats365ConnectionViewProps) {
  const t = useTranslations('integrations.eats365')
  const tc = useTranslations('common')
  const copyRow = (field: CopyField, testId: string, label: string, value: string) => (
    <div>
      <label className="text-sm font-medium text-foreground mb-1 block" htmlFor={testId}>{label}</label>
      <div className="flex items-center gap-2">
        <Input id={testId} readOnly value={value} data-testid={testId} />
        <Button variant="outline" onClick={() => props.onCopy(field)} data-testid={`${testId}-copy`}>
          {props.copiedField === field ? tc('copied') : t('copy')}
        </Button>
      </div>
    </div>
  )

  return (
    <Card data-testid="eats365-card">
      <CardHeader>
        <CardTitle>{t('cardTitle')}</CardTitle>
        <p className="text-sm text-muted-foreground">{t('cardDescription')}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        {copyRow('sid', 'eats365-sid', t('sidLabel'), props.sid)}
        {copyRow('hostUrl', 'eats365-host-url', t('hostUrlLabel'), props.hostUrl)}
        <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm">
          <dt className="text-muted-foreground">{t('keyLabel')}</dt>
          <dd data-testid="eats365-key-last4">{props.keyLast4 ? t('keyMasked', { last4: props.keyLast4 }) : t('keyNotSet')}</dd>
          <dt className="text-muted-foreground">{t('keyRotatedAtLabel')}</dt>
          <dd data-testid="eats365-key-rotated-at">{props.keyRotatedAtText ?? t('never')}</dd>
          <dt className="text-muted-foreground">{t('statusLabel')}</dt>
          <dd>
            <Badge variant={props.status === 'active' ? 'default' : 'secondary'} data-testid="eats365-status">
              {props.status === 'active' ? tc('active') : tc('inactive')}
            </Badge>
          </dd>
        </dl>
        {props.isAdmin ? <AdminControls {...props} /> : (
          <p className="text-sm text-muted-foreground" data-testid="eats365-read-only">{t('readOnlyNote')}</p>
        )}
        {props.error && <p className="text-xs text-destructive" data-testid="eats365-error">{props.error}</p>}
      </CardContent>
    </Card>
  )
}

function AdminControls(props: Eats365ConnectionViewProps) {
  const t = useTranslations('integrations.eats365')
  const tc = useTranslations('common')
  const confirm = (testId: string, warning: string, label: string, onConfirm: () => void) => (
    <div className="space-y-2 rounded-md border border-border p-3" data-testid={testId}>
      <p className="text-xs text-muted-foreground">{warning}</p>
      <div className="flex gap-2">
        <Button onClick={onConfirm} data-testid={`${testId}-button`}>{label}</Button>
        <Button variant="outline" onClick={props.onCancel}>{tc('cancel')}</Button>
      </div>
    </div>
  )

  if (props.revealSlot) return props.revealSlot
  if (props.action === 'confirmRotate') return confirm('eats365-rotate-confirm', t('rotateWarning'), t('rotateConfirm'), props.onConfirmRotate)
  if (props.action === 'confirmOff') return confirm('eats365-status-confirm', t('switchOffWarning'), t('switchOffConfirm'), props.onConfirmSwitchOff)
  const busy = props.action === 'rotating' || props.action === 'switching'
  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" onClick={props.onRequestRotate} disabled={busy} data-testid="eats365-rotate-request">
        {props.action === 'rotating' ? t('rotating') : t('rotateButton')}
      </Button>
      <Button variant="outline" onClick={props.onRequestStatus} disabled={busy} data-testid="eats365-status-toggle">
        {props.action === 'switching' ? t('switching') : props.status === 'active' ? t('switchOff') : t('switchOn')}
      </Button>
    </div>
  )
}

const ROTATED_AT_FORMAT = { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Hong_Kong' } as const

export function Eats365ConnectionCard(props: {
  integration: PublicIntegration
  isAdmin: boolean
  onStatusChanged: () => void
}) {
  const t = useTranslations('integrations.eats365')
  const format = useFormatter()
  const { integration } = props
  const [key, setKey] = useState({ last4: integration.eats365?.keyLast4 ?? null, rotatedAt: integration.eats365?.keyRotatedAt ?? null })
  const [action, setAction] = useState<Eats365CardAction>('idle')
  const [error, setError] = useState<string | null>(null)
  const [copiedField, setCopiedField] = useState<CopyField | null>(null)
  const { show, viewProps } = useEats365Reveal(() => setAction('idle'))
  const hostUrl = integration.eats365?.hostUrl ?? ''

  const onCopy = async (field: CopyField) => {
    try {
      await navigator.clipboard.writeText(field === 'sid' ? integration.id : hostUrl)
    } catch {
      // Clipboard unavailable: the value stays visible and selectable.
    }
    setCopiedField(field)
    setTimeout(() => setCopiedField(null), 2000)
  }

  const onConfirmRotate = async () => {
    setAction('rotating')
    const result = await rotateEats365KeyRequest(integration.id)
    if (!result.ok) {
      setAction('idle')
      return setError(t(eats365ErrorKey(result.error, 'rotateFailed')))
    }
    setKey({ last4: result.key.slice(-4), rotatedAt: new Date().toISOString() })
    show({ sid: result.sid, key: result.key, hostUrl })
  }

  const switchTo = async (status: Eats365Status) => {
    setAction('switching')
    const result = await setEats365StatusRequest(integration.id, status)
    setAction('idle')
    if (!result.ok) setError(t(eats365ErrorKey(result.error, 'statusFailed')))
    // A conflict refreshes too: someone else just changed the status.
    if (result.ok || result.error === 'conflict') props.onStatusChanged()
  }

  return (
    <Eats365ConnectionView
      sid={integration.id}
      hostUrl={hostUrl}
      keyLast4={key.last4}
      keyRotatedAtText={key.rotatedAt ? format.dateTime(new Date(key.rotatedAt), ROTATED_AT_FORMAT) : null}
      status={integration.status}
      isAdmin={props.isAdmin}
      action={action}
      error={error}
      copiedField={copiedField}
      revealSlot={viewProps && <Eats365KeyRevealView {...viewProps} />}
      onCopy={onCopy}
      onRequestRotate={() => { setError(null); setAction('confirmRotate') }}
      onConfirmRotate={onConfirmRotate}
      onRequestStatus={() => { setError(null); if (integration.status === 'active') setAction('confirmOff'); else switchTo('active') }}
      onConfirmSwitchOff={() => switchTo('inactive')}
      onCancel={() => setAction('idle')}
    />
  )
}
