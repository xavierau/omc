'use client'

// EATS-002 AC-1 — "Connect Eats365" on the integrations list (admin only; the
// list renders it in its `connectEats365` slot for admins). Name it, connect,
// then the one-time panel shows the SID, Key and host URL. Pure view +
// container, as in integration-list.tsx.

import { useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { connectEats365Request } from '@/hooks/eats365-client'
import { Eats365KeyRevealView, useEats365Reveal } from '@/components/dashboard/integrations/eats365-key-reveal'

export type Eats365ConnectStep = 'idle' | 'naming' | 'connecting' | 'revealed'

/** r2 (review M3): from the connect request until the panel is closed, a list
 * reload would unmount this component and lose the key. */
export function holdsUnsavedKey(step: Eats365ConnectStep): boolean {
  return step === 'connecting' || step === 'revealed'
}

export interface Eats365ConnectViewProps {
  step: Eats365ConnectStep
  name: string
  error: string | null
  revealSlot: ReactNode
  onStart: () => void
  onNameChange: (value: string) => void
  onSubmit: () => void
  onCancel: () => void
}

/** Pure/props-driven. */
export function Eats365ConnectView(props: Eats365ConnectViewProps) {
  const t = useTranslations('integrations.eats365')
  const tc = useTranslations('common')

  if (props.step === 'idle') {
    return (
      <Button variant="outline" onClick={props.onStart} data-testid="eats365-connect-start">{t('connectButton')}</Button>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('connectTitle')}</CardTitle>
        <p className="text-sm text-muted-foreground">{t('connectDescription')}</p>
      </CardHeader>
      <CardContent>
        {props.step === 'revealed' ? props.revealSlot : (
          <div className="space-y-2" data-testid="eats365-connect-form">
            <label className="text-sm font-medium text-foreground block" htmlFor="eats365-connect-name">{t('connectNameLabel')}</label>
            <div className="flex items-center gap-2">
              <Input
                id="eats365-connect-name"
                value={props.name}
                onChange={(e) => props.onNameChange(e.target.value)}
                placeholder={t('connectNamePlaceholder')}
                maxLength={100}
                data-testid="eats365-connect-name-input"
              />
              <Button onClick={props.onSubmit} disabled={props.step === 'connecting'} data-testid="eats365-connect-submit">
                {props.step === 'connecting' ? t('connecting') : t('connectSubmit')}
              </Button>
              <Button variant="outline" onClick={props.onCancel} disabled={props.step === 'connecting'}>{tc('cancel')}</Button>
            </div>
            {props.error && <p className="text-xs text-destructive" data-testid="eats365-connect-error">{props.error}</p>}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

export function Eats365Connect({ onConnected, onHoldChange }: {
  onConnected: () => void
  /** Told when the key starts and stops being unsaved, so the list holds its reloads. */
  onHoldChange?: (holding: boolean) => void
}) {
  const t = useTranslations('integrations.eats365')
  const [step, setStepState] = useState<Eats365ConnectStep>('idle')
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const setStep = (next: Eats365ConnectStep) => {
    setStepState(next)
    onHoldChange?.(holdsUnsavedKey(next))
  }
  // The list reloads only once the panel is closed: its reload shows a
  // loading state that would unmount this panel and lose the key.
  const { show, viewProps } = useEats365Reveal(() => {
    setStep('idle')
    setName('')
    onConnected()
  })

  const onSubmit = async () => {
    const trimmed = name.trim()
    if (!trimmed) return setError(t('nameRequired'))
    setStep('connecting')
    setError(null)
    const result = await connectEats365Request(trimmed)
    if (!result.ok) {
      setStep('naming')
      return setError(t('connectFailed'))
    }
    show(result.reveal)
    setStep('revealed')
  }

  return (
    <Eats365ConnectView
      step={step}
      name={name}
      error={error}
      revealSlot={viewProps && <Eats365KeyRevealView {...viewProps} />}
      onStart={() => setStep('naming')}
      onNameChange={(value) => {
        setName(value)
        setError(null)
      }}
      onSubmit={onSubmit}
      onCancel={() => {
        setStep('idle')
        setError(null)
      }}
    />
  )
}
