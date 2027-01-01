import { useEffect, useRef, useState } from 'react'
import { CheckCircle2 } from 'lucide-react'
import type { OperationIdentity, PropertyPhoto } from './PropertyPhotosPanel'

interface Brief { id: string; revision: number; source_image_id: string; view_type: 'interior' | 'exterior'; change_requests: string; preserve_requirements: string[]; confirmed_at?: string }
interface Draft { source_image_id: string; view_type: 'interior' | 'exterior'; change_requests: string; preserve_requirements: string[] }
interface Props {
  api: string; projectId: string; headers: () => Promise<Record<string, string>>; photos: PropertyPhoto[]
  brief: Brief | null; draft?: Draft | null; operationIdentity?: () => OperationIdentity
  onConfirmed: (brief: Brief, operation?: OperationIdentity) => void
  onEditStateChange?: (editing: boolean) => void; onDraftChange?: (draft: Draft) => void; onReverted?: () => void
}

export default function VisualizationBriefPanel({ api, projectId, headers, photos, brief, draft = null, operationIdentity, onConfirmed, onEditStateChange, onDraftChange, onReverted }: Props) {
  const [source, setSource] = useState(brief?.source_image_id ?? photos[0]?.id ?? '')
  const [view, setView] = useState<'interior' | 'exterior'>(brief?.view_type ?? 'interior')
  const [changes, setChanges] = useState(brief?.change_requests ?? '')
  const [preserve, setPreserve] = useState((brief?.preserve_requirements ?? []).join(', '))
  const [editing, setEditing] = useState(!brief)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const draftVersionRef = useRef(0)
  const operationRef = useRef<OperationIdentity | null>(null)

  useEffect(() => { if (!photos.some(photo => photo.id === source)) setSource(photos[0]?.id ?? '') }, [photos, source])
  useEffect(() => {
    if (brief && !editing) { setSource(brief.source_image_id); setView(brief.view_type); setChanges(brief.change_requests); setPreserve(brief.preserve_requirements.join(', ')) }
  }, [brief, editing])
  useEffect(() => {
    if (draft) { setSource(draft.source_image_id); setView(draft.view_type); setChanges(draft.change_requests); setPreserve(draft.preserve_requirements.join(', ')); setEditing(true) }
  }, [draft])

  function bumpDraftVersion() { draftVersionRef.current += 1 }
  function draftValue(nextChanges = changes, nextPreserve = preserve, nextSource = source, nextView = view): Draft {
    return { source_image_id: nextSource, view_type: nextView, change_requests: nextChanges, preserve_requirements: nextPreserve.split(',').map(x => x.trim()).filter(Boolean) }
  }
  function markEdited() { bumpDraftVersion(); setEditing(true); onEditStateChange?.(true); onDraftChange?.(draftValue()) }
  function updateDraft(next: Draft) { bumpDraftVersion(); onEditStateChange?.(true); onDraftChange?.(next) }
  function revert() {
    if (!brief) return
    bumpDraftVersion(); setSource(brief.source_image_id); setView(brief.view_type); setChanges(brief.change_requests); setPreserve(brief.preserve_requirements.join(', ')); setEditing(false); setError(null)
    onEditStateChange?.(false); onReverted?.()
  }

  async function confirm() {
    const identity = operationIdentity?.() ?? { projectId, navigationId: 0 }
    const operation = { ...identity, draftVersion: identity.draftVersion ?? 0 }
    operationRef.current = operation
    const localDraftVersion = draftVersionRef.current
    const payload = draftValue()
    setBusy(true); setError(null)
    function stillCurrent() {
      const current = operationIdentity?.()
      return draftVersionRef.current === localDraftVersion && (!current ||
        (current.projectId === operation.projectId && current.navigationId === operation.navigationId && current.briefId === operation.briefId && current.revision === operation.revision && current.draftVersion === operation.draftVersion))
    }
    try {
      const h = await headers()
      if (!stillCurrent()) throw new Error('Zadání se mezitím změnilo; potvrzení nebylo použito.')
      const res = await fetch(`${api}/api/projects/${projectId}/visualization-briefs`, { method: 'POST', headers: h, body: JSON.stringify(payload) })
      const data = await res.json() as Brief & { error?: string }
      if (!res.ok) throw new Error(data.error ?? 'Brief se nepodařilo potvrdit.')
      if (!stillCurrent()) throw new Error('Zadání se mezitím změnilo; staré potvrzení nebylo použito.')
      onConfirmed(data, operation); setEditing(false)
    } catch (e) {
      if (operationRef.current === operation) setError(e instanceof Error ? e.message : 'Brief se nepodařilo potvrdit.')
    } finally {
      if (operationRef.current === operation) { operationRef.current = null; setBusy(false) }
    }
  }

  return <section className="surface rounded-xl p-3 border border-subtle" aria-labelledby="brief-heading">
    <h3 id="brief-heading" className="text-sm font-semibold text-primary">Zadání vizualizace</h3>
    {draft && <p className="text-xs text-secondary mt-2">Rozhovor navrhl změnu zadání. Zkontrolujte ji a potvrďte novou revizi; bez potvrzení se nepoužije.</p>}
    {brief && !editing && <div className="text-xs text-secondary mt-2"><p><CheckCircle2 size={14} className="inline mr-1 text-green-500" />Potvrzená revize {brief.revision}</p><p className="mt-1">Změny: {brief.change_requests || 'neuvedeny'}</p><p>Zachovat: {brief.preserve_requirements.join(', ') || 'neuvedeno'}</p><button type="button" className="header-action rounded px-2 py-1 mt-2" onClick={markEdited}>Upravit a znovu potvrdit</button></div>}
    {editing && <div className="space-y-2 mt-2">
      <label className="block text-xs text-secondary">Výchozí fotografie<select aria-label="Výchozí fotografie" value={source} onChange={e => { const next = e.target.value; setSource(next); updateDraft(draftValue(changes, preserve, next)) }} className="input-token rounded p-1 ml-2">{photos.map(photo => <option key={photo.id} value={photo.id}>{photo.view_type === 'interior' ? 'Interiér' : 'Exteriér'} · {photo.id.slice(0, 8)}</option>)}</select></label>
      <label className="block text-xs text-secondary">Pohled<select aria-label="Pohled návrhu" value={view} onChange={e => { const next = e.target.value as 'interior' | 'exterior'; setView(next); updateDraft(draftValue(changes, preserve, source, next)) }} className="input-token rounded w-full p-2 text-xs"><option value="interior">Interiér</option><option value="exterior">Exteriér</option></select></label>
      <textarea aria-label="Požadované změny" value={changes} onChange={e => { setChanges(e.target.value); updateDraft(draftValue(e.target.value)) }} placeholder="Co změnit…" className="input-token rounded w-full p-2 text-xs" rows={2} />
      <input aria-label="Zachovat" value={preserve} onChange={e => { setPreserve(e.target.value); updateDraft(draftValue(changes, e.target.value)) }} placeholder="Zachovat, oddělené čárkou" className="input-token rounded w-full p-2 text-xs" />
      <div className="flex gap-2"><button type="button" disabled={busy || !source} onClick={() => void confirm()} className="accent-button rounded px-3 py-2 text-xs">{busy ? 'Potvrzuji…' : 'Potvrdit zadání'}</button>{brief && <button type="button" disabled={busy} onClick={revert} className="header-action rounded px-3 py-2 text-xs">Zrušit změny</button>}</div>
      {error && <p role="alert" className="error-box rounded p-2 text-xs">{error}</p>}
    </div>}
  </section>
}
