'use client'

// EATS-003: the "At the Eats365 till" section shared by the reward form and the coupon form.
// Wires the pure form model (domain/eats365/pos-terms-form) to inputs; no rules live here.

import { useTranslations } from 'next-intl'
import { Input } from '@/components/ui/input'
import { POS_TERMS_ERROR_FIELD, type PosTermsError, type PosTermsField, type PosTermsForm, type PosTermsMode } from '@/domain/eats365/pos-terms-form'

interface PosTermsFieldsProps {
  form: PosTermsForm
  onChange: (form: PosTermsForm) => void
  error: PosTermsError | null
  /** 'reward' | 'coupon': names the own-discount choice and prefixes the test ids. */
  owner: 'reward' | 'coupon'
}

type SectionProps = Omit<PosTermsFieldsProps, 'owner'> & { prefix: string }

const LABEL = 'text-sm font-medium text-foreground mb-1 block'
const HELP = 'text-xs text-muted-foreground mt-1'
const SELECT = 'h-8 w-full rounded-md border border-input bg-background px-3 text-sm'
const TEXTAREA = 'w-full rounded-md border border-input bg-background px-3 py-2 text-sm min-h-[64px]'
const OPTION = 'flex cursor-pointer items-center gap-2 text-sm text-foreground'

export function PosTermsFields({ form, onChange, error, owner }: PosTermsFieldsProps) {
  const t = useTranslations('posTerms')
  const prefix = `${owner}-pos-terms`
  const modes: Array<[PosTermsMode, string]> = [
    ['none', t(owner === 'reward' ? 'modeNoneReward' : 'modeNoneCoupon')], ['code', t('modeCode')], ['item', t('modeItem')],
    ...(form.canKeep ? [['kept', t('modeKept')] as [PosTermsMode, string]] : []),
  ]
  const section = { form, onChange, error, prefix }
  return (
    <fieldset className="space-y-3 rounded-lg border border-border p-3">
      <legend className="px-1 text-sm font-semibold text-foreground">{t('heading')}</legend>
      <p className="text-xs text-muted-foreground">{t('intro')}</p>
      <div className="space-y-2">
        {modes.map(([mode, label]) => (
          <label key={mode} className={OPTION}>
            <input type="radio" name={`${prefix}-mode`} value={mode} checked={form.mode === mode}
              onChange={() => onChange({ ...form, mode })} className="size-4 accent-primary" />
            {label}
          </label>
        ))}
      </div>
      {form.mode === 'kept' && <p className={HELP}>{t('keptHelp')}</p>}
      {form.mode === 'code' && <CodeField {...section} />}
      {form.mode === 'item' && <ItemOfferFields {...section} />}
      {form.mode === 'item' && <ConditionFields {...section} />}
    </fieldset>
  )
}

function CodeField({ form, onChange, error, prefix }: SectionProps) {
  const t = useTranslations('posTerms')
  return (
    <div>
      <label htmlFor={`${prefix}-code`} className={LABEL}>{t('codeLabel')}</label>
      <Input id={`${prefix}-code`} value={form.code} onChange={(e) => onChange({ ...form, code: e.target.value })} {...invalid('code', error, prefix)} />
      <p className={HELP}>{t('codeHelp')}</p>
      <FieldError field="code" error={error} prefix={prefix} />
    </div>
  )
}

