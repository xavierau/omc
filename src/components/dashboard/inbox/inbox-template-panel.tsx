'use client'

/**
 * INBOX-001 W2 AC-7: after the 24 h window the composer becomes this panel.
 * Approved templates can be sent with their body variables; pending ones are
 * listed but not sendable; templates needing a media header or button values
 * cannot be sent from the inbox in slice 1. Inputs are checked with the same
 * rules the server applies (R7); the server still decides.
 */
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { fillTemplate, validateVariables } from '@/domain/inbox/template-variables'
import type { InboxTemplateDto } from '@/application/inbox/read-inbox'
import type { ActionResult, InboxLoadStatus } from '@/hooks/use-inbox'
import { SendError } from './inbox-composer'
import { errorKey } from './inbox-format'

function TemplateOption({ template, selected, onSelect }: { template: InboxTemplateDto; selected: boolean; onSelect: () => void }) {
  const t = useTranslations('inbox')
  const id = `inbox-template-${template.id}`
  const reason = template.status !== 'approved' ? t('templatePending') : !template.sendable ? t('templateUnsupported') : null
  return (
    <li>
      <button type="button" data-testid={id} aria-pressed={selected} disabled={!template.sendable} onClick={onSelect}
        className={cn('w-full rounded-md border border-border px-3 py-2 text-left text-sm transition-colors enabled:hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60',
          selected && 'border-primary bg-muted')}>
        <span className="flex flex-wrap items-center justify-between gap-2">
          <span className="min-w-0 truncate font-medium">{template.name}</span>
          <span className="flex items-center gap-1">
            <Badge variant="outline">{template.category === 'MARKETING' ? t('categoryMarketing') : t('categoryUtility')}</Badge>
            <Badge variant="secondary">{template.language}</Badge>
          </span>
        </span>
        {reason ? <span data-testid={`${id}-not-sendable`} className="mt-1 block text-xs text-muted-foreground">{reason}</span> : null}
      </button>
    </li>
  )
}

export function TemplatePanel(props: {
  templates: InboxTemplateDto[]
  status: InboxLoadStatus
  onSend: (templateId: string, variables: Record<string, string>) => Promise<ActionResult>
}) {
  const t = useTranslations('inbox')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState<ActionResult | null>(null)
  const selected = props.templates.find((tpl) => tpl.id === selectedId && tpl.sendable) ?? null
  const filled = selected ? Object.fromEntries(selected.variables.map((name) => [name, values[name] ?? ''])) : {}
  const problem = selected?.bodyText ? validateVariables(filled, selected.bodyText) : null

  const send = async () => {
    if (!selected || problem || sending) return
    setSending(true)
    setResult(null)
    const outcome = await props.onSend(selected.id, filled)
    setSending(false)
    setResult(outcome)
    if (outcome.ok) setValues({})
  }

  let list: React.ReactNode
  if (props.status === 'loading') list = <p className="text-sm text-muted-foreground" data-testid="inbox-template-loading">{t('loading')}</p>
  else if (props.status !== 'ready') list = <p role="alert" className="text-sm text-destructive" data-testid="inbox-template-load-error">{t('templatesCouldntLoad')}</p>
  else if (props.templates.length === 0) list = <p className="text-sm text-muted-foreground" data-testid="inbox-template-empty">{t('templatesEmpty')}</p>
  else list = (
    <ul className="max-h-48 space-y-1.5 overflow-y-auto">
      {props.templates.map((tpl) => (
        <TemplateOption key={tpl.id} template={tpl} selected={tpl.id === selectedId}
          onSelect={() => { setSelectedId(tpl.id); setValues({}); setResult(null) }} />
      ))}
    </ul>
  )

  return (
    <div data-testid="inbox-template-panel" className="space-y-3 border-t border-border p-3">
      <p className="text-sm font-medium">{t('templatePanelTitle')}</p>
      {list}
      {selected ? (
        <div className="space-y-2">
          {selected.variables.map((name) => (
            <label key={name} className="block space-y-1">
              <span className="text-xs font-medium text-muted-foreground">{t('variableLabel', { name })}</span>
              <Input data-testid={`inbox-template-var-${name}`} value={values[name] ?? ''} maxLength={1024}
                onChange={(e) => setValues((v) => ({ ...v, [name]: e.target.value }))} />
            </label>
          ))}
          {selected.bodyText ? (
            <p data-testid="inbox-template-preview" className="whitespace-pre-wrap break-words rounded-md bg-muted px-3 py-2 text-sm [overflow-wrap:anywhere]">
              {fillTemplate(selected.bodyText, filled)}
            </p>
          ) : null}
          {problem && Object.values(values).some((v) => v !== '') ? (
            <p data-testid="inbox-template-validation" className="text-xs text-destructive">{t(errorKey(problem))}</p>
          ) : null}
        </div>
      ) : null}
      {result?.ok ? <p data-testid="inbox-template-sent" className="text-sm text-muted-foreground">{t('templateSent')}</p> : null}
      <SendError error={result?.ok ? null : (result?.error ?? null)} providerError={result?.providerError ?? null} testId="inbox-template-error" />
      <div className="flex justify-end">
        <Button type="button" data-testid="inbox-template-send" disabled={!selected || problem !== null || sending} onClick={() => void send()}>
          {sending ? t('sending') : t('sendTemplate')}
        </Button>
      </div>
    </div>
  )
}
