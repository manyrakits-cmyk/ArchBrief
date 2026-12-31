import { cleanup, render, screen } from '@testing-library/react'
import { afterEach } from 'vitest'
import { describe, expect, it, vi } from 'vitest'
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
})
