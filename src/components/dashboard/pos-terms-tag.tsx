'use client'

// EATS-003: the small list-row tag naming a reward's or coupon's Eats365 till terms.

import { useTranslations } from 'next-intl'
import { Badge } from '@/components/ui/badge'
import { posTermsTag } from '@/domain/eats365/pos-terms-form'
import type { PosTerms } from '@/domain/eats365/pos-terms'

const OFFER_KEYS: Record<number, 'tagOffer3' | 'tagOffer4' | 'tagOffer5'> = { 3: 'tagOffer3', 4: 'tagOffer4', 5: 'tagOffer5' }

export function PosTermsTag({ terms, testId }: { terms: PosTerms | undefined; testId: string }) {
  const t = useTranslations('posTerms')
  const tag = posTermsTag(terms)
  if (!tag) return null
  const text = tag.kind === 'code' ? t('tagCode', { code: tag.code }) : t(OFFER_KEYS[tag.offerType] ?? 'tagOffer')
  return (
    <Badge variant="outline" title={text} data-testid={testId} className="mt-1 max-w-[14rem]">
      <span className="truncate">{text}</span>
    </Badge>
  )
}
