import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { Moon, Sun } from 'lucide-react'
import { THEME_TOKENS } from './themeTokens'

export type Theme = 'dark' | 'light'

const STORAGE_KEY = 'archbrief_theme'

function readTheme(): Theme {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

function saveTheme(theme: Theme) {
  try {
    window.localStorage.setItem(STORAGE_KEY, theme)
  } catch {
    // Private browsing or a restrictive storage policy must not break the UI.
  }
}

const ThemeContext = createContext<{ theme: Theme; toggleTheme: () => void } | null>(null)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(readTheme)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    for (const [name, value] of Object.entries(THEME_TOKENS[theme])) {
      document.documentElement.style.setProperty(name, value)
    }
    saveTheme(theme)
  }, [theme])

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme: () => setTheme(value => value === 'dark' ? 'light' : 'dark') }}>
      {children}
    </ThemeContext.Provider>
  )
}

export function ThemeToggle() {
  const context = useContext(ThemeContext)
  if (!context) throw new Error('ThemeToggle musí být uvnitř ThemeProvider')
  const { theme, toggleTheme } = context
  const nextTheme = theme === 'dark' ? 'světlý' : 'tmavý'

  return (
    <button
      type="button"
      onClick={toggleTheme}
      className="theme-toggle"
      aria-label={`Přepnout na ${nextTheme} vzhled`}
      title={`Přepnout na ${nextTheme} vzhled`}
    >
      {theme === 'dark' ? <Sun size={14} aria-hidden="true" /> : <Moon size={14} aria-hidden="true" />}
      <span>{theme === 'dark' ? 'Světlý vzhled' : 'Tmavý vzhled'}</span>
    </button>
  )
}
