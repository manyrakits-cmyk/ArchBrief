import { render, cleanup, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
// @ts-expect-error The test runner provides Node's fs module; production code has no Node dependency.
import { readFileSync } from 'node:fs'
import { ThemeProvider } from '../theme'
import { THEME_TOKENS } from '../themeTokens'

const productionCss = readFileSync('src/index.css', 'utf8')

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

function productionRule(selector: string) {
  // Keep the lookup tied to the source stylesheet rather than a duplicated test token.
  const start = productionCss.indexOf(selector)
  const openingBrace = productionCss.indexOf('{', start)
  const closingBrace = productionCss.indexOf('}', openingBrace)
  if (start < 0 || openingBrace < 0 || closingBrace < 0) {
    throw new Error(`Produkční CSS pravidlo ${selector} nebylo nalezeno`)
  }
  return productionCss.slice(openingBrace + 1, closingBrace)
}

function productionDeclaration(selector: string, property: string) {
  const declaration = productionRule(selector).match(new RegExp(`${property}\\s*:\\s*([^;]+)`))
  if (!declaration) throw new Error(`Produkční CSS deklarace ${property} v ${selector} nebyla nalezena`)
  return declaration[1].trim()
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

  it.each(['dark', 'light'] as const)('maps Exportovat hover text to the readable token in %s mode', theme => {
    localStorage.setItem('archbrief_theme', theme)
    render(<ThemeProvider><div className="app-shell"><button className="header-action">Exportovat</button></div></ThemeProvider>)

    expect(productionDeclaration('.header-action', 'color')).toBe('var(--color-accent-text)')
    expect(productionDeclaration('.header-action:hover', 'color')).toBe('var(--color-accent-text)')
    expect(screen.getByRole('button', { name: 'Exportovat' })).toHaveClass('header-action')

    const ratio = contrast(token('--color-accent-text'), token('--color-bg'))
    expect(ratio, `${theme}: Exportovat / pozadí`).toBeGreaterThanOrEqual(4.5)
  })

  it.each(['dark', 'light'] as const)('keeps active CSS hover text states above 4.5:1 in %s mode', theme => {
    localStorage.setItem('archbrief_theme', theme)
    render(<ThemeProvider><span /></ThemeProvider>)

    const hoverTextPairs: Array<[string, string, string]> = [
      ['.header-action:hover', '--color-accent-text', '--color-bg'],
      ['.subtle-action:hover', '--color-text-secondary', '--color-bg'],
      ['.theme-toggle:hover', '--color-text', '--color-surface-hover'],
    ]
    for (const [selector, foregroundName, backgroundName] of hoverTextPairs) {
      expect(productionDeclaration(selector, 'color'), `${theme}: ${selector} mapování`).toContain('var(')
      const ratio = contrast(token(foregroundName), token(backgroundName))
      expect(ratio, `${theme}: ${selector}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('uses the same values in the runtime root as the exported production token set', () => {
    render(<ThemeProvider><span /></ThemeProvider>)
    for (const [name, value] of Object.entries(THEME_TOKENS.dark)) {
      expect(token(name)).toBe(value)
    }
  })
})
