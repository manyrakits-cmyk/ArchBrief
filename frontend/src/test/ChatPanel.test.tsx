import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import ChatPanel from '../components/ChatPanel'

function renderChat(onSend = vi.fn(), isLoading = false) {
  return render(<ChatPanel messages={[]} onSend={onSend} isLoading={isLoading} />)
}

function AsyncHarness({ reject = false, deferred }: { reject?: boolean; deferred?: Promise<void> }) {
  const [isLoading, setIsLoading] = useState(false)
  const [messages, setMessages] = useState<{ role: 'user' | 'assistant'; content: string }[]>([])

  async function send(text: string) {
    setMessages(previous => [...previous, { role: 'user', content: text }])
    setIsLoading(true)
    try {
      if (deferred) await deferred
      if (reject) {
        await new Promise(resolve => setTimeout(resolve, 0))
        throw new Error('testovací odmítnutí')
      }
      setMessages(previous => [...previous, { role: 'assistant', content: 'Úspěšná odpověď' }])
    } catch (error) {
      setMessages(previous => [...previous, { role: 'assistant', content: `⚠️ Chyba: ${(error as Error).message}` }])
    } finally {
      setIsLoading(false)
    }
  }

  return <ChatPanel messages={messages} onSend={send} isLoading={isLoading} />
}

describe('ChatPanel composer', () => {
  afterEach(cleanup)

  it('sends with Enter, preserves Shift+Enter as a newline and blocks duplicate sends while loading', async () => {
    const user = userEvent.setup()
    const onSend = vi.fn()
    const view = renderChat(onSend)
    const input = screen.getByPlaceholderText('Napište zprávu…')
    await user.type(input, 'Ahoj')
    await user.keyboard('{Shift>}{Enter}{/Shift}')
    expect(onSend).not.toHaveBeenCalled()
    expect(input).toHaveValue('Ahoj\n')
    await user.keyboard('{Enter}')
    expect(onSend).toHaveBeenCalledTimes(1)
    view.rerender(<ChatPanel messages={[]} onSend={onSend} isLoading />)
    fireEvent.change(input, { target: { value: 'druhá zpráva' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSend).toHaveBeenCalledTimes(1)
  })

  it('does not send while IME composition is active', async () => {
    const user = userEvent.setup()
    const onSend = vi.fn()
    renderChat(onSend)
    const input = screen.getByPlaceholderText('Napište zprávu…')
    await user.type(input, 'text')
    fireEvent.compositionStart(input)
    fireEvent.keyDown(input, { key: 'Enter', nativeEvent: { isComposing: true } })
    expect(onSend).not.toHaveBeenCalled()
    fireEvent.compositionEnd(input)
  })

  it('restores focus after a successful response and permits a second message', async () => {
    let resolve!: () => void
    const response = new Promise<void>(done => { resolve = done })
    const view = render(<AsyncHarness deferred={response} />)
    const input = screen.getByPlaceholderText('Napište zprávu…') as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: 'první' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(input).toBeDisabled())
    resolve()
    await waitFor(() => expect(input).toBeEnabled())
    expect(document.activeElement).toBe(input)
    fireEvent.change(input, { target: { value: 'druhá' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    view.unmount()
  })

  it('handles a rejected request through catch/finally, restores focus, and permits retry', async () => {
    let rejectResponse!: () => void
    const response = new Promise<void>(resolve => { rejectResponse = resolve })
    const user = userEvent.setup()
    const view = render(<AsyncHarness reject deferred={response} />)
    const input = screen.getByPlaceholderText('Napište zprávu…') as HTMLTextAreaElement
    const other = document.createElement('button')
    other.textContent = 'jiné tlačítko'
    document.body.append(other)
    fireEvent.change(input, { target: { value: 'selhání' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(input).toBeDisabled())
    await user.click(other)
    rejectResponse()
    expect(await screen.findByText('⚠️ Chyba: testovací odmítnutí')).toBeInTheDocument()
    await waitFor(() => expect(input).toBeEnabled())
    expect(document.activeElement).toBe(other)
    await user.click(input)
    await user.type(input, 'opakuji')
    await user.click(screen.getByRole('button', { name: '' }))
    await waitFor(() => expect(screen.getAllByText('⚠️ Chyba: testovací odmítnutí')).toHaveLength(2))
    other.remove(); view.unmount()
  })

  it('does not pull focus back after a pointer move to a button or a non-focusable area', async () => {
    const user = userEvent.setup()
    const other = document.createElement('button')
    other.textContent = 'jinam'
    document.body.append(other)
    const view = render(<AsyncHarness />)
    const input = screen.getByPlaceholderText('Napište zprávu…') as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: 'tlačítko' } })
    await user.click(screen.getByRole('button', { name: '' }))
    other.focus()
    await waitFor(() => expect(document.activeElement).toBe(other))
    fireEvent.pointerDown(input)
    fireEvent.change(input, { target: { value: 'plocha' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    const area = document.createElement('div')
    document.body.append(area)
    fireEvent.pointerDown(area)
    await waitFor(() => expect(document.activeElement).not.toBe(input))
    area.remove(); other.remove(); view.unmount()
  })

  it('uses preventScroll for desktop autofocus', () => {
    const focus = vi.spyOn(HTMLTextAreaElement.prototype, 'focus')
    renderChat()
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })
    focus.mockRestore()
  })
})
