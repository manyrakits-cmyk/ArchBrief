import { useState } from 'react'
import { Image, RefreshCw, Trash2 } from 'lucide-react'
import type { IntentModel } from '../App'
import FloorplanPanel from './FloorplanPanel'
import PropertyPhotosPanel, { type OperationIdentity, type PhotoStore, type PropertyPhoto } from './PropertyPhotosPanel'
import VisualizationBriefPanel from './VisualizationBriefPanel'
import VisualizationComparison from './VisualizationComparison'

interface Props {
  model: IntentModel; generatedImageUrl: string | null; imagePrompt: string | null
  imageError: string | null; isGenerating: boolean; onGenerate: (referenceUrl?: string) => void
  floorplanSvg: string | null
  api?: string; projectId?: string | null; headers?: () => Promise<Record<string, string>>
  photos?: PropertyPhoto[]; brief?: { id: string; revision: number; source_image_id: string; view_type: 'interior' | 'exterior'; change_requests: string; preserve_requirements: string[] } | null
  briefDraft?: { source_image_id: string; view_type: 'interior' | 'exterior'; change_requests: string; preserve_requirements: string[] } | null
  operationIdentity?: () => OperationIdentity
  photoStore?: PhotoStore
  onPhotosChange?: (photos: PropertyPhoto[], operation: OperationIdentity) => void; onBriefConfirmed?: (brief: { id: string; revision: number; source_image_id: string; view_type: 'interior' | 'exterior'; change_requests: string; preserve_requirements: string[] }, operation?: OperationIdentity) => void
  briefHasUnconfirmedChanges?: boolean; onBriefEditStateChange?: (editing: boolean) => void; onBriefDraftChange?: (draft: { source_image_id: string; view_type: 'interior' | 'exterior'; change_requests: string; preserve_requirements: string[] }) => void; onBriefReverted?: () => void
  onStartVisualization?: () => void
  visualizationRuns?: { id: string; status: string; result_url?: string | null; prompt_snapshot?: string | null }[]
  selectedVisualizationRunId?: string | null; onSelectVisualizationRun?: (id: string) => void; onDeleteVisualization?: (id: string) => void
}

function JsonNode({ value, depth = 0 }: { value: unknown; depth?: number }) {
  if (value === null || value === undefined) return <span className="code-null italic">null</span>
  if (typeof value === 'boolean') return <span className="code-value">{value.toString()}</span>
  if (typeof value === 'number') return <span className="code-number">{value}</span>
  if (typeof value === 'string') return <span className={value === '' ? 'code-null italic' : 'code-value'}>{`"${value}"`}</span>
  if (Array.isArray(value)) {
    if (!value.length) return <span className="code-muted">[ ]</span>
    return <div className="ml-3 pl-2 space-y-0.5 mt-0.5 code-divider border-l">{value.map((item, i) => <div key={i} className="flex gap-1.5 items-start"><span className="code-muted select-none shrink-0 mt-0.5">•</span><div className="min-w-0"><JsonNode value={item} depth={depth + 1} /></div></div>)}</div>
  }
  const entries = Object.entries(value as Record<string, unknown>)
  if (!entries.length) return <span className="code-muted">{'{ }'}</span>
  return <div className={`space-y-0.5 ${depth > 0 ? 'ml-3 pl-2 mt-0.5 code-divider border-l' : ''}`}>{entries.map(([key, val]) => <div key={key} className="flex flex-wrap gap-x-1.5 items-start"><span className="code-key font-semibold shrink-0">{key}</span><span className="code-muted shrink-0">:</span><div className="min-w-0"><JsonNode value={val} depth={depth + 1} /></div></div>)}</div>
}

