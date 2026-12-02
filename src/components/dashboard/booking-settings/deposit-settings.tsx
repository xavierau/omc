'use client'

/**
 * BOOK-014 W2: Payments (the restaurant's Stripe account) and 訂金 Deposit
 * (the rule, same Save). BOOK-021: rendered only for a restaurant the
 * DEPOSITS_ENABLED switch has on, so the payment account is read only then.
 */
import { useEffect } from 'react'
import { paymentsActive, usePaymentAccount } from '@/hooks/use-payment-account'
import { PaymentsBlock } from './payments-block'
import { DepositBlock, type DepositBlockProps } from './deposit-block'

type DepositSettingsProps = Omit<DepositBlockProps, 'active' | 'currency'> & {
  /** BOOK-020: whether the account can take deposits now (special dates show their deposit field only then). */
  onActive?: (active: boolean) => void
}

export function DepositSettings({ onActive, ...props }: DepositSettingsProps) {
  const payments = usePaymentAccount()
  const active = !payments.loading && paymentsActive(payments.account)
  useEffect(() => {
    onActive?.(active)
  }, [active, onActive])
  return (
    <>
      <PaymentsBlock payments={payments} />
      <DepositBlock {...props} active={payments.loading ? null : paymentsActive(payments.account)} currency={payments.account?.currency ?? 'HKD'} />
    </>
  )
}
