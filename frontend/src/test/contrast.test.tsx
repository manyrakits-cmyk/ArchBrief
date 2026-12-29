import { render, cleanup } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ThemeProvider } from '../theme'
import { THEME_TOKENS } from '../themeTokens'

function luminance(hex: string) {
  const channels = hex.slice(1).match(/../g)?.map(value => parseInt(value, 16) / 255)
  if (!channels || channels.length !== 3) throw new Error(`Očekávána neprůhledná HEX barva, získáno ${hex}`)
  const linear = channels.map(channel => channel <= 0.03928
    ? channel / 12.92
    : ((channel + 0.055) / 1.055) ** 2.4)
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
}

function contrast(foreground: string, background: string) {
  const foregroundLum = luminance(foreground)
  const backgroundLum = luminance(background)
  return (Math.max(foregroundLum, backgroundLum) + 0.05) /
    (Math.min(foregroundLum, backgroundLum) + 0.05)
}

function token(name: string) {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  if (!value) throw new Error(`Produkční CSS token ${name} nebyl nastaven`)
  return value
}

describe('production text contrast tokens', () => {
  afterEach(() => {
    cleanup()
    localStorage.clear()
    delete document.documentElement.dataset.theme
    for (const name of Object.keys(THEME_TOKENS.dark)) document.documentElement.style.removeProperty(name)
  })

  it.each(['dark', 'light'] as const)('keeps active text readable in %s mode', theme => {
    localStorage.setItem('archbrief_theme', theme)
    render(<ThemeProvider><span /></ThemeProvider>)

    const pairs: Array<[string, string, string]> = [
      ['hlavní text / pozadí', '--color-text', '--color-bg'],
      ['sekundární text / surface', '--color-text-secondary', '--color-surface'],
      ['tlumený text / pozadí', '--color-text-muted', '--color-bg'],
      ['placeholder / input surface', '--color-text-faint', '--color-surface'],
      ['chyba / chybové pozadí', '--color-error-text', '--color-error-bg'],
      ['kód / model surface', '--color-accent-text', '--color-surface'],
      ['hover názvu projektu / surface hover', '--color-accent-text', '--color-surface-hover'],
      ['text na akcentním pozadí / akcent', '--color-on-accent', '--color-accent'],
    ]

    for (const [label, foregroundName, backgroundName] of pairs) {
      const ratio = contrast(token(foregroundName), token(backgroundName))
      expect(ratio, `${theme}: ${label}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('uses the same values in the runtime root as the exported production token set', () => {
    render(<ThemeProvider><span /></ThemeProvider>)
    for (const [name, value] of Object.entries(THEME_TOKENS.dark)) {
      expect(token(name)).toBe(value)
    }
  })
})
