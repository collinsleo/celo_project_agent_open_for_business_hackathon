import { useEffect, useRef, useState } from 'react'
import { Bot, Send, UserRound } from 'lucide-react'
import DashboardShell from '../components/DashboardShell.jsx'
import { agentApi, getApiErrorMessage } from '../services/api.js'

export default function AgentPage() {
  const [conversationId, setConversationId] = useState(null)
  const [messages, setMessages] = useState([])
  const [draft, setDraft] = useState('')
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const messageListRef = useRef(null)

  useEffect(() => {
    const controller = new AbortController()

    agentApi.getLatestConversation({ signal: controller.signal })
      .then((response) => {
        const conversation = response.data
        if (!conversation) return
        setConversationId(conversation.conversationId)
        setMessages(conversation.messages || [])
      })
      .catch((requestError) => {
        if (!controller.signal.aborted) setError(getApiErrorMessage(requestError))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })

    return () => controller.abort()
  }, [])

  useEffect(() => {
    const messageList = messageListRef.current
    if (messageList) messageList.scrollTop = messageList.scrollHeight
  }, [messages, sending, loading])

  async function sendMessage(event) {
    event.preventDefault()
    const message = draft.trim()
    if (!message || sending || loading) return

    const localId = `${Date.now()}-${Math.random()}`
    setDraft('')
    setError('')
    setMessages((current) => [...current, { role: 'user', text: message, localId }])
    setSending(true)

    try {
      const response = await agentApi.sendMessage({
        message,
        ...(conversationId ? { conversationId } : {}),
      })
      const conversation = response.data
      setConversationId(conversation.conversationId)
      setMessages(conversation.messages || [])
    } catch (requestError) {
      if (!conversationId) {
        setMessages((current) => current.filter((item) => item.localId !== localId))
      }
      setError(getApiErrorMessage(requestError))
    } finally {
      setSending(false)
    }
  }

  return (
    <DashboardShell title="ZeekPay AI Agent" subtitle="Wallet answers and recent activity, in plain language.">
      <section className="agent-chat-shell" aria-label="ZeekPay Agent chat">
        <div className="agent-chat-header">
          <div className="agent-avatar"><Bot size={21} /></div>
          <div>
            <strong>ZeekPay Agent</strong>
            <span><i /> Read-only account assistance</span>
          </div>
          <b>Private to your account</b>
        </div>
        <div className="agent-chat-body" ref={messageListRef} aria-live="polite" aria-busy={loading || sending}>
          {loading && <p className="agent-loading" role="status">Loading your conversation...</p>}
          {!loading && messages.length === 0 && (
            <div className="agent-message assistant">
              <div className="agent-avatar small"><Bot size={16} /></div>
              <p>Hi, I’m your ZeekPay account assistant. Ask about your balances, wallet address, or recent transactions.</p>
            </div>
          )}
          {messages.map((message, index) => (
            <div className={`agent-message ${message.role}`} key={message.localId || `${message.createdAt || 'message'}-${index}`}>
              <div className={`agent-avatar small${message.role === 'user' ? ' user-avatar' : ''}`}>
                {message.role === 'user' ? <UserRound size={16} /> : <Bot size={16} />}
              </div>
              <p>{message.text}</p>
            </div>
          ))}
          {sending && (
            <div className="agent-message assistant">
              <div className="agent-avatar small"><Bot size={16} /></div>
              <p className="agent-typing" role="status">Checking your account<span aria-hidden="true">...</span></p>
            </div>
          )}
        </div>
        {error && <p className="agent-chat-error" role="alert">{error}</p>}
        <form className="agent-chat-input" onSubmit={sendMessage}>
          <input
            type="text"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Ask about your wallet or activity..."
            aria-label="Message ZeekPay Agent"
            maxLength={2000}
            disabled={loading || sending}
          />
          <button type="submit" aria-label="Send message" title="Send message" disabled={loading || sending || !draft.trim()}>
            <Send size={17} />
          </button>
        </form>
      </section>
    </DashboardShell>
  )
}
