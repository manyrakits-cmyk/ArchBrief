import { useRef, useState, useSyncExternalStore } from 'react'
import { ImagePlus, Trash2 } from 'lucide-react'

export interface PropertyPhoto { id: string; view_type: 'interior' | 'exterior'; caption?: string; width?: number; height?: number; signed_url?: string | null }
export interface OperationIdentity { projectId: string; navigationId: number; briefId?: string | null; revision?: number | null; draftVersion?: number; photoOperationId?: number; photoAction?: 'upload' | 'remove'; photoId?: string }
interface Props { api: string; projectId: string; headers: () => Promise<Record<string, string>>; photos: PropertyPhoto[]; operationIdentity: () => OperationIdentity; onChange: (photos: PropertyPhoto[], operation: OperationIdentity) => void; store?: PhotoStore }

// Drží běžící operaci a poslední chybu mimo panel, aby přežily jeho odpojení (např. přechod do Exportu).
export function createPhotoStore() {
  let state: { operation: OperationIdentity | null; error: { operation: OperationIdentity; message: string } | null } = { operation: null, error: null }
  let lastOperationId = 0
  const listeners = new Set<() => void>()
  return {
    get: () => state,
    set: (next: typeof state) => { state = next; listeners.forEach(listener => listener()) },
    nextId: () => ++lastOperationId,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
  }
}
export type PhotoStore = ReturnType<typeof createPhotoStore>

function sameNavigation(a: OperationIdentity, b: OperationIdentity) {
  return a.projectId === b.projectId && a.navigationId === b.navigationId
}

export default function PropertyPhotosPanel({ api, projectId, headers, photos, operationIdentity, onChange, store: sharedStore }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const [viewType, setViewType] = useState<'interior' | 'exterior'>('interior')
  const [ownStore] = useState(createPhotoStore)
  const store = sharedStore ?? ownStore
  const state = useSyncExternalStore(store.subscribe, store.get)
  const identity = operationIdentity()
  const busy = state.operation !== null && sameNavigation(state.operation, identity)
  const error = state.error && sameNavigation(state.error.operation, identity) ? state.error.message : null
  function isCurrent(operation: OperationIdentity) {
    return store.get().operation === operation && sameNavigation(operationIdentity(), operation)
  }
  // Zámek se bere synchronně: druhé kliknutí před překreslením už neprojde.
  async function run(action: { photoAction: 'upload' | 'remove'; photoId?: string }, fallback: string, task: (operation: OperationIdentity) => Promise<void>) {
    const current = operationIdentity()
    const held = store.get().operation
    if (held && sameNavigation(held, current)) return
    const operation: OperationIdentity = { ...current, ...action, photoOperationId: store.nextId() }
    store.set({ operation, error: null })
    let failure: string | null = null
    try { await task(operation) }
    catch (e) { failure = e instanceof Error ? e.message : fallback }
    finally {
      // Uvolnit jen vlastní zámek; novější operaci po navigaci nechat být.
      if (store.get().operation === operation) store.set({ operation: null, error: failure ? { operation, message: failure } : null })
    }
  }
  function upload(file: File) {
    const operationPhotos = photos
    return run({ photoAction: 'upload' }, 'Fotografii se nepodařilo nahrát.', async operation => {
      const h = await headers(); delete h['Content-Type']
      if (!isCurrent(operation)) return
      const body = new FormData(); body.append('file', file); body.append('view_type', viewType)
      const response = await fetch(`${api}/api/projects/${projectId}/images`, { method: 'POST', headers: h, body })
      const data = await response.json() as PropertyPhoto & { error?: string }
      if (!response.ok) throw new Error(data.error ?? 'Fotografii se nepodařilo nahrát.')
      if (isCurrent(operation)) onChange([...operationPhotos, data], operation)
    })
  }
  function remove(id: string) {
    const operationPhotos = photos
    return run({ photoAction: 'remove', photoId: id }, 'Fotografii se nepodařilo odstranit.', async operation => {
      const h = await headers()
      if (!isCurrent(operation)) return
      const response = await fetch(`${api}/api/projects/${projectId}/images/${id}`, { method: 'DELETE', headers: h })
      if (!response.ok) throw new Error('Fotografii se nepodařilo odstranit; zkuste to znovu.')
      if (isCurrent(operation)) onChange(operationPhotos.filter(photo => photo.id !== id), operation)
    })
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
    <ul className="mt-2 space-y-1">{photos.map(photo => <li key={photo.id} className="flex items-center justify-between text-xs text-secondary"><span>{photo.view_type === 'interior' ? 'Interiér' : 'Exteriér'} · {photo.width ?? '?'}×{photo.height ?? '?'}</span><button type="button" aria-label="Odstranit fotografii" disabled={busy} onClick={() => void remove(photo.id)} className="text-faint hover:text-primary disabled:opacity-50"><Trash2 size={14} /></button></li>)}</ul>
  </section>
}
