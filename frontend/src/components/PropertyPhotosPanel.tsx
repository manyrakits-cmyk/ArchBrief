import { useEffect, useRef, useState } from 'react'
import { ImagePlus, Trash2 } from 'lucide-react'

export interface PropertyPhoto { id: string; view_type: 'interior' | 'exterior'; caption?: string; width?: number; height?: number; signed_url?: string | null }
export interface OperationIdentity { projectId: string; navigationId: number; briefId?: string | null; revision?: number | null; draftVersion?: number; photoOperationId?: number; photoAction?: 'upload' | 'remove'; photoId?: string }
interface Props { api: string; projectId: string; headers: () => Promise<Record<string, string>>; photos: PropertyPhoto[]; operationIdentity: () => OperationIdentity; onChange: (photos: PropertyPhoto[], operation: OperationIdentity) => void }

export default function PropertyPhotosPanel({ api, projectId, headers, photos, operationIdentity, onChange }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const [viewType, setViewType] = useState<'interior' | 'exterior'>('interior')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const photoOperationRef = useRef(0)
  const navigationId = operationIdentity().navigationId
  useEffect(() => { setBusy(false); setError(null) }, [projectId, navigationId])
  function isCurrent(operation: OperationIdentity) {
    const current = operationIdentity()
    return current.projectId === operation.projectId && current.navigationId === operation.navigationId &&
      operation.photoOperationId === photoOperationRef.current
  }
  async function upload(file: File) {
    const operation = { ...operationIdentity(), photoOperationId: ++photoOperationRef.current, photoAction: 'upload' as const }
    const operationPhotos = photos
    setBusy(true); setError(null)
    try {
      const h = await headers(); delete h['Content-Type']
      const body = new FormData(); body.append('file', file); body.append('view_type', viewType)
      const response = await fetch(`${api}/api/projects/${projectId}/images`, { method: 'POST', headers: h, body })
      const data = await response.json() as PropertyPhoto & { error?: string }
      if (!response.ok) throw new Error(data.error ?? 'Fotografii se nepodařilo nahrát.')
      if (isCurrent(operation)) onChange([...operationPhotos, data], operation)
    } catch (e) { if (isCurrent(operation)) setError(e instanceof Error ? e.message : 'Fotografii se nepodařilo nahrát.') } finally { if (isCurrent(operation)) setBusy(false) }
  }
  async function remove(id: string) {
    const operation = { ...operationIdentity(), photoOperationId: ++photoOperationRef.current, photoAction: 'remove' as const, photoId: id }
    const operationPhotos = photos
    setBusy(true); setError(null)
    try {
      const response = await fetch(`${api}/api/projects/${projectId}/images/${id}`, { method: 'DELETE', headers: await headers() })
      if (response.ok) onChange(operationPhotos.filter(photo => photo.id !== id), operation)
      else if (isCurrent(operation)) setError('Fotografii se nepodařilo odstranit; zkuste to znovu.')
    } catch (e) { if (isCurrent(operation)) setError(e instanceof Error ? e.message : 'Fotografii se nepodařilo odstranit.') } finally { if (isCurrent(operation)) setBusy(false) }
  }
  return <section className="surface rounded-xl p-3 border border-subtle" aria-labelledby="property-photos-heading">
    <h3 id="property-photos-heading" className="text-sm font-semibold text-primary">Fotografie nemovitosti</h3>
    <p className="text-xs text-faint mt-1">Až 5 podkladů, JPEG/PNG/WebP do 10 MB. Fotografie se před uložením normalizuje.</p>
    <div className="flex gap-2 mt-3">
      <label className="text-xs text-secondary">Pohled<select aria-label="Typ pohledu" value={viewType} onChange={e => setViewType(e.target.value as 'interior' | 'exterior')} className="input-token ml-2 rounded p-1"><option value="interior">Interiér</option><option value="exterior">Exteriér</option></select></label>
      <button type="button" className="header-action rounded px-2 py-1 text-xs" disabled={busy || photos.length >= 5} onClick={() => input.current?.click()}><ImagePlus size={14} className="inline mr-1" />Přidat</button>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) void upload(f); e.currentTarget.value = '' }} />
    </div>
    {error && <p role="alert" className="error-box rounded p-2 mt-2 text-xs">{error}</p>}
    <ul className="mt-2 space-y-1">{photos.map(photo => <li key={photo.id} className="flex items-center justify-between text-xs text-secondary"><span>{photo.view_type === 'interior' ? 'Interiér' : 'Exteriér'} · {photo.width ?? '?'}×{photo.height ?? '?'}</span><button type="button" aria-label="Odstranit fotografii" onClick={() => void remove(photo.id)} className="text-faint hover:text-primary"><Trash2 size={14} /></button></li>)}</ul>
  </section>
}
