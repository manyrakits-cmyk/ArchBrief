import { useRef, useState } from 'react'
import { Image, Upload, RefreshCw } from 'lucide-react'
import { supabase } from '../supabase'
import type { IntentModel } from '../App'
import FloorplanPanel from './FloorplanPanel'
import PropertyPhotosPanel, { type PropertyPhoto } from './PropertyPhotosPanel'
import VisualizationBriefPanel from './VisualizationBriefPanel'
import VisualizationComparison from './VisualizationComparison'

interface Props {
  model: IntentModel; generatedImageUrl: string | null; imagePrompt: string | null
  imageError: string | null; isGenerating: boolean; onGenerate: (referenceUrl?: string) => void
  floorplanSvg: string | null
  api?: string; projectId?: string | null; headers?: () => Promise<Record<string, string>>
  photos?: PropertyPhoto[]; brief?: { id: string; revision: number; source_image_id: string; view_type: 'interior' | 'exterior'; change_requests: string; preserve_requirements: string[] } | null
  onPhotosChange?: (photos: PropertyPhoto[]) => void; onBriefConfirmed?: (brief: { id: string; revision: number; source_image_id: string; view_type: 'interior' | 'exterior'; change_requests: string; preserve_requirements: string[] }) => void
  onStartVisualization?: () => void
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

export default function ModelPanel({ model, generatedImageUrl, imagePrompt, imageError, isGenerating, onGenerate, floorplanSvg, api, projectId, headers, photos = [], brief = null, onPhotosChange, onBriefConfirmed, onStartVisualization }: Props) {
  const [referenceFile, setReferenceFile] = useState<File | null>(null)
  const [referencePreview, setReferencePreview] = useState<string | null>(null)
  const [isUploading, setIsUploading] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [activeTab, setActiveTab] = useState<'model' | 'floorplan'>('model')
  const busy = isGenerating || isUploading

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setReferenceFile(file); setReferencePreview(URL.createObjectURL(file)); e.target.value = ''
  }

  async function handleGenerate() {
    let referenceUrl: string | undefined
    if (referenceFile) {
      setIsUploading(true)
      try {
        const { data, error } = await supabase.storage.from('reference-images').upload(`${Date.now()}-${referenceFile.name}`, referenceFile)
        if (data && !error) referenceUrl = supabase.storage.from('reference-images').getPublicUrl(data.path).data.publicUrl
      } finally { setIsUploading(false) }
    }
    onGenerate(referenceUrl)
  }

  const tabs = (tab: 'model' | 'floorplan', label: string) => <button onClick={() => setActiveTab(tab)} className={`flex-1 py-2 text-xs font-medium border-b-2 transition-colors ${activeTab === tab ? 'tab-active' : 'tab-inactive'}`}>{label}</button>
  return <div className="app-shell h-full flex flex-col">
    <div className="px-4 flex items-center gap-2 shrink-0 border-b border-subtle" style={{ height: 44 }}><div className="w-1.5 h-1.5 rounded-full accent-surface" /><h2 className="text-sm font-semibold text-primary">Model záměru</h2></div>
    <div className="flex-1 overflow-y-auto p-4 space-y-3">
      {api && projectId && headers && onPhotosChange && onBriefConfirmed && <>
        <PropertyPhotosPanel api={api} projectId={projectId} headers={headers} photos={photos} onChange={onPhotosChange} />
        <VisualizationBriefPanel api={api} projectId={projectId} headers={headers} photos={photos} brief={brief} onConfirmed={onBriefConfirmed} />
      </>}
      <VisualizationComparison sourceUrl={null} resultUrl={generatedImageUrl} prompt={imagePrompt} />
      {generatedImageUrl && <div className="surface rounded-xl overflow-hidden border border-subtle"><img src={generatedImageUrl} alt="Vizualizace" className="w-full" />{imagePrompt && <p className="p-3 leading-relaxed line-clamp-3 text-faint" style={{ fontSize: 11 }}>{imagePrompt}</p>}</div>}
      {imageError && <div className="error-box rounded-xl p-3 border" role="alert"><p className="text-[13px] leading-relaxed">{imageError}</p><p className="mt-1 text-[11px] opacity-80">Model záměru zůstává zachovaný. Můžete to zkusit znovu.</p></div>}
      <div className="surface rounded-xl p-3 space-y-2 border border-subtle">
        {referencePreview && <div className="relative"><img src={referencePreview} alt="Inspirace" className="w-full h-28 object-cover rounded-lg" /><button onClick={() => { setReferenceFile(null); setReferencePreview(null) }} className="absolute top-1.5 right-1.5 rounded-full w-5 h-5 flex items-center justify-center text-xs surface-raised text-primary">×</button><span className="absolute bottom-1.5 left-2 text-xs text-primary surface-raised px-1.5 py-0.5 rounded">Inspirace</span></div>}
        {onStartVisualization ? <><button onClick={onStartVisualization} disabled={busy || !brief} className="accent-button w-full flex items-center justify-center gap-2 py-[10px] rounded-lg text-[13px] font-medium disabled:opacity-50">{busy ? <><RefreshCw size={14} className="animate-spin" />Zpracovávám…</> : <><Image size={14} />Vytvořit variantu</>}</button><p className="text-xs text-center text-faint">Nejdříve nahrajte fotografii a potvrďte zadání. Cena ani retence poskytovatele nejsou v tomto prostředí aktivované.</p></> : <><div className="flex gap-2"><button onClick={() => void handleGenerate()} disabled={busy} className="accent-button flex-1 flex items-center justify-center gap-2 py-[10px] rounded-lg text-[13px] font-medium disabled:opacity-50">{busy ? <><RefreshCw size={14} className="animate-spin" />{isUploading ? 'Nahrávám…' : 'Generuji… (10–20 s)'}</> : <><Image size={14} />{generatedImageUrl ? 'Regenerovat' : 'Vygenerovat vizualizaci'}</>}</button><button onClick={() => fileInputRef.current?.click()} disabled={busy} className="header-action px-3 py-[10px] rounded-lg disabled:opacity-50" title="Nahrát referenční fotku"><Upload size={14} /></button></div><p className="text-xs text-center text-faint">Pro image-to-image nahrajte inspiraci → <button onClick={() => fileInputRef.current?.click()} className="accent-text hover:underline">vybrat fotku</button></p></>}
        <input ref={fileInputRef} type="file" accept="image/*" onChange={handleFileChange} className="hidden" />
      </div>
      <div className="flex shrink-0 border-b border-subtle">{tabs('model', 'Model záměru')}{tabs('floorplan', 'Půdorys')}</div>
      {activeTab === 'model' ? (Object.keys(model).length === 0 ? <p className="text-xs text-center mt-4 text-faint">Zahajte rozhovor…</p> : <div className="surface rounded-xl p-4 text-xs font-mono border border-subtle" style={{ lineHeight: 1.75 }}><JsonNode value={model} /></div>) : <div className="surface rounded-xl overflow-hidden border border-subtle"><FloorplanPanel svg={floorplanSvg} /></div>}
    </div>
  </div>
}
