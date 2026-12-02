'use client'

/**
 * BOOK-014 W2: Payments (the restaurant's Stripe account) and 訂金 Deposit
 * (the rule, same Save). BOOK-021: rendered only for a restaurant the
 * DEPOSITS_ENABLED switch has on, so the payment account is read only then.
 */
import { paymentsActive, usePaymentAccount } from '@/hooks/use-payment-account'
import { PaymentsBlock } from './payments-block'
import { DepositBlock, type DepositBlockProps } from './deposit-block'

export function DepositSettings(props: Omit<DepositBlockProps, 'active' | 'currency'>) {
  const payments = usePaymentAccount()
  return (
    <>
      <PaymentsBlock payments={payments} />
      <DepositBlock {...props} active={payments.loading ? null : paymentsActive(payments.account)} currency={payments.account?.currency ?? 'HKD'} />
    </>
  )
}