export default function ModelPanel({ model, generatedImageUrl, imagePrompt, imageError, isGenerating, onGenerate, floorplanSvg, api, projectId, headers, photos = [], brief = null, briefDraft = null, operationIdentity, photoStore, onPhotosChange, onBriefConfirmed, briefHasUnconfirmedChanges = false, onBriefEditStateChange, onBriefDraftChange, onBriefReverted, onStartVisualization, visualizationRuns = [], selectedVisualizationRunId, onSelectVisualizationRun, onDeleteVisualization }: Props) {
  const [isUploading, setIsUploading] = useState(false)
  const [activeTab, setActiveTab] = useState<'model' | 'floorplan'>('model')
  const busy = isGenerating || isUploading
  const selectedRun = visualizationRuns.find(run => run.id === selectedVisualizationRunId) ?? visualizationRuns[0] ?? null

  const tabs = (tab: 'model' | 'floorplan', label: string) => <button onClick={() => setActiveTab(tab)} className={`flex-1 py-2 text-xs font-medium border-b-2 transition-colors ${activeTab === tab ? 'tab-active' : 'tab-inactive'}`}>{label}</button>
  return <div className="app-shell h-full flex flex-col">
    <div className="px-4 flex items-center gap-2 shrink-0 border-b border-subtle" style={{ height: 44 }}><div className="w-1.5 h-1.5 rounded-full accent-surface" /><h2 className="text-sm font-semibold text-primary">Model záměru</h2></div>
    <div className="flex-1 overflow-y-auto p-4 space-y-3">
      {api && projectId && headers && onPhotosChange && onBriefConfirmed && <>
        <PropertyPhotosPanel api={api} projectId={projectId} headers={headers} photos={photos} operationIdentity={operationIdentity ?? (() => ({ projectId, navigationId: 0 }))} onChange={onPhotosChange} store={photoStore} />
        <VisualizationBriefPanel api={api} projectId={projectId} headers={headers} photos={photos} brief={brief} draft={briefDraft} operationIdentity={operationIdentity} onConfirmed={onBriefConfirmed} onEditStateChange={onBriefEditStateChange} onDraftChange={onBriefDraftChange} onReverted={onBriefReverted} />
      </>}
      <VisualizationComparison sourceUrl={photos.find(photo => photo.id === brief?.source_image_id)?.signed_url ?? null} resultUrl={selectedRun?.result_url ?? null} prompt={selectedRun?.prompt_snapshot ?? null} />
      {generatedImageUrl && <div className="surface rounded-xl overflow-hidden border border-subtle"><img src={generatedImageUrl} alt="Vizualizace" className="w-full" />{imagePrompt && <p className="p-3 leading-relaxed line-clamp-3 text-faint" style={{ fontSize: 11 }}>{imagePrompt}</p>}</div>}
      {visualizationRuns.length > 0 && <section className="surface rounded-xl p-3 border border-subtle" aria-label="Historie vizualizací"><div className="flex items-center justify-between mb-2"><h3 className="text-xs font-semibold text-primary">Historie fotografických návrhů</h3><span className="text-[11px] text-faint">{visualizationRuns.length} variant</span></div>{visualizationRuns.map(run => <div key={run.id} className="flex items-center gap-2 rounded px-2 py-1"><button type="button" className="text-left flex-1 text-xs text-secondary" onClick={() => onSelectVisualizationRun?.(run.id)}>{run.status === 'completed' ? 'Hotovo' : run.status === 'running' ? 'Probíhá…' : run.status === 'unknown' ? 'Neznámý výsledek' : 'Selhalo'} · {run.id.slice(0, 8)}</button>{onDeleteVisualization && run.status !== 'running' && run.status !== 'unknown' && <button type="button" aria-label="Bezpečně odstranit variantu" className="text-faint hover:text-primary" onClick={() => onDeleteVisualization(run.id)}><Trash2 size={14} /></button>}</div>)}</section>}
      {imageError && <div className="error-box rounded-xl p-3 border" role="alert"><p className="text-[13px] leading-relaxed">{imageError}</p><p className="mt-1 text-[11px] opacity-80">Model záměru zůstává zachovaný. Můžete to zkusit znovu.</p></div>}
      <div className="surface rounded-xl p-3 space-y-2 border border-subtle">
        {onStartVisualization ? <><button type="button" onClick={onStartVisualization} disabled={busy || !brief || briefHasUnconfirmedChanges || visualizationRuns.some(run => run.status === 'running' || run.status === 'unknown')} className="accent-button w-full flex items-center justify-center gap-2 py-[10px] rounded-lg text-[13px] font-medium disabled:opacity-50">{isGenerating ? <><RefreshCw size={14} className="animate-spin" />Spouštím fotografický běh…</> : <><Image size={14} />Spustit potvrzenou vizualizaci</>}</button><p className="text-xs text-center text-faint">{briefHasUnconfirmedChanges ? 'Nejprve potvrďte nebo zrušte změny zadání.' : 'Pouze po potvrzení briefu; výsledek se uloží do historie.'}</p></> : <><button onClick={() => onGenerate()} disabled={busy} className="accent-button w-full flex items-center justify-center gap-2 py-[10px] rounded-lg text-[13px] font-medium disabled:opacity-50">{busy ? <><RefreshCw size={14} className="animate-spin" />Generuji… (10–20 s)</> : <><Image size={14} />{generatedImageUrl ? 'Regenerovat' : 'Vygenerovat vizualizaci'}</>}</button><p className="text-xs text-center text-faint">Textové generování modelu záměru</p></>}
      </div>
      <div className="flex shrink-0 border-b border-subtle">{tabs('model', 'Model záměru')}{tabs('floorplan', 'Půdorys')}</div>
      {activeTab === 'model' ? (Object.keys(model).length === 0 ? <p className="text-xs text-center mt-4 text-faint">Zahajte rozhovor…</p> : <div className="surface rounded-xl p-4 text-xs font-mono border border-subtle" style={{ lineHeight: 1.75 }}><JsonNode value={model} /></div>) : <div className="surface rounded-xl overflow-hidden border border-subtle"><FloorplanPanel svg={floorplanSvg} /></div>}
    </div>
  </div>
}
