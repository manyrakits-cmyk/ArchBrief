import { useEffect, useState } from 'react'
import { CheckCircle2 } from 'lucide-react'
import type { PropertyPhoto } from './PropertyPhotosPanel'
interface Brief { id: string; revision: number; source_image_id: string; view_type: 'interior' | 'exterior'; change_requests: string; preserve_requirements: string[]; confirmed_at?: string }
interface Draft { source_image_id: string; view_type: 'interior' | 'exterior'; change_requests: string; preserve_requirements: string[] }
interface Props { api: string; projectId: string; headers: () => Promise<Record<string, string>>; photos: PropertyPhoto[]; brief: Brief | null; draft?: Draft | null; onConfirmed: (brief: Brief) => void; onEditStateChange?: (editing: boolean) => void; onDraftChange?: (draft: Draft) => void; onReverted?: () => void }
export default function VisualizationBriefPanel({ api, projectId, headers, photos, brief, draft = null, onConfirmed, onEditStateChange, onDraftChange, onReverted }: Props) {
  const [source, setSource] = useState(brief?.source_image_id ?? photos[0]?.id ?? ''); const [view, setView] = useState<'interior' | 'exterior'>(brief?.view_type ?? 'interior'); const [changes, setChanges] = useState(brief?.change_requests ?? ''); const [preserve, setPreserve] = useState((brief?.preserve_requirements ?? []).join(', ')); const [editing, setEditing] = useState(!brief); const [error, setError] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!photos.some(photo => photo.id === source)) setSource(photos[0]?.id ?? '')
  }, [photos, source])
  useEffect(() => {
    if (brief && !editing) { setSource(brief.source_image_id); setView(brief.view_type); setChanges(brief.change_requests); setPreserve(brief.preserve_requirements.join(', ')) }
  }, [brief, editing])
  useEffect(() => {
    if (!draft) return
    setSource(draft.source_image_id); setView(draft.view_type); setChanges(draft.change_requests); setPreserve(draft.preserve_requirements.join(', ')); setEditing(true)
  }, [draft])
  function markEdited() {
    setEditing(true)
    onEditStateChange?.(true)
    onDraftChange?.({ source_image_id: source, view_type: view, change_requests: changes, preserve_requirements: preserve.split(',').map(x => x.trim()).filter(Boolean) })
  }
  function updateDraft(next: Draft) {
    onEditStateChange?.(true)
    onDraftChange?.(next)
  }
  function revert() {
    if (!brief) return
    setSource(brief.source_image_id); setView(brief.view_type); setChanges(brief.change_requests); setPreserve(brief.preserve_requirements.join(', ')); setEditing(false); setError(null)
    onEditStateChange?.(false); onReverted?.()
  }
  async function confirm() {
    onEditStateChange?.(true); setBusy(true); setError(null)
    try { const res = await fetch(`${api}/api/projects/${projectId}/visualization-briefs`, { method: 'POST', headers: await headers(), body: JSON.stringify({ source_image_id: source, view_type: view, change_requests: changes, preserve_requirements: preserve.split(',').map(x => x.trim()).filter(Boolean) }) }); const data = await res.json() as Brief & { error?: string }; if (!res.ok) throw new Error(data.error ?? 'Brief se nepodařilo potvrdit.'); onConfirmed(data); setEditing(false) } catch (e) { setError(e instanceof Error ? e.message : 'Brief se nepodařilo potvrdit.') } finally { setBusy(false) }
  }
  return <section className="surface rounded-xl p-3 border border-subtle" aria-labelledby="brief-heading"><h3 id="brief-heading" className="text-sm font-semibold text-primary">Zadání vizualizace</h3>{draft && <p className="text-xs text-secondary mt-2">Rozhovor navrhl změnu zadání. Zkontrolujte ji a potvrďte novou revizi; bez potvrzení se nepoužije.</p>}{brief && !editing && <div className="text-xs text-secondary mt-2"><p><CheckCircle2 size={14} className="inline mr-1 text-green-500" />Potvrzená revize {brief.revision}</p><p className="mt-1">Změny: {brief.change_requests || 'neuvedeny'}</p><p>Zachovat: {brief.preserve_requirements.join(', ') || 'neuvedeno'}</p><button type="button" className="header-action rounded px-2 py-1 mt-2" onClick={markEdited}>Upravit a znovu potvrdit</button></div>}{editing && <div className="space-y-2 mt-2"><label className="block text-xs text-secondary">Výchozí fotografie<select aria-label="Výchozí fotografie" value={source} onChange={e => { setSource(e.target.value); updateDraft({ source_image_id: e.target.value, view_type: view, change_requests: changes, preserve_requirements: preserve.split(',').map(x => x.trim()).filter(Boolean) }) }} className="input-token rounded p-1 ml-2">{photos.map(photo => <option key={photo.id} value={photo.id}>{photo.view_type === 'interior' ? 'Interiér' : 'Exteriér'} · {photo.id.slice(0, 8)}</option>)}</select></label><label className="block text-xs text-secondary">Pohled<select aria-label="Pohled návrhu" value={view} onChange={e => { const next = e.target.value as 'interior' | 'exterior'; setView(next); updateDraft({ source_image_id: source, view_type: next, change_requests: changes, preserve_requirements: preserve.split(',').map(x => x.trim()).filter(Boolean) }) }} className="input-token rounded w-full p-2 text-xs"><option value="interior">Interiér</option><option value="exterior">Exteriér</option></select></label><textarea aria-label="Požadované změny" value={changes} onChange={e => { setChanges(e.target.value); updateDraft({ source_image_id: source, view_type: view, change_requests: e.target.value, preserve_requirements: preserve.split(',').map(x => x.trim()).filter(Boolean) }) }} placeholder="Co změnit…" className="input-token rounded w-full p-2 text-xs" rows={2} /><input aria-label="Zachovat" value={preserve} onChange={e => { setPreserve(e.target.value); updateDraft({ source_image_id: source, view_type: view, change_requests: changes, preserve_requirements: e.target.value.split(',').map(x => x.trim()).filter(Boolean) }) }} placeholder="Zachovat, oddělené čárkou" className="input-token rounded w-full p-2 text-xs" /><div className="flex gap-2"><button type="button" disabled={busy || !source} onClick={() => void confirm()} className="accent-button rounded px-3 py-2 text-xs">{busy ? 'Potvrzuji…' : 'Potvrdit zadání'}</button>{brief && <button type="button" disabled={busy} onClick={revert} className="header-action rounded px-3 py-2 text-xs">Zrušit změny</button>}</div>{error && <p role="alert" className="error-box rounded p-2 text-xs">{error}</p>}</div>}</section>
}
