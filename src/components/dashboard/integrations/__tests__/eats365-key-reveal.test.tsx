// EATS-002 AC-1/AC-3: the one-time panel (SID, Key, host URL, copy buttons,
// confirm before closing an uncopied key).
import { describe, it, expect, vi } from 'vitest'

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, vars?: Record<string, unknown>) =>
    vars ? `t:${key}:${JSON.stringify(vars)}` : `t:${key}`,
}))

import { Eats365KeyRevealView, type Eats365KeyRevealViewProps } from '@/components/dashboard/integrations/eats365-key-reveal'
import { renderTree, byTestId, textOf } from './render-tree-test-utils'

const KEY = 'k'.repeat(60) + 'z9z9'

function props(overrides: Partial<Eats365KeyRevealViewProps> = {}): Eats365KeyRevealViewProps {
  return {
    reveal: { sid: 'sid-1', key: KEY, hostUrl: 'https://app.example.com/api/integrations/eats365' },
    copiedField: null,
    confirmingClose: false,
    onCopy: vi.fn(),
    onDone: vi.fn(),
    onConfirmClose: vi.fn(),
    onCancelClose: vi.fn(),
    ...overrides,
  }
}

const valueOf = (el: ReturnType<typeof byTestId>) => (el!.props as { value: string }).value

describe('Eats365KeyRevealView', () => {
  it('shows SID, Key and host URL read-only, each with a copy button', () => {
    const onCopy = vi.fn()
    const tree = renderTree(<Eats365KeyRevealView {...props({ onCopy })} />)

    expect(valueOf(byTestId(tree, 'eats365-reveal-sid'))).toBe('sid-1')
    expect(valueOf(byTestId(tree, 'eats365-reveal-key'))).toBe(KEY)
    expect(valueOf(byTestId(tree, 'eats365-reveal-host-url'))).toBe('https://app.example.com/api/integrations/eats365')
    expect((byTestId(tree, 'eats365-reveal-key')!.props as { readOnly: boolean }).readOnly).toBe(true)
    for (const field of ['sid', 'key', 'host-url'] as const) {
      ;(byTestId(tree, `eats365-copy-${field}`)!.props as { onClick: () => void }).onClick()
    }
    expect(onCopy.mock.calls.map((c) => c[0])).toEqual(['sid', 'key', 'hostUrl'])
  })

  it('says the key is shown once; "saved" fires onDone', () => {
    const onDone = vi.fn()
    const tree = renderTree(<Eats365KeyRevealView {...props({ onDone })} />)

    expect(textOf(byTestId(tree, 'eats365-reveal-notice'))).toBe('t:revealNotice')
    ;(byTestId(tree, 'eats365-reveal-done')!.props as { onClick: () => void }).onClick()
    expect(onDone).toHaveBeenCalled()
    expect(byTestId(tree, 'eats365-reveal-close-confirm')).toBeUndefined()
  })

  it('closing an uncopied key asks to confirm first', () => {
    const onConfirmClose = vi.fn()
    const onCancelClose = vi.fn()
    const tree = renderTree(<Eats365KeyRevealView {...props({ confirmingClose: true, onConfirmClose, onCancelClose })} />)

    expect(textOf(byTestId(tree, 'eats365-reveal-close-confirm'))).toContain('t:revealCloseWarning')
    ;(byTestId(tree, 'eats365-reveal-close-confirm-button')!.props as { onClick: () => void }).onClick()
    ;(byTestId(tree, 'eats365-reveal-close-cancel')!.props as { onClick: () => void }).onClick()
    expect(onConfirmClose).toHaveBeenCalled()
    expect(onCancelClose).toHaveBeenCalled()
  })
})
