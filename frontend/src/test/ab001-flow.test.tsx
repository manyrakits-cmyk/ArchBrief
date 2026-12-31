import { cleanup, render, screen } from '@testing-library/react'
import { afterEach } from 'vitest'
import { describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import VisualizationComparison from '../components/VisualizationComparison'
import VisualizationBriefPanel from '../components/VisualizationBriefPanel'
import ModelPanel from '../components/ModelPanel'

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
})
