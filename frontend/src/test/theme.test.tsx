import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ThemeProvider, ThemeToggle } from '../theme'

describe('theme persistence', () => {
  it('switches theme without affecting an independently owned draft', async () => {
    const user = userEvent.setup()
    render(<ThemeProvider><textarea defaultValue="rozepsaný záměr" /><ThemeToggle /></ThemeProvider>)
    await user.click(screen.getByRole('button'))
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(screen.getByDisplayValue('rozepsaný záměr')).toBeInTheDocument()
    expect(localStorage.getItem('archbrief_theme')).toBe('light')
  })

  it('survives a storage policy that throws', async () => {
    const original = window.localStorage
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new Error('blocked') })
    expect(() => render(<ThemeProvider><ThemeToggle /></ThemeProvider>)).not.toThrow()
    vi.restoreAllMocks()
    void original
  })
})
