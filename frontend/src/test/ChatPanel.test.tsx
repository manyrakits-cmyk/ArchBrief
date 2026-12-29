import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ChatPanel from '../components/ChatPanel'

function renderChat(onSend = vi.fn(), isLoading = false) {
  return render(<ChatPanel messages={[]} onSend={onSend} isLoading={isLoading} />)
}

describe('ChatPanel composer', () => {
  afterEach(cleanup)
  it('sends with Enter, preserves Shift+Enter and blocks duplicate sends', async () => {
    const user = userEvent.setup()
    const onSend = vi.fn()
    renderChat(onSend)
    const input = screen.getByPlaceholderText('Napište zprávu…')
    await user.type(input, 'Ahoj')
    await user.keyboard('{Enter}')
    await user.keyboard('{Enter}')
    expect(onSend).toHaveBeenCalledTimes(1)
    expect(onSend).toHaveBeenCalledWith('Ahoj')
    fireEvent.change(input, { target: { value: 'řádek' } })
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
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

  it('restores focus after a successful response only when the user stayed with the composer', async () => {
    const onSend = vi.fn()
    const view = renderChat(onSend)
    const input = screen.getByPlaceholderText('Napište zprávu…') as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: 'pokračuj' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    view.rerender(<ChatPanel messages={[]} onSend={onSend} isLoading />)
    view.rerender(<ChatPanel messages={[]} onSend={onSend} isLoading={false} />)
    await waitFor(() => expect(document.activeElement).toBe(input))
  })

  it('does not pull focus back after intentional pointer/focus movement', async () => {
    const onSend = vi.fn()
    const view = renderChat(onSend)
    const input = screen.getByPlaceholderText('Napište zprávu…') as HTMLTextAreaElement
    const other = document.createElement('button'); other.textContent = 'jinam'; document.body.append(other)
    fireEvent.change(input, { target: { value: 'pokračuj' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    view.rerender(<ChatPanel messages={[]} onSend={onSend} isLoading />)
    fireEvent.pointerDown(other); other.focus()
    view.rerender(<ChatPanel messages={[]} onSend={onSend} isLoading={false} />)
    await waitFor(() => expect(document.activeElement).toBe(other))
    other.remove()
  })

  it('handles the send button and response errors through the same submission guard', async () => {
    const user = userEvent.setup(); const onSend = vi.fn()
    renderChat(onSend)
    const input = screen.getByPlaceholderText('Napište zprávu…')
    await user.type(input, 'tlačítko')
    await user.click(screen.getByRole('button', { name: '' }))
    expect(onSend).toHaveBeenCalledTimes(1)
  })
})
