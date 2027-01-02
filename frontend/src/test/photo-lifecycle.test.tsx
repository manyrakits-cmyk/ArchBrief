import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'

// Skutečná App a její komponenty; nahrazené jsou jen hranice auth a HTTP.
const auth = vi.hoisted(() => {
  vi.stubEnv('VITE_AB001_ENABLED', 'true')
  return { getSession: vi.fn() }
})
vi.mock('../supabase', () => ({
  supabase: { auth: { getSession: auth.getSession, signOut: vi.fn(), onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }) } },
}))

const session = { data: { session: { access_token: 'test-token', user: { email: 'test@example.com' } } } }
const photo = (id: string, width: number) => ({ id, view_type: 'interior' as const, width, height: 1 })
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

let server: Record<string, ReturnType<typeof photo>[]>
let writes: { method: string; url: string; resolve: (response: Response) => void }[]
let heldList: Promise<Response> | null
let user: ReturnType<typeof userEvent.setup>

beforeEach(() => {
  user = userEvent.setup()
  server = { a: [photo('old', 100)], b: [photo('other', 900)] }
  writes = []
  heldList = null
  auth.getSession.mockReset().mockResolvedValue(session)
  localStorage.clear()
  localStorage.setItem('archbrief_session_id', 'sa')
  localStorage.setItem('archbrief_project_name', 'Projekt A')
  vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    if (method !== 'GET') return new Promise<Response>(resolve => { writes.push({ method, url, resolve }) })
    if (url.endsWith('/api/projects')) return Promise.resolve(json(['a', 'b'].map(id => ({ id, name: `Projekt ${id.toUpperCase()}`, session_id: `s${id}`, updated_at: '2027-01-01' }))))
    const opened = url.match(/\/api\/session\/s(\w)$/)
    if (opened) return Promise.resolve(json({ project_id: opened[1], intent_model: {}, messages: [] }))
    const images = url.match(/\/api\/projects\/(\w)\/images$/)
    if (!images) return Promise.resolve(json([]))
    const held = heldList
    heldList = null
    return held ?? Promise.resolve(json(server[images[1]]))
  })
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

const addButton = () => screen.getByRole('button', { name: /přidat/i })
const deleteButtons = () => screen.queryAllByRole('button', { name: 'Odstranit fotografii' })
const listed = () => screen.queryAllByText(/×1$/).map(item => item.textContent?.replace('Interiér · ', ''))
const chooseFile = () => user.upload(document.querySelector('input[type="file"]') as HTMLInputElement, new File(['x'], 'x.jpg', { type: 'image/jpeg' }))
const answer = (index: number, body: unknown, status = 200) => act(async () => { writes[index].resolve(json(body, status)) })

async function openApp() {
  render(<App />)
  await waitFor(() => expect(listed()).toEqual(['100×1']))
}
async function switchTo(name: string) {
  await user.click(screen.getByRole('button', { name: /projekty/i }))
  await user.click(await screen.findByText(name))
  await screen.findByRole('button', { name: /přidat/i })
}

