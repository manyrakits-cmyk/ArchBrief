import { useEffect, useRef, useState } from 'react'
import { Send } from 'lucide-react'
import type { Message } from '../App'

interface Props {
  messages: Message[]
  onSend: (text: string) => void
  isLoading: boolean
}

export default function ChatPanel({ messages, onSend, isLoading }: Props) {
  const [input, setInput] = useState('')
  const bottomRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const composingRef = useRef(false)
  const restoreFocusRef = useRef(false)
  const userMovedRef = useRef(false)
  const submittingRef = useRef(false)
  const sendButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    function noteUserMove(event: Event) {
      const target = event.target
      if (target !== inputRef.current && target !== sendButtonRef.current) userMovedRef.current = true
    }
    document.addEventListener('pointerdown', noteUserMove, true)
    document.addEventListener('focusin', noteUserMove, true)
    return () => {
      document.removeEventListener('pointerdown', noteUserMove, true)
      document.removeEventListener('focusin', noteUserMove, true)
    }
  }, [])

  useEffect(() => {
    // Do not open the mobile keyboard merely by opening a conversation.
    if (window.matchMedia('(pointer: fine)').matches) inputRef.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    if (!isLoading) {
      submittingRef.current = false
      const activeElement = document.activeElement
      const canRestore = !userMovedRef.current &&
        (activeElement === document.body || activeElement === sendButtonRef.current || activeElement === null)
      if (restoreFocusRef.current && canRestore && inputRef.current) {
        inputRef.current.focus({ preventScroll: true })
      }
      restoreFocusRef.current = false
    }
  }, [isLoading])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, isLoading])

  function handleSend() {
    const text = input.trim()
    if (!text || isLoading || submittingRef.current) return
    submittingRef.current = true
    restoreFocusRef.current = true
    userMovedRef.current = false
    setInput('')
    onSend(text)
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !composingRef.current && !e.nativeEvent.isComposing) {
      e.preventDefault()
      handleSend()
    }
  }

  return (
    <div className="app-shell h-full flex flex-col">
      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-4 py-5 space-y-3">
        {messages.map((msg, i) => (
          <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-[78%] px-4 py-3 text-[13px] leading-[1.65] ${msg.role === 'user' ? 'accent-surface text-on-accent' : 'surface text-secondary border-subtle'}`}
              style={{
                borderRadius: msg.role === 'user' ? '12px 4px 12px 12px' : '4px 12px 12px 12px',
              }}
            >
              {msg.content}
            </div>
          </div>
        ))}

        {/* Loading dots */}
        {isLoading && (
          <div className="flex justify-start">
            <div
              className="surface border-subtle px-4 py-3"
              style={{
                borderRadius: '4px 12px 12px 12px',
              }}
            >
              <div className="flex gap-1 items-center">
                {[0, 1, 2].map(i => (
                  <div
                    key={i}
                    className="w-1.5 h-1.5 rounded-full accent-surface animate-bounce"
                    style={{ animationDelay: `${i * 0.15}s` }}
                  />
                ))}
              </div>
            </div>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <div className="px-5 py-[14px] border-t border-subtle">
        <div className="flex gap-2">
          <textarea
            ref={inputRef}
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            onCompositionStart={() => { composingRef.current = true }}
            onCompositionEnd={() => { composingRef.current = false }}
            placeholder="Napište zprávu…"
            disabled={isLoading}
            rows={1}
            className="input-token flex-1 px-[14px] py-[10px] rounded-lg border
              text-[13px] outline-none disabled:opacity-50 transition-colors duration-150 resize-none min-h-[42px] max-h-32"
          />
          <button
            ref={sendButtonRef}
            type="button"
            aria-label="Odeslat zprávu"
            onClick={handleSend}
            onMouseDown={() => { restoreFocusRef.current = true }}
            disabled={!input.trim() || isLoading}
            className="accent-button px-4 py-[10px] rounded-lg
              active:scale-95
              disabled:opacity-40 disabled:cursor-not-allowed
              transition-all duration-150 flex items-center"
          >
            <Send size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  )
}
