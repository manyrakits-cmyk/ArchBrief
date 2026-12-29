import { render, screen, cleanup, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ExportPage from '../components/ExportPage'
import ProjectList from '../components/ProjectList'
import FloorplanPanel from '../components/FloorplanPanel'
import { ThemeProvider, ThemeToggle } from '../theme'

vi.mock('../supabase', () => ({
  supabase: { auth: { signOut: vi.fn() } },
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
  delete document.documentElement.dataset.theme
})

const exportProps = {
  sessionId: 'session-1',
  projectName: 'Dlouhý název projektu',
  intentModel: {
    intent: { primary_goal: 'Rodinné bydlení' },
    project: { type: 'Novostavba' },
    site: { location: 'Brno' },
    program: { spaces: [{ name: 'Obývací pokoj', area_target: 30 }, { name: 'Ložnice', area: 14 }] },
  },
  generatedImageUrl: null,
  floorplanSvg: null,
  authToken: 'test-token',
  onBack: vi.fn(),
}

describe('theme-aware component surfaces', () => {
  it('renders export headings and room table with semantic tokens in both themes', async () => {
    const user = userEvent.setup()
    render(<ThemeProvider><ExportPage {...exportProps} /><ThemeToggle /></ThemeProvider>)
    expect(screen.getByRole('heading', { name: 'Váš ArchBrief je připraven' })).toHaveClass('text-primary')
    expect(screen.getByText('Dlouhý název projektu')).toHaveClass('text-primary')
    expect(screen.getByRole('table').querySelector('.table-accent')).toBeInTheDocument()
    expect(screen.getAllByRole('row')[1]).toHaveClass('table-row')
    expect(screen.getByText('Rodinné bydlení')).toHaveClass('text-primary')
    await user.click(screen.getAllByRole('button', { name: /světlý vzhled/i })[0])
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(screen.getByRole('heading', { name: 'Váš ArchBrief je připraven' })).toHaveClass('text-primary')
  })

  it('renders project cards and empty-state token classes without old dark utilities', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ([{
      id: 'p1', name: 'Dům', type: 'Rodinný', updated_at: '2026-01-01T00:00:00Z', session_id: 's1',
    }]) }))
    const user = { email: 'very-long@example.com', id: 'u1' } as never
    render(<ThemeProvider><ProjectList user={user} authToken="token" onOpenProject={vi.fn()} onNewProject={vi.fn()} /></ThemeProvider>)
    await waitFor(() => expect(screen.getByText('Dům')).toBeInTheDocument())
    expect(screen.getByRole('heading', { name: 'Moje projekty' })).toHaveClass('text-primary')
    expect(screen.getByText('Dům')).toHaveClass('text-primary')
    const classNames = Array.from(document.querySelectorAll<HTMLElement>('*')).map(element => element.className)
    expect(classNames.some(className => typeof className === 'string' && className.includes('bg-[#'))).toBe(false)
  })

  it('uses currentColor for the floorplan placeholder icon and semantic empty text', () => {
    render(<FloorplanPanel svg={null} />)
    expect(screen.getByText(/Půdorys se zobrazí/)).toHaveClass('text-muted')
    expect(document.querySelector('svg')).toHaveClass('text-muted')
    expect(document.querySelector('svg')).toHaveAttribute('stroke', 'currentColor')
  })
})
