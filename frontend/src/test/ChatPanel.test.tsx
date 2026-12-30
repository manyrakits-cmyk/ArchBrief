import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import ChatPanel from '../components/ChatPanel'

type Message = { role: 'user' | 'assistant'; content: string }

function renderChat(onSend = vi.fn(), isLoading = false) {
  return render(<ChatPanel messages={[]} onSend={onSend} isLoading={isLoading} />)
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

function AsyncHarness({ plans, onCall }: { plans: Promise<void>[]; onCall?: (text: string) => void }) {
  const [isLoading, setIsLoading] = useState(false)
  const [messages, setMessages] = useState<Message[]>([])
  const [planIndex, setPlanIndex] = useState(0)
  async function send(text: string) {
    onCall?.(text)
    const currentPlan = plans[planIndex]
    setPlanIndex(index => index + 1)
    setMessages(previous => [...previous, { role: 'user', content: text }])
    setIsLoading(true)
    try {
      await currentPlan
      setMessages(previous => [...previous, { role: 'assistant', content: `Odpověď na: ${text}` }])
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
    expect(onSend).toHaveBeenCalledWith('Ahoj')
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

  it('keeps the first Enter request pending, restores focus, and sends a second exact message after success', async () => {
    const first = deferred()
    const second = deferred()
    const calls: string[] = []
    const view = render(<AsyncHarness plans={[first.promise, second.promise]} onCall={text => calls.push(text)} />)
    const input = screen.getByPlaceholderText('Napište zprávu…') as HTMLTextAreaElement

    fireEvent.change(input, { target: { value: 'první přes Enter' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(input).toBeDisabled())
    expect(calls).toEqual(['první přes Enter'])
    expect(screen.queryByText('Odpověď na: první přes Enter')).not.toBeInTheDocument()

    first.resolve()
    await waitFor(() => expect(screen.getByText('Odpověď na: první přes Enter')).toBeInTheDocument())
    await waitFor(() => expect(input).toBeEnabled())
    expect(document.activeElement).toBe(input)

    fireEvent.change(input, { target: { value: 'druhá přes Enter — přesný obsah' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(input).toBeDisabled())
    expect(calls).toEqual(['první přes Enter', 'druhá přes Enter — přesný obsah'])
    second.resolve()
    await waitFor(() => expect(screen.getByText('Odpověď na: druhá přes Enter — přesný obsah')).toBeInTheDocument())
    view.unmount()
  })

  it('keeps a button-submitted request pending and sends the second exact message after success', async () => {
    const first = deferred()
    const second = deferred()
    const calls: string[] = []
    const view = render(<AsyncHarness plans={[first.promise, second.promise]} onCall={text => calls.push(text)} />)
    const input = screen.getByPlaceholderText('Napište zprávu…') as HTMLTextAreaElement
    const send = screen.getByRole('button', { name: 'Odeslat zprávu' })

    fireEvent.change(input, { target: { value: 'první přes tlačítko' } })
    await userEvent.setup().click(send)
    await waitFor(() => expect(input).toBeDisabled())
    expect(calls).toEqual(['první přes tlačítko'])
    expect(screen.queryByText('Odpověď na: první přes tlačítko')).not.toBeInTheDocument()
    first.resolve()
    await waitFor(() => expect(screen.getByText('Odpověď na: první přes tlačítko')).toBeInTheDocument())
    await waitFor(() => expect(input).toBeEnabled())
    expect(document.activeElement).toBe(input)

    fireEvent.change(input, { target: { value: 'druhá přes tlačítko — přesný obsah' } })
    await userEvent.setup().click(send)
    await waitFor(() => expect(input).toBeDisabled())
    expect(calls).toEqual(['první přes tlačítko', 'druhá přes tlačítko — přesný obsah'])
    second.resolve()
    await waitFor(() => expect(screen.getByText('Odpověď na: druhá přes tlačítko — přesný obsah')).toBeInTheDocument())
    view.unmount()
  })

  it('shows a real rejection, finishes loading, restores focus, and retries successfully', async () => {
    const first = deferred()
    const second = deferred()
    const calls: string[] = []
    const view = render(<AsyncHarness plans={[first.promise, second.promise]} onCall={text => calls.push(text)} />)
    const input = screen.getByPlaceholderText('Napište zprávu…') as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: 'první chyba' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(input).toBeDisabled())
    expect(calls).toEqual(['první chyba'])
    first.reject(new Error('testovací odmítnutí'))
    await waitFor(() => expect(screen.getByText('⚠️ Chyba: testovací odmítnutí')).toBeInTheDocument())
    await waitFor(() => expect(input).toBeEnabled())
    expect(document.activeElement).toBe(input)

    fireEvent.change(input, { target: { value: 'opakování po chybě' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(input).toBeDisabled())
    expect(calls).toEqual(['první chyba', 'opakování po chybě'])
    second.resolve()
    await waitFor(() => expect(screen.getByText('Odpověď na: opakování po chybě')).toBeInTheDocument())
    view.unmount()
  })

  it.each([
    ['jiné tlačítko', 'button'],
    ['nefocusovatelná plocha', 'area'],
  ])('does not steal focus after a pending successful request when the user moves to %s', async (_label, targetType) => {
    const user = userEvent.setup()
    const request = deferred()
    const view = render(<AsyncHarness plans={[request.promise]} />)
    const input = screen.getByPlaceholderText('Napište zprávu…') as HTMLTextAreaElement
    const target = targetType === 'button' ? document.createElement('button') : document.createElement('div')
    target.textContent = targetType === 'button' ? 'jiné tlačítko' : 'plocha'
    document.body.append(target)

    fireEvent.change(input, { target: { value: 'čekající úspěch' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(input).toBeDisabled())
    if (targetType === 'button') await user.click(target)
    else fireEvent.pointerDown(target)
    const focusedBeforeCompletion = document.activeElement
    request.resolve()
    await waitFor(() => expect(input).toBeEnabled())
    expect(document.activeElement).toBe(focusedBeforeCompletion)
    target.remove()
    view.unmount()
  })

  it('does not steal focus after a pending rejected request when the user moves to another button', async () => {
    const user = userEvent.setup()
    const request = deferred()
    const view = render(<AsyncHarness plans={[request.promise]} />)
    const input = screen.getByPlaceholderText('Napište zprávu…') as HTMLTextAreaElement
    const other = document.createElement('button')
    other.textContent = 'jiné tlačítko'
    document.body.append(other)

    fireEvent.change(input, { target: { value: 'čekající chyba' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(input).toBeDisabled())
    await user.click(other)
    request.reject(new Error('odmítnutí po přesunu focusu'))
    await waitFor(() => expect(screen.getByText('⚠️ Chyba: odmítnutí po přesunu focusu')).toBeInTheDocument())
    await waitFor(() => expect(input).toBeEnabled())
    expect(document.activeElement).toBe(other)
    other.remove()
    view.unmount()
  })

  it('keeps focus away from the editor after a rejected request when the user moves to a non-focusable area', async () => {
    const request = deferred()
    const focus = vi.spyOn(HTMLTextAreaElement.prototype, 'focus')
    const view = render(<AsyncHarness plans={[request.promise]} />)
    const input = screen.getByPlaceholderText('Napište zprávu…') as HTMLTextAreaElement
    focus.mockClear()
    const area = document.createElement('div')
    area.textContent = 'nefocusovatelná plocha'
    document.body.append(area)

    fireEvent.change(input, { target: { value: 'chyba po přesunu na plochu' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(input).toBeDisabled())
    fireEvent.pointerDown(area)
    fireEvent.click(area)

    request.reject(new Error('odmítnutí po přesunu na plochu'))
    await waitFor(() => expect(screen.getByText('⚠️ Chyba: odmítnutí po přesunu na plochu')).toBeInTheDocument())
    await waitFor(() => expect(input).toBeEnabled())
    expect(focus).not.toHaveBeenCalled()
    focus.mockRestore()
    area.remove()
    view.unmount()
  })

  it('uses preventScroll for desktop autofocus', () => {
    const focus = vi.spyOn(HTMLTextAreaElement.prototype, 'focus')
    renderChat()
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })
    focus.mockRestore()
  })
})
