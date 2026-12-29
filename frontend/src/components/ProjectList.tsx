import { useEffect, useState } from 'react'
import { Plus, LogOut, FolderOpen, Pencil } from 'lucide-react'
import type { User } from '@supabase/supabase-js'
import { supabase } from '../supabase'
import { ThemeToggle } from '../theme'

interface Project {
  id: string
  name: string
  type: string | null
  updated_at: string
  session_id: string | null
}

interface Props {
  user: User
  authToken: string
  onOpenProject: (sessionId: string, name: string) => void
  onNewProject: (name: string) => void
}

const API = import.meta.env.VITE_API_URL || 'http://localhost:5000'

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('cs-CZ', {
    day: 'numeric', month: 'long', year: 'numeric',
  })
}

export default function ProjectList({ user, authToken, onOpenProject, onNewProject }: Props) {
  const [projects, setProjects] = useState<Project[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [isNaming, setIsNaming] = useState(false)
  const [newName, setNewName] = useState('Nový projekt')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingName, setEditingName] = useState('')

  useEffect(() => {
    void loadProjects()
  }, [])

  async function loadProjects() {
    setIsLoading(true)
    setError(null)
    try {
      const res = await fetch(`${API}/api/projects`, {
        headers: { Authorization: `Bearer ${authToken}` },
      })
      if (!res.ok) throw new Error('Nepodařilo se načíst projekty')
      const data = await res.json() as Project[]
      setProjects(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chyba')
    } finally {
      setIsLoading(false)
    }
  }

  async function handleLogout() {
    await supabase.auth.signOut()
  }

  function startNaming() {
    setNewName('Nový projekt')
    setIsNaming(true)
  }

  function confirmName() {
    const name = newName.trim() || 'Nový projekt'
    setIsNaming(false)
    onNewProject(name)
  }

  function handleNameKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') confirmName()
    if (e.key === 'Escape') setIsNaming(false)
  }

  function startEditing(project: Project, e: React.MouseEvent) {
    e.stopPropagation()
    setEditingId(project.id)
    setEditingName(project.name)
  }

  async function saveEditing(projectId: string) {
    const name = editingName.trim() || 'Nový projekt'
    setEditingId(null)
    setProjects(prev => prev.map(p => p.id === projectId ? { ...p, name } : p))
    try {
      await fetch(`${API}/api/projects/${projectId}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${authToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      })
    } catch {
      void loadProjects()
    }
  }

  function handleEditKeyDown(e: React.KeyboardEvent<HTMLInputElement>, projectId: string) {
    if (e.key === 'Enter') void saveEditing(projectId)
    if (e.key === 'Escape') setEditingId(null)
  }

  return (
    <div className="app-shell min-h-screen">
      {/* Navbar */}
      <header className="app-shell border-b border-subtle px-4 sm:px-6 flex items-center gap-2.5 min-h-[52px] flex-wrap py-2">
        <div className="w-2 h-2 rounded-full accent-surface" />
          <span className="font-semibold text-primary text-sm">ArchBrief</span>
        <div className="ml-auto min-w-0 flex items-center gap-3 sm:gap-4 flex-wrap justify-end">
          <ThemeToggle />
          <span className="text-xs text-muted truncate min-w-0 max-w-[35vw] sm:max-w-[30vw]">{user.email}</span>
          <button
            onClick={handleLogout}
            className="subtle-action flex items-center gap-1.5 text-xs transition-colors duration-150"
          >
            <LogOut size={13} />
            Odhlásit
          </button>
        </div>
      </header>

      {/* Content */}
      <main className="max-w-[760px] mx-auto px-6 py-10">
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-[22px] font-semibold text-primary">Moje projekty</h1>
            <p className="text-[13px] font-medium text-secondary mt-1">Vaše architektonické záměry</p>
          </div>
          {isNaming ? (
            <div className="flex items-center gap-2">
              <input
                autoFocus
                type="text"
                value={newName}
                onChange={e => setNewName(e.target.value)}
                onKeyDown={handleNameKeyDown}
                className="input-token px-3 py-2 rounded-lg border text-sm outline-none w-48"
              />
              <button
                onClick={confirmName}
                className="accent-button px-3 py-2 rounded-lg text-sm font-medium transition-colors duration-150"
              >
                Vytvořit
              </button>
              <button
                onClick={() => setIsNaming(false)}
                className="subtle-action px-3 py-2 text-sm transition-colors duration-150"
              >
                Zrušit
              </button>
            </div>
          ) : (
            <button
              onClick={startNaming}
              className="accent-button flex items-center gap-2 px-4 py-[9px] rounded-lg text-[13px] font-medium transition-colors duration-150"
            >
              <Plus size={15} />
              Nový projekt
            </button>
          )}
        </div>

        {isLoading && (
          <div className="text-center py-16 text-secondary text-sm">Načítám projekty…</div>
        )}

        {error && (
          <div className="text-center py-16">
            <p className="error-box inline-block rounded-lg border px-3 py-2 text-sm mb-2">{error}</p>
            <button onClick={loadProjects} className="block mx-auto text-sm accent-text hover:underline">
              Zkusit znovu
            </button>
          </div>
        )}

        {!isLoading && !error && projects.length === 0 && (
          <div className="text-center py-16">
            <FolderOpen size={40} className="mx-auto text-faint mb-4" />
            <p className="text-secondary text-sm mb-4">Zatím žádné projekty</p>
            <button
              onClick={startNaming}
              className="accent-button px-4 py-2 rounded-lg text-sm transition-colors duration-150"
            >
              Začít první projekt
            </button>
          </div>
        )}

        {!isLoading && !error && projects.length > 0 && (
          <div className="grid gap-3">
            {projects.map(project => (
              <div
                key={project.id}
                onClick={() => editingId !== project.id && project.session_id && onOpenProject(project.session_id, project.name)}
                className="surface surface-hover w-full text-left border border-subtle rounded-xl
                  px-5 py-4
                  transition-all duration-150 group cursor-pointer"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    {editingId === project.id ? (
                      <input
                        autoFocus
                        type="text"
                        value={editingName}
                        onChange={e => setEditingName(e.target.value)}
                        onKeyDown={e => handleEditKeyDown(e, project.id)}
                        onBlur={() => void saveEditing(project.id)}
                        onClick={e => e.stopPropagation()}
                        className="input-token w-full font-medium border-0 border-b border-[var(--color-accent)]
                          outline-none bg-transparent pb-0.5 rounded-none"
                      />
                    ) : (
                      <div className="flex items-center gap-2">
                        <h3 className="font-medium text-[14px] text-primary group-hover:text-[var(--color-accent-text)]
                          transition-colors duration-150 truncate">
                          {project.name}
                        </h3>
                        <button
                          onClick={e => startEditing(project, e)}
                          className="opacity-0 group-hover:opacity-100 text-muted
                            hover:text-[var(--color-accent-text)] transition-all duration-150 shrink-0"
                        >
                          <Pencil size={12} />
                        </button>
                      </div>
                    )}
                    {project.type && (
                      <span className="inline-block mt-1 text-xs text-muted surface-raised
                        px-2 py-0.5 rounded-full">
                        {project.type}
                      </span>
                    )}
                  </div>
                  <span className="text-xs font-medium text-muted shrink-0">
                    {formatDate(project.updated_at)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  )
}
