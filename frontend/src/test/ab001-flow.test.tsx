import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach } from 'vitest'
import { describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import VisualizationComparison from '../components/VisualizationComparison'
import VisualizationBriefPanel from '../components/VisualizationBriefPanel'
import PropertyPhotosPanel from '../components/PropertyPhotosPanel'
import ModelPanel from '../components/ModelPanel'

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}

describe('AB-001 photographic flow', () => {
  afterEach(cleanup)
  it('keeps the selected private source and result in the comparison', () => {
    render(<VisualizationComparison sourceUrl="/signed/source" resultUrl="/signed/result" prompt="keep the roof" />)
    expect(screen.getByAltText('Před')).toHaveAttribute('src', '/signed/source')
    expect(screen.getByAltText('Návrh')).toHaveAttribute('src', '/signed/result')
    expect(screen.getByText(/keep the roof/)).toBeInTheDocument()
  })

  it('shows explicit re-confirmation for a confirmed brief', () => {
    render(<VisualizationBriefPanel api="" projectId="p" headers={async () => ({})} photos={[{ id: 'i', view_type: 'interior' }]} brief={{ id: 'b', revision: 1, source_image_id: 'i', view_type: 'interior', change_requests: '', preserve_requirements: [] }} onConfirmed={vi.fn()} />)
    expect(screen.getByText('Potvrzená revize 1')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /upravit/i })).toBeInTheDocument()
  })

  it('shows a chat change as an unconfirmed draft', () => {
    render(<VisualizationBriefPanel api="" projectId="p" headers={async () => ({})} photos={[{ id: 'i', view_type: 'interior' }]} brief={{ id: 'b', revision: 1, source_image_id: 'i', view_type: 'interior', change_requests: '', preserve_requirements: [] }} draft={{ source_image_id: 'i', view_type: 'interior', change_requests: 'Požadavek z rozhovoru: jiná barva', preserve_requirements: [] }} onConfirmed={vi.fn()} />)
    expect(screen.getByText(/navrhl změnu zadání/i)).toBeInTheDocument()
    expect(screen.getByDisplayValue('Požadavek z rozhovoru: jiná barva')).toBeInTheDocument()
    expect(screen.queryByText('Potvrzená revize 1')).not.toBeInTheDocument()
  })

  it('starts only from the explicit button and compares the selected run result', async () => {
    const start = vi.fn()
    render(<ModelPanel model={{}} generatedImageUrl="/text-mode" imagePrompt="text" imageError={null} isGenerating={false} onGenerate={vi.fn()} floorplanSvg={null} brief={{ id: 'b', revision: 1, source_image_id: 'i', view_type: 'interior', change_requests: '', preserve_requirements: [] }} onStartVisualization={start} visualizationRuns={[{ id: 'run-1', status: 'completed', result_url: '/signed/run-1', prompt_snapshot: 'brief prompt' }]} selectedVisualizationRunId="run-1" />)
    expect(screen.getByAltText('Návrh')).toHaveAttribute('src', '/signed/run-1')
    expect(screen.getByRole('button', { name: /spustit potvrzenou/i })).toBeInTheDocument()
    await (await import('@testing-library/user-event')).default.setup().click(screen.getByRole('button', { name: /spustit potvrzenou/i }))
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('connects manual edits, confirmation errors and the start gate', async () => {
    const user = (await import('@testing-library/user-event')).default.setup()
    const start = vi.fn()
    function ConnectedBrief() {
      const [brief, setBrief] = useState<{ id: string; revision: number; source_image_id: string; view_type: 'interior' | 'exterior'; change_requests: string; preserve_requirements: string[] }>({ id: 'b', revision: 1, source_image_id: 'i', view_type: 'interior', change_requests: '', preserve_requirements: [] })
      const [draft, setDraft] = useState<{ source_image_id: string; view_type: 'interior' | 'exterior'; change_requests: string; preserve_requirements: string[] } | null>(null)
      const [blocked, setBlocked] = useState(false)
      return <>
        <ModelPanel model={{}} generatedImageUrl={null} imagePrompt={null} imageError={null} isGenerating={false} onGenerate={vi.fn()} floorplanSvg={null}
          api="/api" projectId="p" headers={async () => ({})} photos={[{ id: 'i', view_type: 'interior' }]} brief={brief} briefDraft={draft}
          onPhotosChange={vi.fn()} briefHasUnconfirmedChanges={blocked} onBriefEditStateChange={editing => setBlocked(editing)} onBriefDraftChange={setDraft}
          onBriefReverted={() => { setDraft(null); setBlocked(false) }} onBriefConfirmed={next => { setBrief(next); setDraft(null); setBlocked(false) }} onStartVisualization={start} />
      </>
    }
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: 'potvrzení selhalo' }), { status: 500 }))
    render(<ConnectedBrief />)
    await user.click(screen.getByRole('button', { name: /upravit a znovu potvrdit/i }))
    await user.type(screen.getByLabelText('Požadované změny'), ' nový požadavek')
    expect(screen.getByRole('button', { name: /spustit potvrzenou/i })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: /potvrdit zadání/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('potvrzení selhalo')
    expect(screen.getByRole('button', { name: /spustit potvrzenou/i })).toBeDisabled()
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ id: 'b2', revision: 2, source_image_id: 'i', view_type: 'interior', change_requests: 'nový požadavek', preserve_requirements: [], confirmed_at: 'now' }), { status: 201 }))
    await user.click(screen.getByRole('button', { name: /potvrdit zadání/i }))
    expect(await screen.findByText('Potvrzená revize 2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /spustit potvrzenou/i })).not.toBeDisabled()
    fetchMock.mockRestore()
  })

  it('rejects a confirmation response after a newer draft edit and preserves that draft', async () => {
    const user = (await import('@testing-library/user-event')).default.setup()
    const auth = deferred<Record<string, string>>()
    const response = deferred<Response>()
    const confirmed = vi.fn()
    let version = 0
    function Harness() {
      const [draft, setDraft] = useState<{ source_image_id: string; view_type: 'interior' | 'exterior'; change_requests: string; preserve_requirements: string[] } | null>(null)
      return <VisualizationBriefPanel api="/api" projectId="p" headers={() => auth.promise} photos={[{ id: 'i', view_type: 'interior' }]} brief={{ id: 'b', revision: 1, source_image_id: 'i', view_type: 'interior', change_requests: 'původní', preserve_requirements: [] }} operationIdentity={() => ({ projectId: 'p', navigationId: 7, briefId: 'b', revision: 1, draftVersion: version })} onEditStateChange={() => { version += 1 }} onDraftChange={next => { version += 1; setDraft(next) }} onConfirmed={confirmed} />
    }
    vi.spyOn(globalThis, 'fetch').mockReturnValue(response.promise)
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: /upravit a znovu potvrdit/i }))
    await user.clear(screen.getByLabelText('Požadované změny'))
    await user.type(screen.getByLabelText('Požadované změny'), 'nový draft')
    await user.click(screen.getByRole('button', { name: /potvrdit zadání/i }))
    auth.resolve({})
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(1))
    await user.clear(screen.getByLabelText('Požadované změny'))
    await user.type(screen.getByLabelText('Požadované změny'), 'ještě novější draft')
    response.resolve(new Response(JSON.stringify({ id: 'b2', revision: 2, source_image_id: 'i', view_type: 'interior', change_requests: 'nový draft', preserve_requirements: [] }), { status: 201 }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/změnilo/i))
    expect(confirmed).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Požadované změny')).toHaveValue('ještě novější draft')
    vi.restoreAllMocks()
  })

  it('disables the confirmation action after the first click', async () => {
    const user = (await import('@testing-library/user-event')).default.setup()
    const response = deferred<Response>()
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockReturnValue(response.promise)
    render(<VisualizationBriefPanel api="/api" projectId="p" headers={async () => ({})} photos={[{ id: 'i', view_type: 'interior' }]} brief={null} operationIdentity={() => ({ projectId: 'p', navigationId: 1, draftVersion: 0 })} onConfirmed={vi.fn()} />)
    const button = screen.getByRole('button', { name: /potvrdit zadání/i })
    await user.click(button)
    await user.click(button)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    response.resolve(new Response(JSON.stringify({ id: 'b', revision: 1, source_image_id: 'i', view_type: 'interior', change_requests: '', preserve_requirements: [] }), { status: 201 }))
    vi.restoreAllMocks()
  })

  it('connects the second-photo selection through the production parent callback into confirmation', async () => {
    const user = (await import('@testing-library/user-event')).default.setup()
    const confirmed = vi.fn()
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      id: 'b2', revision: 2, source_image_id: 'photo-b', view_type: 'interior', change_requests: '', preserve_requirements: [],
    }), { status: 201 }))
    function ConnectedProductionFlow() {
      type Brief = { id: string; revision: number; source_image_id: string; view_type: 'interior' | 'exterior'; change_requests: string; preserve_requirements: string[] }
      type Draft = Omit<Brief, 'id' | 'revision'>
      const [brief, setBrief] = useState<Brief>({ id: 'b1', revision: 1, source_image_id: 'photo-a', view_type: 'interior', change_requests: '', preserve_requirements: [] })
      const [draft, setDraft] = useState<Draft | null>(null)
      const [editing, setEditing] = useState(false)
      const photos = [{ id: 'photo-a', view_type: 'interior' as const }, { id: 'photo-b', view_type: 'interior' as const }]
      return <ModelPanel model={{}} generatedImageUrl={null} imagePrompt={null} imageError={null} isGenerating={false} onGenerate={vi.fn()} floorplanSvg={null}
        api="/api" projectId="p" headers={async () => ({})} photos={photos} brief={brief} briefDraft={draft}
        onPhotosChange={vi.fn()} briefHasUnconfirmedChanges={editing}
        onBriefEditStateChange={setEditing} onBriefDraftChange={setDraft}
        onBriefConfirmed={next => { confirmed(next); setBrief(next); setDraft(null); setEditing(false) }} />
    }
    render(<ConnectedProductionFlow />)
    await user.click(screen.getByRole('button', { name: /upravit a znovu potvrdit/i }))
    await user.selectOptions(screen.getByLabelText('Výchozí fotografie'), 'photo-b')
    expect(screen.getByLabelText('Výchozí fotografie')).toHaveValue('photo-b')
    await user.click(screen.getByRole('button', { name: /potvrdit zadání/i }))
    await waitFor(() => expect(confirmed).toHaveBeenCalledTimes(1))
    expect(fetchMock).toHaveBeenCalledWith('/api/api/projects/p/visualization-briefs', expect.objectContaining({
      body: expect.stringContaining('"source_image_id":"photo-b"'),
    }))
    expect(screen.getByText('Potvrzená revize 2')).toBeInTheDocument()
    fetchMock.mockRestore()
  })

  it('keeps a photo operation alive across brief edits and releases busy on success and error', async () => {
    const user = (await import('@testing-library/user-event')).default.setup()
    const response = deferred<Response>()
    let draftVersion = 0
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockReturnValue(response.promise)
    const file = new File(['jpeg'], 'new.jpg', { type: 'image/jpeg' })
    const onChange = vi.fn()
    const identity = () => ({ projectId: 'p', navigationId: 1, draftVersion })
    const { rerender } = render(<PropertyPhotosPanel api="/api" projectId="p" headers={async () => ({ 'Content-Type': 'application/json' })} photos={[{ id: 'a', view_type: 'interior' }]} operationIdentity={identity} onChange={onChange} />)
    await user.click(screen.getByRole('button', { name: /přidat/i }))
    await user.upload(document.querySelector('input[type="file"]') as HTMLInputElement, file)
    draftVersion += 1
    rerender(<PropertyPhotosPanel api="/api" projectId="p" headers={async () => ({ 'Content-Type': 'application/json' })} photos={[{ id: 'a', view_type: 'interior' }]} operationIdentity={identity} onChange={onChange} />)
    response.resolve(new Response(JSON.stringify({ id: 'b', view_type: 'interior' }), { status: 201 }))
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('button', { name: /přidat/i })).not.toBeDisabled()
    fetchMock.mockRestore()
  })

  it('does not let an old navigation finally unlock a newer photo operation, and reports current errors', async () => {
    const user = (await import('@testing-library/user-event')).default.setup()
    const first = deferred<Response>()
    const second = deferred<Response>()
    let navigationId = 1
    const responses = [first.promise, second.promise]
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(() => responses.shift() as Promise<Response>)
    const file = new File(['jpeg'], 'new.jpg', { type: 'image/jpeg' })
    const onChange = vi.fn()
    const identity = () => ({ projectId: navigationId === 1 ? 'a' : 'b', navigationId })
    const view = (project: string) => <PropertyPhotosPanel api="/api" projectId={project} headers={async () => ({})} photos={[]} operationIdentity={identity} onChange={onChange} />
    const { rerender } = render(view('a'))
    await user.upload(document.querySelector('input[type="file"]') as HTMLInputElement, file)
    navigationId = 2
    rerender(view('b'))
    await user.upload(document.querySelector('input[type="file"]') as HTMLInputElement, file)
    first.resolve(new Response(JSON.stringify({ id: 'old', view_type: 'interior' }), { status: 201 }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(screen.getByRole('button', { name: /přidat/i })).toBeDisabled()
    second.resolve(new Response(JSON.stringify({ error: 'server odmítl upload' }), { status: 500 }))
    expect(await screen.findByRole('alert')).toHaveTextContent('server odmítl upload')
    expect(screen.getByRole('button', { name: /přidat/i })).not.toBeDisabled()
    expect(onChange).not.toHaveBeenCalled()
    fetchMock.mockRestore()
  })
})
