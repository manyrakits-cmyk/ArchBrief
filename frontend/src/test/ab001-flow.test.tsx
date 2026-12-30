import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import VisualizationComparison from '../components/VisualizationComparison'
import VisualizationBriefPanel from '../components/VisualizationBriefPanel'

describe('AB-001 photographic flow', () => {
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
})
