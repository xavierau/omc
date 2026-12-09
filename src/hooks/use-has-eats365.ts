'use client'

// EATS-003: whether the signed-in restaurant has an Eats365 integration, which decides
// whether the reward and coupon forms show the "At the Eats365 till" section. A failed
// list read hides the section (the reward's own discount still works). Same `.then` mount
// shape as useIntegrationsList (use-integrations.ts) for the set-state-in-effect rule.

import { useEffect, useState } from 'react'
import { fetchIntegrations } from '@/hooks/integrations-client'

export function useHasEats365Integration(): boolean {
  const [has, setHas] = useState(false)

  useEffect(() => {
    fetchIntegrations().then((result) => {
      setHas(result.ok && result.integrations.some((i) => i.provider === 'eats365'))
    })
  }, [])

  return has
}
