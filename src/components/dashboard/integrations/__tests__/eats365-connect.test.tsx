// EATS-002 AC-1/AC-5: "Connect Eats365" on the integrations list (admin only).
import { describe, it, expect, vi } from 'vitest'

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => `t:${key}`,
}))
vi.mock('@/hooks/integrations-client', () => ({ fetchIntegrations: vi.fn(), createIntegrationRequest: vi.fn() }))

import { Eats365ConnectView, holdsUnsavedKey, type Eats365ConnectViewProps } from '@/components/dashboard/integrations/eats365-connect'
import { IntegrationListView, type IntegrationListViewProps } from '@/components/dashboard/integrations/integration-list'
import { renderTree, byTestId, textOf } from './render-tree-test-utils'

function props(overrides: Partial<Eats365ConnectViewProps> = {}): Eats365ConnectViewProps {
  return {
    step: 'idle',
    name: '',
    error: null,
    revealSlot: null,
    onStart: vi.fn(),
    onNameChange: vi.fn(),
    onSubmit: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  }
}

const click = (tree: ReturnType<typeof renderTree>, id: string) => (byTestId(tree, id)!.props as { onClick: () => void }).onClick()

describe('Eats365ConnectView', () => {
  it('idle: one "Connect Eats365" button', () => {
    const onStart = vi.fn()
    const tree = renderTree(<Eats365ConnectView {...props({ onStart })} />)
    click(tree, 'eats365-connect-start')
    expect(onStart).toHaveBeenCalled()
    expect(byTestId(tree, 'eats365-connect-form')).toBeUndefined()
  })

  it('naming: name input, connect and cancel; inline error', () => {
    const onSubmit = vi.fn()
    const onNameChange = vi.fn()
    const tree = renderTree(<Eats365ConnectView {...props({ step: 'naming', name: 'Central', error: 'Enter a name', onSubmit, onNameChange })} />)

    const input = byTestId(tree, 'eats365-connect-name-input')!.props as { value: string; onChange: (e: unknown) => void }
    expect(input.value).toBe('Central')
    input.onChange({ target: { value: 'Wan Chai' } })
    click(tree, 'eats365-connect-submit')
    expect(onNameChange).toHaveBeenCalledWith('Wan Chai')
    expect(onSubmit).toHaveBeenCalled()
    expect(textOf(byTestId(tree, 'eats365-connect-error'))).toBe('Enter a name')
  })

  it('connecting: the button is disabled', () => {
    const tree = renderTree(<Eats365ConnectView {...props({ step: 'connecting', name: 'Central' })} />)
    expect((byTestId(tree, 'eats365-connect-submit')!.props as { disabled: boolean }).disabled).toBe(true)
  })

  it('revealed: shows the one-time panel instead of the form', () => {
    const tree = renderTree(<Eats365ConnectView {...props({ step: 'revealed', revealSlot: <p data-testid="slot" /> })} />)
    expect(byTestId(tree, 'slot')).toBeDefined()
    expect(byTestId(tree, 'eats365-connect-form')).toBeUndefined()
  })
})

describe('IntegrationListView — Connect Eats365 slot', () => {
  const base: IntegrationListViewProps = {
    integrations: [], isAdmin: true, name: '', onNameChange: vi.fn(), onCreate: vi.fn(), creating: false, createError: null,
    connectEats365: <div data-testid="eats365-connect-slot" />,
  }

  it('admin sees it; staff never do (AC-5)', () => {
    expect(byTestId(renderTree(<IntegrationListView {...base} />), 'eats365-connect-slot')).toBeDefined()
    expect(byTestId(renderTree(<IntegrationListView {...base} isAdmin={false} />), 'eats365-connect-slot')).toBeUndefined()
  })
})

// r2 (review M3): the generic create form reloads the list on success, and a
// reload unmounts the connect panel. While a key is on its way or on screen,
// that form is not offered.
describe('M3: the generic create form while an Eats365 key is unsaved', () => {
  const base: IntegrationListViewProps = {
    integrations: [], isAdmin: true, name: '', onNameChange: vi.fn(), onCreate: vi.fn(), creating: false, createError: null,
    connectEats365: <div data-testid="eats365-connect-slot" />,
  }

  it('connecting and revealed hold an unsaved key; idle and naming do not', () => {
    expect(holdsUnsavedKey('idle')).toBe(false)
    expect(holdsUnsavedKey('naming')).toBe(false)
    expect(holdsUnsavedKey('connecting')).toBe(true)
    expect(holdsUnsavedKey('revealed')).toBe(true)
  })

  it('the list hides the create form but keeps the panel while locked', () => {
    const tree = renderTree(<IntegrationListView {...base} createLocked />)
    expect(byTestId(tree, 'integration-create-form')).toBeUndefined()
    expect(byTestId(tree, 'eats365-connect-slot')).toBeDefined()
  })

  it('the create form is back once unlocked', () => {
    expect(byTestId(renderTree(<IntegrationListView {...base} createLocked={false} />), 'integration-create-form')).toBeDefined()
  })
})
