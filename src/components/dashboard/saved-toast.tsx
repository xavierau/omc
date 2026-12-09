'use client'

/**
 * EATS-003 r2 (review minor 1): the "Saved" toast the reward and coupon pages show after a form
 * save; the sheet closes on save, so the toast is the success signal. Styled as the bookings toast.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { CheckCircle2 } from 'lucide-react'

const TOAST_MS = 6000

export function useSavedToast() {
  const [visible, setVisible] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  const show = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    setVisible(true)
    timer.current = setTimeout(() => setVisible(false), TOAST_MS)
  }, [])
  return { visible, show }
}

export function SavedToast({ visible }: { visible: boolean }) {
  const tc = useTranslations('common')
  if (!visible) return null
  return (
    <div
      data-testid="saved-toast" role="status" aria-live="polite"
      className="fixed inset-x-4 bottom-4 z-50 flex items-start gap-3 rounded-xl border border-border bg-popover p-3 text-sm text-foreground shadow-lg md:inset-x-auto md:right-6 md:bottom-6 md:max-w-md"
    >
      <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
      <span className="flex-1">{tc('saved')}</span>
    </div>
  )
}
