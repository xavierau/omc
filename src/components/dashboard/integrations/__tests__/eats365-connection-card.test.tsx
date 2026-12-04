// EATS-002 AC-2/AC-3/AC-4/AC-5: the Eats365 card on the detail page.
import { describe, it, expect, vi } from 'vitest'

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, vars?: Record<string, unknown>) =>
    vars ? `t:${key}:${JSON.stringify(vars)}` : `t:${key}`,
}))

import { Eats365ConnectionView, eats365ErrorKey, type Eats365ConnectionViewProps } from '@/components/dashboard/integrations/eats365-connection-card'
import { renderTree, byTestId, textOf } from './render-tree-test-utils'

function props(overrides: Partial<Eats365ConnectionViewProps> = {}): Eats365ConnectionViewProps {
  return {
    sid: '5d000000-0000-4000-8000-000000000001',
    hostUrl: 'https://app.example.com/api/integrations/eats365',
    keyLast4: 'ab12',
    keyRotatedAtText: '4 Dec 2026, 10:00',
    status: 'active',
    isAdmin: true,
    action: 'idle',
    error: null,
    copiedField: null,
    revealSlot: null,
    onCopy: vi.fn(),
    onRequestRotate: vi.fn(),
    onConfirmRotate: vi.fn(),
    onRequestStatus: vi.fn(),
    onConfirmSwitchOff: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  }
}

const click = (tree: ReturnType<typeof renderTree>, id: string) => (byTestId(tree, id)!.props as { onClick: () => void }).onClick()
const CONTROLS = ['eats365-rotate-request', 'eats365-status-toggle', 'eats365-rotate-confirm', 'eats365-status-confirm']

describe('Eats365ConnectionView — what everyone sees (AC-2)', () => {
  it('SID, host URL, key last 4, status and when the key was replaced', () => {
    const tree = renderTree(<Eats365ConnectionView {...props({ isAdmin: false })} />)

    expect((byTestId(tree, 'eats365-sid')!.props as { value: string }).value).toBe('5d000000-0000-4000-8000-000000000001')
    expect((byTestId(tree, 'eats365-host-url')!.props as { value: string }).value).toBe('https://app.example.com/api/integrations/eats365')
    expect(textOf(byTestId(tree, 'eats365-key-last4'))).toBe('t:keyMasked:{"last4":"ab12"}')
    expect(textOf(byTestId(tree, 'eats365-status'))).toBe('t:active')
    expect(textOf(byTestId(tree, 'eats365-key-rotated-at'))).toBe('4 Dec 2026, 10:00')
  })

  it('a key without last4 (made before EATS-002) reads "not shown"', () => {
    const tree = renderTree(<Eats365ConnectionView {...props({ keyLast4: null, keyRotatedAtText: null })} />)
    expect(textOf(byTestId(tree, 'eats365-key-last4'))).toBe('t:keyNotSet')
    expect(textOf(byTestId(tree, 'eats365-key-rotated-at'))).toBe('t:never')
  })
})

describe('Eats365ConnectionView — staff are read-only (AC-5)', () => {
  it('no replace-key or on/off controls, in any state, and no reveal', () => {
    for (const action of ['idle', 'confirmRotate', 'confirmOff'] as const) {
      const tree = renderTree(<Eats365ConnectionView {...props({ isAdmin: false, action, revealSlot: <p data-testid="slot" /> })} />)
      for (const id of [...CONTROLS, 'slot']) expect(byTestId(tree, id)).toBeUndefined()
      expect(textOf(byTestId(tree, 'eats365-read-only'))).toBe('t:readOnlyNote')
    }
  })
})

describe('Eats365ConnectionView — admin (AC-3, AC-4)', () => {
  it('idle: replace key and switch off; asks before either', () => {
    const onRequestRotate = vi.fn()
    const onRequestStatus = vi.fn()
    const tree = renderTree(<Eats365ConnectionView {...props({ onRequestRotate, onRequestStatus })} />)

    expect(textOf(byTestId(tree, 'eats365-status-toggle'))).toBe('t:switchOff')
    click(tree, 'eats365-rotate-request')
    click(tree, 'eats365-status-toggle')
    expect(onRequestRotate).toHaveBeenCalled()
    expect(onRequestStatus).toHaveBeenCalled()
    expect(byTestId(tree, 'eats365-read-only')).toBeUndefined()
  })

  it('inactive: offers switch on', () => {
    const tree = renderTree(<Eats365ConnectionView {...props({ status: 'inactive' })} />)
    expect(textOf(byTestId(tree, 'eats365-status-toggle'))).toBe('t:switchOn')
    expect(textOf(byTestId(tree, 'eats365-status'))).toBe('t:inactive')
  })

  it('confirm replace: warns the POS stops until the new key is entered', () => {
    const onConfirmRotate = vi.fn()
    const tree = renderTree(<Eats365ConnectionView {...props({ action: 'confirmRotate', onConfirmRotate })} />)

    expect(textOf(byTestId(tree, 'eats365-rotate-confirm'))).toContain('t:rotateWarning')
    click(tree, 'eats365-rotate-confirm-button')
    expect(onConfirmRotate).toHaveBeenCalled()
    expect(byTestId(tree, 'eats365-rotate-request')).toBeUndefined()
  })

  it('confirm switch off: warns the POS cannot find members', () => {
    const onConfirmSwitchOff = vi.fn()
    const tree = renderTree(<Eats365ConnectionView {...props({ action: 'confirmOff', onConfirmSwitchOff })} />)

    expect(textOf(byTestId(tree, 'eats365-status-confirm'))).toContain('t:switchOffWarning')
    click(tree, 'eats365-status-confirm-button')
    expect(onConfirmSwitchOff).toHaveBeenCalled()
  })

  it('shows the one-time reveal and errors', () => {
    const tree = renderTree(<Eats365ConnectionView {...props({ revealSlot: <p data-testid="slot" />, error: 'Nope' })} />)
    expect(byTestId(tree, 'slot')).toBeDefined()
    expect(textOf(byTestId(tree, 'eats365-error'))).toBe('Nope')
  })
})

// r2 (review M1): a 409 means another admin changed it first; say so instead
// of the generic failure.
describe('eats365ErrorKey', () => {
  it('conflict reads "changed elsewhere"; anything else keeps its own failure text', () => {
    expect(eats365ErrorKey('conflict', 'rotateFailed')).toBe('changedElsewhere')
    expect(eats365ErrorKey('conflict', 'statusFailed')).toBe('changedElsewhere')
    expect(eats365ErrorKey('rotate_failed', 'rotateFailed')).toBe('rotateFailed')
    expect(eats365ErrorKey('network_error', 'statusFailed')).toBe('statusFailed')
  })
})
