import { useEffect, useRef, useState } from 'react'
import type { User } from '@supabase/supabase-js'
import { supabase } from './supabase'
import AuthForm from './components/AuthForm'
import ProjectList from './components/ProjectList'
import ChatPanel from './components/ChatPanel'
import ModelPanel from './components/ModelPanel'
import ExportPage from './components/ExportPage'
import { LogOut, ChevronLeft, Download } from 'lucide-react'
import { ThemeProvider, ThemeToggle } from './theme'
import { createPhotoStore, type OperationIdentity, type PropertyPhoto } from './components/PropertyPhotosPanel'

const API = import.meta.env.VITE_API_URL || 'http://localhost:5000'
const LS_SESSION = 'archbrief_session_id'
const LS_PROJECT_NAME = 'archbrief_project_name'
const LS_AB001_KEY = 'archbrief_ab001_idempotency'
const AB001_UI_ENABLED = import.meta.env.VITE_AB001_ENABLED === 'true'

function safeGet(key: string): string | null {
  try { return window.localStorage.getItem(key) } catch { return null }
}

function safeSet(key: string, value: string) {
  try { window.localStorage.setItem(key, value) } catch { /* storage is optional */ }
}

function safeRemove(key: string) {
  try { window.localStorage.removeItem(key) } catch { /* storage is optional */ }
}

function briefKey(projectId: string, briefId: string) {
  return `${LS_AB001_KEY}:${projectId}:${briefId}`
}

export interface Message {
  role: 'user' | 'assistant'
  content: string
}

export type IntentModel = Record<string, unknown>

type View = 'auth' | 'projects' | 'chat' | 'export'

export default function App() {
  return <ThemeProvider><AppContent /></ThemeProvider>
}