function ItemOfferFields({ form, onChange, error, prefix }: SectionProps) {
  const t = useTranslations('posTerms')
  const valueLabel = form.offerType === '3' ? t('percentLabel') : t('amountLabel')
  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={`${prefix}-offer-type`} className={LABEL}>{t('offerTypeLabel')}</label>
        <select id={`${prefix}-offer-type`} value={form.offerType} className={SELECT}
          onChange={(e) => onChange({ ...form, offerType: e.target.value as PosTermsForm['offerType'] })}>
          <option value="5">{t('offerFree')}</option><option value="3">{t('offerPercent')}</option><option value="4">{t('offerAmount')}</option>
        </select>
      </div>
      {form.offerType !== '5' && (
        <div>
          <label htmlFor={`${prefix}-value`} className={LABEL}>{valueLabel}</label>
          <Input id={`${prefix}-value`} type="number" inputMode="decimal" value={form.value}
            onChange={(e) => onChange({ ...form, value: e.target.value })} {...invalid('value', error, prefix)} />
          <FieldError field="value" error={error} prefix={prefix} />
        </div>
      )}
      <div>
        <label htmlFor={`${prefix}-product-codes`} className={LABEL}>{t('productCodesLabel')}</label>
        <textarea id={`${prefix}-product-codes`} value={form.productCodes} className={TEXTAREA}
          onChange={(e) => onChange({ ...form, productCodes: e.target.value })} {...invalid('productCodes', error, prefix)} />
        <p className={HELP}>{t('productCodesHelp')}</p>
        <FieldError field="productCodes" error={error} prefix={prefix} />
      </div>
    </div>
  )
}

function ConditionFields({ form, onChange, error, prefix }: SectionProps) {
  const t = useTranslations('posTerms')
  return (
    <div className="space-y-3">
      <p className="text-sm font-medium text-foreground">{t('conditionsLabel')}</p>
      <label className={OPTION}>
        <input type="checkbox" checked={form.minSpendOn} onChange={(e) => onChange({ ...form, minSpendOn: e.target.checked })} className="size-4 accent-primary" />
        {t('minSpendToggle')}
      </label>
      {form.minSpendOn && (
        <div>
          <label htmlFor={`${prefix}-min-spend`} className={LABEL}>{t('minSpendLabel')}</label>
          <Input id={`${prefix}-min-spend`} type="number" inputMode="decimal" value={form.minSpend}
            onChange={(e) => onChange({ ...form, minSpend: e.target.value })} {...invalid('minSpend', error, prefix)} />
          <FieldError field="minSpend" error={error} prefix={prefix} />
        </div>
      )}
      <label className={OPTION}>
        <input type="checkbox" checked={form.buyOn} onChange={(e) => onChange({ ...form, buyOn: e.target.checked })} className="size-4 accent-primary" />
        {t('buyToggle')}
      </label>
      {form.buyOn && <BuyFields form={form} onChange={onChange} error={error} prefix={prefix} />}
    </div>
  )
}

function BuyFields({ form, onChange, error, prefix }: SectionProps) {
  const t = useTranslations('posTerms')
  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={`${prefix}-buy-quantity`} className={LABEL}>{t('buyQuantityLabel')}</label>
        <Input id={`${prefix}-buy-quantity`} type="number" inputMode="numeric" value={form.buyQuantity}
          onChange={(e) => onChange({ ...form, buyQuantity: e.target.value })} {...invalid('buyQuantity', error, prefix)} />
        <FieldError field="buyQuantity" error={error} prefix={prefix} />
      </div>
      <div>
        <label htmlFor={`${prefix}-buy-codes`} className={LABEL}>{t('buyCodesLabel')}</label>
        <textarea id={`${prefix}-buy-codes`} value={form.buyCodes} className={TEXTAREA}
          onChange={(e) => onChange({ ...form, buyCodes: e.target.value })} {...invalid('buyCodes', error, prefix)} />
        <FieldError field="buyCodes" error={error} prefix={prefix} />
      </div>
    </div>
  )
}

function invalid(field: PosTermsField, error: PosTermsError | null, prefix: string) {
  const on = error !== null && POS_TERMS_ERROR_FIELD[error] === field
  return on ? { 'aria-invalid': true, 'aria-describedby': `${prefix}-error` } : {}
}

function FieldError({ field, error, prefix }: { field: PosTermsField; error: PosTermsError | null; prefix: string }) {
  const t = useTranslations('posTerms')
  if (error === null || POS_TERMS_ERROR_FIELD[error] !== field) return null
  return <p id={`${prefix}-error`} role="alert" data-testid={`${prefix}-error`} className="mt-1 text-sm text-destructive">{t(`errors.${error}`)}</p>
}