describe('životní cyklus fotografií', () => {
  it('nahraje během čekání bez ztráty a potom smaže', async () => {
    await openApp()
    await chooseFile()
    await waitFor(() => expect(writes).toHaveLength(1))
    expect(addButton()).toBeDisabled()
    expect(deleteButtons()[0]).toBeDisabled()
    fireEvent.click(deleteButtons()[0])
    // Změna zadání nesmí dokončení fotografie zahodit.
    await user.type(screen.getByLabelText('Požadované změny'), 'nová podlaha')
    await answer(0, photo('new', 200), 201)
    expect(writes).toHaveLength(1)
    expect(listed()).toEqual(['100×1', '200×1'])
    expect(addButton()).toBeEnabled()

    await user.click(deleteButtons()[1])
    await waitFor(() => expect(writes).toHaveLength(2))
    expect(writes[1]).toMatchObject({ method: 'DELETE', url: expect.stringMatching(/\/projects\/a\/images\/new$/) })
    await answer(1, { ok: true })
    expect(listed()).toEqual(['100×1'])
    expect(addButton()).toBeEnabled()
    expect(deleteButtons()[0]).toBeEnabled()
  })

  it('pustí jen jeden požadavek při dvou kliknutích před překreslením', async () => {
    await openApp()
    const button = deleteButtons()[0]
    await act(async () => { button.click(); button.click() })
    expect(writes).toHaveLength(1)
  })

  it('po chybě nahrání i smazání dovolí opakovat', async () => {
    await openApp()
    await chooseFile()
    await waitFor(() => expect(writes).toHaveLength(1))
    await answer(0, { error: 'úložiště selhalo' }, 500)
    expect(screen.getByRole('alert')).toHaveTextContent('úložiště selhalo')
    await chooseFile()
    await waitFor(() => expect(writes).toHaveLength(2))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await answer(1, photo('new', 200), 201)
    expect(listed()).toEqual(['100×1', '200×1'])

    await user.click(deleteButtons()[0])
    await waitFor(() => expect(writes).toHaveLength(3))
    await answer(2, { error: 'operace selhala' }, 500)
    expect(screen.getByRole('alert')).toHaveTextContent(/zkuste to znovu/)
    expect(listed()).toEqual(['100×1', '200×1'])
    await user.click(deleteButtons()[0])
    await waitFor(() => expect(writes).toHaveLength(4))
    await answer(3, { ok: true })
    expect(listed()).toEqual(['200×1'])
  })

  it.each(['upload', 'delete'])('po A→B→A neodešle %s, který čekal na token', async action => {
    await openApp()
    let release!: (value: typeof session) => void
    auth.getSession.mockReturnValueOnce(new Promise(resolve => { release = resolve }))
    if (action === 'upload') await chooseFile()
    else await user.click(deleteButtons()[0])
    await switchTo('Projekt B')
    await switchTo('Projekt A')
    await act(async () => { release(session) })
    expect(writes).toHaveLength(0)
    expect(addButton()).toBeEnabled()
  })

  it.each([
    ['upload', photo('stale', 500), 201],
    ['delete', { ok: true }, 200],
    ['delete', { error: 'stará chyba' }, 500],
  ])('po A→B→A ignoruje starou odpověď (%s) a neodemkne novou operaci', async (action, body, status) => {
    await openApp()
    if (action === 'upload') await chooseFile()
    else await user.click(deleteButtons()[0])
    await waitFor(() => expect(writes).toHaveLength(1))
    await switchTo('Projekt B')
    await switchTo('Projekt A')
    await waitFor(() => expect(listed()).toEqual(['100×1']))
    await chooseFile()
    await waitFor(() => expect(writes).toHaveLength(2))
    await answer(0, body, status)
    expect(listed()).toEqual(['100×1'])
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(addButton()).toBeDisabled()
    await answer(1, photo('new', 200), 201)
    expect(listed()).toEqual(['100×1', '200×1'])
    expect(addButton()).toBeEnabled()
  })

  it('drží zámek i po odchodu do Exportu a zpět', async () => {
    await openApp()
    await chooseFile()
    await waitFor(() => expect(writes).toHaveLength(1))
    await user.click(screen.getByRole('button', { name: /exportovat/i }))
    await user.click(screen.getByRole('button', { name: /zpět/i }))
    expect(addButton()).toBeDisabled()
    expect(deleteButtons()[0]).toBeDisabled()
    await answer(0, photo('new', 200), 201)
    expect(listed()).toEqual(['100×1', '200×1'])
    expect(addButton()).toBeEnabled()
  })

  it('nepřepíše nahranou fotografii seznamem vyžádaným před nahráním', async () => {
    let release!: (response: Response) => void
    heldList = new Promise(resolve => { release = resolve })
    render(<App />)
    await screen.findByRole('button', { name: /přidat/i })
    await chooseFile()
    await waitFor(() => expect(writes).toHaveLength(1))
    server.a = [photo('old', 100), photo('new', 200)]
    await answer(0, photo('new', 200), 201)
    await act(async () => { release(json([photo('old', 100)])) })
    await waitFor(() => expect(listed()).toEqual(['100×1', '200×1']))
  })
})