function AppContent() {
  const [user, setUser] = useState<User | null>(null)
  const [authToken, setAuthToken] = useState<string>('')
  const [view, setView] = useState<View>('auth')

  // Chat state
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [intentModel, setIntentModel] = useState<IntentModel>({})
  const [isLoading, setIsLoading] = useState(false)
  const [projectName, setProjectName] = useState<string>('Nový projekt')

  // Image state
  const [generatedImageUrl, setGeneratedImageUrl] = useState<string | null>(null)
  const [imagePrompt, setImagePrompt] = useState<string | null>(null)
  const [imageError, setImageError] = useState<string | null>(null)
  const [isGenerating, setIsGenerating] = useState(false)

  // Floorplan state
  const [floorplanSvg, setFloorplanSvg] = useState<string | null>(null)

  // Export state
  const [projectId, setProjectId] = useState<string | null>(null)
  const [photos, setPhotos] = useState<PropertyPhoto[]>([])
  const [brief, setBrief] = useState<{ id: string; revision: number; source_image_id: string; view_type: 'interior' | 'exterior'; change_requests: string; preserve_requirements: string[] } | null>(null)
  type VisualizationBriefDraft = { source_image_id: string; view_type: 'interior' | 'exterior'; change_requests: string; preserve_requirements: string[] }
  const [briefDraft, setBriefDraft] = useState<VisualizationBriefDraft | null>(null)
  const [briefHasUnconfirmedChanges, setBriefHasUnconfirmedChanges] = useState(false)
  type VisualizationRun = { id: string; status: string; output_storage_key?: string; result_url?: string | null; prompt_snapshot?: string | null; error_code?: string | null }
  const [visualizationRuns, setVisualizationRuns] = useState<VisualizationRun[]>([])
  const [selectedVisualizationRunId, setSelectedVisualizationRunId] = useState<string | null>(null)
  const [photoStore] = useState(createPhotoStore)
  const photoVersionRef = useRef(0)
  const visualizationLoadRef = useRef(0)
  const projectLoadRef = useRef(0)
  const idempotencyKeyRef = useRef<string | null>(null)
  const visualizationContextRef = useRef<{ projectId: string | null; briefId: string | null; revision: number | null }>({ projectId: null, briefId: null, revision: null })
  const briefChangeVersionRef = useRef(0)
  const generationRequestRef = useRef(0)
  const generationLockRef = useRef(false)
  const briefStateRef = useRef({ brief, briefDraft, briefHasUnconfirmedChanges })
  visualizationContextRef.current = { projectId, briefId: brief?.id ?? null, revision: brief?.revision ?? null }
  briefStateRef.current = { brief, briefDraft, briefHasUnconfirmedChanges }

  // Auth listener
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session) {
        setUser(session.user)
        setAuthToken(session.access_token)
        const savedSid = safeGet(LS_SESSION)
        const savedName = safeGet(LS_PROJECT_NAME) ?? 'Nový projekt'
        if (savedSid) {
          void handleOpenProject(savedSid, savedName)
        } else {
          setView('projects')
        }
      }
    })

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session) {
        setUser(session.user)
        setAuthToken(session.access_token)
        setView('projects')
      } else {
        setUser(null)
        setAuthToken('')
        setView('auth')
        resetChat()
      }
    })

    return () => subscription.unsubscribe()
  }, [])

  function resetChat() {
    setSessionId(null)
    setMessages([])
    setIntentModel({})
    setProjectName('Nový projekt')
    setGeneratedImageUrl(null)
    setImagePrompt(null)
    setImageError(null)
    setFloorplanSvg(null)
    setProjectId(null)
    setPhotos([])
    setBrief(null)
    setBriefDraft(null)
    setBriefHasUnconfirmedChanges(false)
    setVisualizationRuns([])
    setSelectedVisualizationRunId(null)
    setIsGenerating(false)
    generationLockRef.current = false
    generationRequestRef.current += 1
    visualizationLoadRef.current += 1
    projectLoadRef.current += 1
    idempotencyKeyRef.current = null
    safeRemove(LS_SESSION)
    safeRemove(LS_PROJECT_NAME)
  }

  async function authHeaders() {
    // Refresh token pokud vyprší
    const { data: { session } } = await supabase.auth.getSession()
    const token = session?.access_token ?? authToken
    return {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    }
  }

  // Nový projekt — zavolá backend, dostane první zprávu agenta
  async function handleNewProject(name = 'Nový projekt') {
    setIsLoading(true)
    resetChat()
    const navigationId = projectLoadRef.current
    try {
      const headers = await authHeaders()
      const res = await fetch(`${API}/api/session/new`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ project_name: name }),
      })
      const data = await res.json() as {
        session_id: string
        assistant_message: string
        intent_model: IntentModel
        error?: string
      }
      if (!res.ok || data.error) throw new Error(data.error ?? `HTTP ${res.status}`)
      if (navigationId !== projectLoadRef.current) return
      setSessionId(data.session_id)
      setProjectId((data as Record<string, unknown>).project_id as string ?? null)
      setIntentModel(data.intent_model)
      setMessages([{ role: 'assistant', content: data.assistant_message }])
      setProjectName(name)
      safeSet(LS_SESSION, data.session_id)
      safeSet(LS_PROJECT_NAME, name)
      setView('chat')
      if ((data as Record<string, unknown>).project_id) void loadVisualizationData((data as Record<string, unknown>).project_id as string)
    } catch (err) {
      if (projectLoadRef.current === navigationId) alert(err instanceof Error ? err.message : 'Chyba při vytváření projektu')
    } finally {
      if (projectLoadRef.current === navigationId) setIsLoading(false)
    }
  }

  // Otevření existujícího projektu — obnoví konverzaci ze Supabase
  async function handleOpenProject(sid: string, name?: string) {
    setIsLoading(true)
    resetChat()
    const navigationId = projectLoadRef.current
    try {
      const headers = await authHeaders()
      const res = await fetch(`${API}/api/session/${sid}`, { headers })
      const data = await res.json() as {
        intent_model: IntentModel
        messages: Message[]
        error?: string
      }
      if (!res.ok || data.error) throw new Error(data.error ?? `HTTP ${res.status}`)
      if (navigationId !== projectLoadRef.current) return
      const resolvedName = name ?? 'Nový projekt'
      setSessionId(sid)
      setIntentModel(data.intent_model)
      setMessages(data.messages ?? [])
      setProjectId((data as Record<string, unknown>).project_id as string ?? null)
      setGeneratedImageUrl((data as Record<string, unknown>).generated_image_url as string ?? null)
      setImagePrompt((data as Record<string, unknown>).image_prompt as string ?? null)
      setFloorplanSvg((data as Record<string, unknown>).floorplan_svg as string ?? null)
      setProjectName(resolvedName)
      safeSet(LS_SESSION, sid)
      safeSet(LS_PROJECT_NAME, resolvedName)
      setView('chat')
      if ((data as Record<string, unknown>).project_id) void loadVisualizationData((data as Record<string, unknown>).project_id as string)
    } catch (err) {
      if (projectLoadRef.current === navigationId) alert(err instanceof Error ? err.message : 'Chyba při načítání projektu')
    } finally {
      if (projectLoadRef.current === navigationId) setIsLoading(false)
    }
  }

  async function generateImage(referenceUrl?: string) {
    if (!sessionId || isGenerating) return
    const navigationId = projectLoadRef.current
    const generatingProjectId = projectId
    setIsGenerating(true)
    setImageError(null)
    try {
      const headers = await authHeaders()
      const res = await fetch(`${API}/api/generate-image`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ session_id: sessionId, reference_image_url: referenceUrl ?? null }),
      })
      const data = await res.json() as { image_url?: string; prompt_used?: string; error?: string }
      if (!res.ok || data.error) throw new Error(data.error ?? `HTTP ${res.status}`)
      if (projectLoadRef.current !== navigationId || projectId !== generatingProjectId) return
      setGeneratedImageUrl(data.image_url ?? null)
      setImagePrompt(data.prompt_used ?? null)
    } catch (err) {
      if (projectLoadRef.current !== navigationId || projectId !== generatingProjectId) return
      setImageError(err instanceof Error
        ? err.message
        : 'Vizualizaci se nepodařilo vygenerovat. Zkuste to prosím za chvíli znovu.')
    } finally {
      if (projectLoadRef.current === navigationId && projectId === generatingProjectId) setIsGenerating(false)
    }
  }

  async function fetchFloorplan(sid: string) {
    try {
      const headers = await authHeaders()
      const res = await fetch(`${API}/api/floorplan-svg`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ session_id: sid }),
      })
      const data = await res.json() as { svg?: string; error?: string }
      if (res.ok && !data.error && data.svg) setFloorplanSvg(data.svg)
    } catch { /* non-fatal */ }
  }

  function isCurrentVisualizationContext(pid: string, navigationId: number, expected?: { briefId: string; revision: number }) {
    const context = visualizationContextRef.current
    return projectLoadRef.current === navigationId && (expected ? context.projectId === pid && projectId === pid : (context.projectId === pid || context.projectId === null)) &&
      (!expected || (context.briefId === expected.briefId && context.revision === expected.revision))
  }

  async function loadVisualizationData(pid: string, expected?: { briefId: string; revision: number }) {
    const requestId = ++visualizationLoadRef.current
    const projectRequestId = projectLoadRef.current
    const photoVersion = photoVersionRef.current
    try {
      const headers = await authHeaders()
      const [images, briefs, runs] = await Promise.all([
        fetch(`${API}/api/projects/${pid}/images`, { headers }).then(r => r.json()),
        fetch(`${API}/api/projects/${pid}/visualization-briefs`, { headers }).then(r => r.json()),
        fetch(`${API}/api/projects/${pid}/visualizations`, { headers }).then(r => r.json()),
      ])
      if (requestId !== visualizationLoadRef.current || !isCurrentVisualizationContext(pid, projectRequestId, expected)) return
      // Seznam vyžádaný před nahráním nebo smazáním je zastaralý: nezapisovat, načíst znovu.
      if (photoVersion !== photoVersionRef.current) void loadVisualizationData(pid, expected)
      else if (Array.isArray(images)) setPhotos(images as PropertyPhoto[])
      const loadedBrief = Array.isArray(briefs) ? (briefs[0] ?? null) as { id?: string } | null : null
      if (Array.isArray(briefs)) setBrief(loadedBrief as typeof brief)
      if (Array.isArray(runs)) {
        const nextRuns = runs as VisualizationRun[]
        setVisualizationRuns(nextRuns)
        setSelectedVisualizationRunId(current => current && nextRuns.some(run => run.id === current) ? current : (nextRuns[0]?.id ?? null))
        const active = nextRuns.find(run => (run.status === 'running' || run.status === 'unknown') && (run as VisualizationRun & { brief_id?: string }).brief_id === loadedBrief?.id) as (VisualizationRun & { idempotency_key?: string }) | undefined
        if (active?.idempotency_key) {
          idempotencyKeyRef.current = active.idempotency_key
          safeSet(briefKey(pid, loadedBrief?.id ?? ''), active.idempotency_key)
        } else if (loadedBrief?.id) {
          // A completed/failed run is an explicit new-variant boundary. Do
          // not accidentally replay its old key after a browser reload.
          idempotencyKeyRef.current = null
          safeRemove(briefKey(pid, loadedBrief.id))
        }
      }
    } catch { /* AB-001 data is optional until migration is applied */ }
  }

  function markBriefChangeStarted() {
    briefChangeVersionRef.current += 1
    setBriefHasUnconfirmedChanges(true)
  }

  function revertBriefChanges() {
    briefChangeVersionRef.current += 1
    setBriefDraft(null)
    setBriefHasUnconfirmedChanges(false)
  }

  async function startVisualization() {
    const currentBrief = briefStateRef.current.brief
    const changeVersion = briefChangeVersionRef.current
    if (!projectId || !currentBrief || isGenerating || generationLockRef.current || briefStateRef.current.briefHasUnconfirmedChanges) return
    const navigationId = projectLoadRef.current
    const context = { projectId, briefId: currentBrief.id, revision: currentBrief.revision }
    const generationRequestId = ++generationRequestRef.current
    generationLockRef.current = true
    setIsGenerating(true); setImageError(null)
    try {
      const savedKey = safeGet(briefKey(context.projectId, context.briefId))
      const idempotencyKey = idempotencyKeyRef.current ?? savedKey ?? crypto.randomUUID()
      idempotencyKeyRef.current = idempotencyKey
      if (briefChangeVersionRef.current !== changeVersion || briefStateRef.current.briefHasUnconfirmedChanges || briefStateRef.current.brief?.id !== context.briefId || briefStateRef.current.brief?.revision !== context.revision) return
      const headers = await authHeaders()
      if (!isCurrentVisualizationContext(context.projectId, navigationId, context) || briefChangeVersionRef.current !== changeVersion || briefStateRef.current.briefHasUnconfirmedChanges || generationRequestRef.current !== generationRequestId) return
      const res = await fetch(`${API}/api/projects/${context.projectId}/visualizations`, { method: 'POST', headers, body: JSON.stringify({ brief_id: context.briefId, idempotency_key: idempotencyKey }) })
      const data = await res.json() as { error?: string; status?: string; output_storage_key?: string }
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`)
      if (!isCurrentVisualizationContext(context.projectId, navigationId, context) || briefChangeVersionRef.current !== changeVersion) return
      const next = data as VisualizationRun
      setVisualizationRuns(prev => [next, ...prev.filter(run => run.id !== next.id)])
      setSelectedVisualizationRunId(next.id ?? null)
      if (next.status === 'completed' || next.status === 'failed') {
        idempotencyKeyRef.current = null
        safeRemove(briefKey(context.projectId, context.briefId))
      } else {
        safeSet(briefKey(context.projectId, context.briefId), idempotencyKey)
      }
      // The POST row is not the authority for result_url. Reload through the
      // owner-checked list endpoint so the newly completed result is visible
      // without a manual page refresh.
      void loadVisualizationData(context.projectId, context)
    } catch (e) {
      if (isCurrentVisualizationContext(context.projectId, navigationId, context) && briefChangeVersionRef.current === changeVersion) setImageError(e instanceof Error ? e.message : 'Návrh se nepodařilo spustit.')
    } finally {
      if (generationRequestRef.current === generationRequestId) { generationLockRef.current = false; setIsGenerating(false) }
    }
  }

  useEffect(() => {
    idempotencyKeyRef.current = null
  }, [brief?.id, brief?.revision, projectId])

  useEffect(() => {
    if (!projectId || !AB001_UI_ENABLED) return
    const timer = window.setInterval(() => { void loadVisualizationData(projectId) }, 60_000)
    return () => window.clearInterval(timer)
  }, [projectId, brief?.id])

  function operationIdentity(): OperationIdentity {
    const currentBrief = briefStateRef.current.brief
    return { projectId: projectId!, navigationId: projectLoadRef.current, briefId: currentBrief?.id ?? null, revision: currentBrief?.revision ?? null, draftVersion: briefChangeVersionRef.current }
  }

  function isCurrentChildOperation(operation: OperationIdentity, expectedProjectId = projectId) {
    const currentBrief = briefStateRef.current.brief
    const photoOperation = operation.photoOperationId !== undefined
    return Boolean(expectedProjectId && operation.projectId === expectedProjectId && projectId === expectedProjectId &&
      operation.navigationId === projectLoadRef.current &&
      (photoOperation || (operation.briefId == null || (currentBrief?.id === operation.briefId && currentBrief.revision === operation.revision))) &&
      (photoOperation || (operation.draftVersion == null || operation.draftVersion === briefChangeVersionRef.current)))
  }

  // Odeslání zprávy v chatu
  async function sendMessage(text: string) {
    if (!sessionId || !text.trim() || isLoading) return
    const navigationId = projectLoadRef.current
    const messageSessionId = sessionId
    const messageProjectId = projectId
    const messageBrief = briefStateRef.current.brief
    const messageBriefDraft = briefStateRef.current.briefDraft
    const hadUnconfirmedChanges = briefStateRef.current.briefHasUnconfirmedChanges
    const messageBriefChangeVersion = ++briefChangeVersionRef.current
    setBriefHasUnconfirmedChanges(true)

    setMessages(prev => [...prev, { role: 'user', content: text }])
    setIsLoading(true)

    try {
      const headers = await authHeaders()
      const res = await fetch(`${API}/api/chat`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ session_id: messageSessionId, message: text, visualization_brief: messageBrief ? {
          id: messageBrief.id, revision: messageBrief.revision, source_image_id: messageBrief.source_image_id,
          view_type: messageBrief.view_type, change_requests: messageBrief.change_requests,
          preserve_requirements: messageBrief.preserve_requirements,
        } : null }),
      })
      const data = await res.json() as {
        assistant_message?: string
        intent_model?: IntentModel
        visualization_brief_draft?: VisualizationBriefDraft
        error?: string
      }
      if (!res.ok || data.error) throw new Error(data.error ?? `HTTP ${res.status}`)
      if (projectLoadRef.current !== navigationId || sessionId !== messageSessionId || projectId !== messageProjectId || briefChangeVersionRef.current !== messageBriefChangeVersion || briefStateRef.current.briefDraft !== messageBriefDraft) return
      setMessages(prev => [...prev, { role: 'assistant', content: data.assistant_message ?? '' }])
      setIntentModel(data.intent_model ?? {})
      if (data.visualization_brief_draft) {
        setBriefDraft(data.visualization_brief_draft)
      } else if (!hadUnconfirmedChanges) {
        setBriefHasUnconfirmedChanges(false)
      }
      if (messageSessionId) void fetchFloorplan(messageSessionId)
    } catch (err) {
      if (projectLoadRef.current !== navigationId || sessionId !== messageSessionId || projectId !== messageProjectId || briefChangeVersionRef.current !== messageBriefChangeVersion) return
      const msg = err instanceof Error ? err.message : 'Neznámá chyba'
      setMessages(prev => [...prev, { role: 'assistant', content: `⚠️ Chyba: ${msg}` }])
      if (!hadUnconfirmedChanges) setBriefHasUnconfirmedChanges(false)
    } finally {
      if (projectLoadRef.current === navigationId && sessionId === messageSessionId && projectId === messageProjectId) setIsLoading(false)
    }
  }

  async function deleteVisualization(runId: string) {
    if (!projectId) return
    const navigationId = projectLoadRef.current
    const deletingProjectId = projectId
    try {
      const res = await fetch(`${API}/api/projects/${projectId}/visualizations/${runId}`, { method: 'DELETE', headers: await authHeaders() })
      const data = await res.json() as { error?: string }
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`)
      if (projectLoadRef.current !== navigationId || projectId !== deletingProjectId) return
      setVisualizationRuns(prev => {
        const next = prev.filter(run => run.id !== runId)
        setSelectedVisualizationRunId(current => current === runId ? (next[0]?.id ?? null) : current)
        return next
      })
    } catch (e) {
      if (projectLoadRef.current === navigationId && projectId === deletingProjectId) setImageError(e instanceof Error ? e.message : 'Variantu se nepodařilo bezpečně odstranit.')
    }
  }

  // ── Views ─────────────────────────────────────────────────────────────────

  if (view === 'auth') {
    return <AuthForm />
  }

  if (view === 'projects') {
    return (
      <ProjectList
        user={user!}
        authToken={authToken}
        onOpenProject={(sid, name) => void handleOpenProject(sid, name)}
        onNewProject={(name) => void handleNewProject(name)}
      />
    )
  }

  if (view === 'export') {
    return (
      <ExportPage
        sessionId={sessionId!}
        projectName={projectName}
        intentModel={intentModel}
        generatedImageUrl={generatedImageUrl}
        floorplanSvg={floorplanSvg}
        authToken={authToken}
        onBack={() => setView('chat')}
      />
    )
  }

  // view === 'chat'
  return (
    <div className="app-shell h-screen flex flex-col">
      {/* Header */}
      <header
        className="app-shell px-5 flex items-center gap-3 shrink-0 border-b border-subtle flex-wrap"
        style={{ minHeight: 52, paddingBlock: 8 }}
      >
        <button
          onClick={() => setView('projects')}
          className="subtle-action flex items-center gap-1 text-xs transition-colors duration-150 shrink-0"
        >
          <ChevronLeft size={15} />
          Projekty
        </button>
        <ThemeToggle />
        <div className="hidden sm:block w-px h-4 divider" />
        <div className="flex items-center gap-2 min-w-0 max-w-[min(34vw,20rem)]">
          <div className="w-2 h-2 rounded-full accent-surface shrink-0" />
          <span className="font-medium text-primary truncate" style={{ fontSize: 13 }}>{projectName}</span>
        </div>
        <button
          onClick={() => setView('export')}
          className="header-action flex items-center gap-1.5 transition-colors duration-150 rounded-md px-2.5 py-1.5 border"
          style={{ fontSize: 12 }}
        >
          <Download size={12} />
          Exportovat
        </button>
        <button
          onClick={() => supabase.auth.signOut()}
          className="ml-auto subtle-action flex items-center gap-1.5 text-xs transition-colors duration-150 shrink-0"
        >
          <LogOut size={13} />
          Odhlásit
        </button>
      </header>

      {/* Panels */}
      <div className="flex flex-1 overflow-hidden">
        <div className="w-[60%] border-r border-subtle">
          <ChatPanel messages={messages} onSend={sendMessage} isLoading={isLoading} />
        </div>
        <div className="w-[40%]">
          <ModelPanel
            model={intentModel}
            generatedImageUrl={generatedImageUrl}
            imagePrompt={imagePrompt}
            imageError={imageError}
            isGenerating={isGenerating}
            onGenerate={generateImage}
            floorplanSvg={floorplanSvg}
            visualizationRuns={visualizationRuns}
            selectedVisualizationRunId={selectedVisualizationRunId}
            onSelectVisualizationRun={setSelectedVisualizationRunId}
            onDeleteVisualization={deleteVisualization}
            {...(AB001_UI_ENABLED ? {
              api: API, projectId, headers: authHeaders, photos, brief, briefDraft,
              briefHasUnconfirmedChanges,
              operationIdentity,
              photoStore,
              onPhotosChange: (next: PropertyPhoto[], operation) => {
                if (!isCurrentChildOperation(operation)) return
                photoVersionRef.current += 1
                const uploaded = next[next.length - 1]
                setPhotos(previous => operation.photoAction === 'upload' && uploaded
                  ? previous.some(photo => photo.id === uploaded.id) ? previous : [...previous, uploaded]
                  : operation.photoAction === 'remove' && operation.photoId
                    ? previous.filter(photo => photo.id !== operation.photoId)
                    : next)
              },
              onBriefConfirmed: (next: typeof brief, operation) => {
                if (operation && isCurrentChildOperation(operation) && next) {
                  briefChangeVersionRef.current += 1
                  setBrief(next); setBriefDraft(null); setBriefHasUnconfirmedChanges(false)
                }
              },
              onBriefEditStateChange: editing => {
                if (editing) markBriefChangeStarted()
              },
              onBriefDraftChange: next => {
                setBriefDraft(next)
                markBriefChangeStarted()
              },
              onBriefReverted: revertBriefChanges,
              onStartVisualization: () => void startVisualization()
            } : {})}
          />
        </div>
      </div>
    </div>
  )
}
