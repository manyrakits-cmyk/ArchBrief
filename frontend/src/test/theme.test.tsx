import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ThemeProvider, ThemeToggle } from '../theme'
import ChatPanel from '../components/ChatPanel'

const messages = [{ role: 'assistant' as const, content: 'Neměnná konverzace' }]
const realLocalStorage = window.localStorage

afterEach(() => {
  cleanup()
  localStorage.clear()
  Object.defineProperty(window, 'localStorage', { configurable: true, value: realLocalStorage })
  delete document.documentElement.dataset.theme
  vi.restoreAllMocks()
})

describe('theme persistence', () => {
  it('switches the real ChatPanel theme without remounting, resetting messages, or losing the draft', async () => {
    const user = userEvent.setup()
    const view = render(
      <ThemeProvider>
        <ChatPanel messages={messages} onSend={vi.fn()} isLoading={false} />
        <ThemeToggle />
      </ThemeProvider>,
    )
    const input = screen.getByPlaceholderText('Napište zprávu…')
    fireEvent.change(input, { target: { value: 'rozepsaný záměr' } })
    const panel = screen.getByText('Neměnná konverzace')
    await user.click(screen.getByRole('button', { name: /světlý vzhled/i }))
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(screen.getByText('Neměnná konverzace')).toBe(panel)
    expect(screen.getByDisplayValue('rozepsaný záměr')).toBeInTheDocument()
    expect(view.container.querySelector('.app-shell')).toBeInTheDocument()
  })

  it('persists the selected theme across an unmount and a fresh mount', async () => {
    const user = userEvent.setup()
    const first = render(<ThemeProvider><ThemeToggle /></ThemeProvider>)
    await user.click(screen.getByRole('button'))
    expect(localStorage.getItem('archbrief_theme')).toBe('light')
    first.unmount()
    render(<ThemeProvider><ThemeToggle /></ThemeProvider>)
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(screen.getByRole('button', { name: /tmavý vzhled/i })).toBeInTheDocument()
  })

  it('uses dark mode for missing or invalid stored values', () => {
    localStorage.setItem('archbrief_theme', 'sepia')
    render(<ThemeProvider><ThemeToggle /></ThemeProvider>)
    expect(document.documentElement.dataset.theme).toBe('dark')
    localStorage.removeItem('archbrief_theme')
    cleanup()
    render(<ThemeProvider><ThemeToggle /></ThemeProvider>)
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('keeps switching functional when reading localStorage throws', async () => {
    const user = userEvent.setup()
    const storage = window.localStorage
    Object.defineProperty(window, 'localStorage', { configurable: true, value: {
      getItem: () => { throw new Error('read blocked') },
      setItem: () => undefined,
      removeItem: () => undefined,
      clear: () => undefined,
    } })
    render(<ThemeProvider><ThemeToggle /></ThemeProvider>)
    await user.click(screen.getByRole('button'))
    expect(document.documentElement.dataset.theme).toBe('light')
    Object.defineProperty(window, 'localStorage', { configurable: true, value: storage })
  })

  it('keeps switching functional when writing localStorage throws', async () => {
    const user = userEvent.setup()
    const storage = window.localStorage
    Object.defineProperty(window, 'localStorage', { configurable: true, value: {
      getItem: () => null,
      setItem: () => { throw new Error('write blocked') },
      removeItem: () => undefined,
      clear: () => undefined,
    } })
    render(<ThemeProvider><ThemeToggle /></ThemeProvider>)
    await user.click(screen.getByRole('button'))
    expect(document.documentElement.dataset.theme).toBe('light')
    Object.defineProperty(window, 'localStorage', { configurable: true, value: storage })
  })

  it('does not autofocus on a coarse pointer device', () => {
    const original = window.matchMedia
    window.matchMedia = vi.fn((query: string) => ({
      matches: query.includes('pointer: coarse'), media: query, onchange: null,
      addListener: () => undefined, removeListener: () => undefined,
      addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => false,
    })) as typeof window.matchMedia
    render(<ChatPanel messages={[]} onSend={vi.fn()} isLoading={false} />)
    expect(document.activeElement).not.toBe(screen.getByPlaceholderText('Napište zprávu…'))
    window.matchMedia = original
  })
})
