import { useState } from 'react'
import { supabase } from '../supabase'
import { ThemeToggle } from '../theme'

export default function AuthForm() {
  const [mode, setMode] = useState<'login' | 'signup'>('login')
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('')
  const [isLoading, setIsLoading] = useState(false); const [error, setError] = useState<string | null>(null); const [info, setInfo] = useState<string | null>(null)
  async function handleEmailSubmit(e: React.FormEvent) { e.preventDefault(); setError(null); setInfo(null); setIsLoading(true); try { const result = mode === 'login' ? await supabase.auth.signInWithPassword({ email, password }) : await supabase.auth.signUp({ email, password }); if (result.error) throw result.error; if (mode === 'signup') setInfo('Zkontrolujte e-mail a potvrďte registraci.') } catch (err) { setError(err instanceof Error ? err.message : 'Neznámá chyba') } finally { setIsLoading(false) } }
  async function handleGoogle() { setError(null); await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin } }) }
  return <div className="app-shell min-h-screen flex items-center justify-center p-4 relative"><div className="absolute top-4 right-4"><ThemeToggle /></div><div className="surface w-full max-w-sm rounded-2xl border border-subtle p-8">
    <div className="flex items-center gap-2 mb-8"><div className="w-2.5 h-2.5 rounded-full accent-surface" /><span className="font-semibold text-primary">ArchBrief</span></div>
    <h1 className="text-xl font-semibold text-primary mb-1">{mode === 'login' ? 'Přihlásit se' : 'Vytvořit účet'}</h1><p className="text-sm text-muted mb-6">{mode === 'login' ? 'Pro přístup k vašim projektům' : 'Začněte svůj první projekt'}</p>
    <button onClick={handleGoogle} className="surface-hover w-full flex items-center justify-center gap-2.5 px-4 py-2.5 border border-subtle rounded-xl text-sm text-secondary transition-colors duration-150 mb-4">Pokračovat přes Google</button>
    <div className="flex items-center gap-3 mb-4"><div className="flex-1 h-px divider" /><span className="text-xs text-faint">nebo</span><div className="flex-1 h-px divider" /></div>
    <form onSubmit={handleEmailSubmit} className="space-y-3"><input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="E-mail" required className="input-token w-full px-4 py-2.5 rounded-xl border text-sm outline-none" /><input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Heslo" required minLength={6} className="input-token w-full px-4 py-2.5 rounded-xl border text-sm outline-none" />
      {error && <p className="text-xs" style={{ color: 'var(--color-error-text)' }}>{error}</p>}{info && <p className="text-xs accent-text">{info}</p>}<button type="submit" disabled={isLoading} className="accent-button w-full py-2.5 rounded-xl text-sm font-medium disabled:opacity-50">{isLoading ? 'Načítám…' : mode === 'login' ? 'Přihlásit se' : 'Vytvořit účet'}</button>
    </form><p className="text-xs text-center text-muted mt-4">{mode === 'login' ? 'Nemáte účet? ' : 'Máte účet? '}<button onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setError(null); setInfo(null) }} className="accent-text hover:underline">{mode === 'login' ? 'Registrovat se' : 'Přihlásit se'}</button></p>
  </div></div>
}
