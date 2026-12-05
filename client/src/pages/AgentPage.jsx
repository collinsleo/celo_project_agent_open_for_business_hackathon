import { useEffect, useRef, useState } from 'react'
import { Bot, LockKeyhole, Send, UserRound } from 'lucide-react'
import DashboardShell from '../components/DashboardShell.jsx'
import { agentApi, agentSecurityApi, getApiErrorMessage, setAgentChatSessionToken } from '../services/api.js'

export default function AgentPage() {
  const [conversationId, setConversationId] = useState(null)
  const [messages, setMessages] = useState([])
  const [draft, setDraft] = useState('')
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [unlocked, setUnlocked] = useState(false)
  const [unlockPassword, setUnlockPassword] = useState('')
  const [unlocking, setUnlocking] = useState(false)
  const [error, setError] = useState('')
  const [unlockError, setUnlockError] = useState('')
  const messageListRef = useRef(null)
  const lastActivityRef = useRef(0)

  async function loadConversation() {
    setLoading(true)
    const controller = new AbortController()
    try {
      const response = await agentApi.getLatestConversation({ signal: controller.signal })
      const conversation = response.data
      if (conversation) {
        setConversationId(conversation.conversationId)
        setMessages(conversation.messages || [])
      }
    } catch (requestError) {
      setError(getApiErrorMessage(requestError))
    } finally {
      setLoading(false)
    }
    return () => controller.abort()
  }

  async function unlockAgent(event) {
    event.preventDefault()
    if (!unlockPassword || unlocking) return
    setUnlocking(true)
    setUnlockError('')
    try {
      await agentSecurityApi.unlockChat(unlockPassword)
      setUnlockPassword('')
      setUnlocked(true)
      setError('')
      lastActivityRef.current = Date.now()
      await loadConversation()
    } catch (requestError) {
      setUnlockPassword('')
      setUnlockError(getApiErrorMessage(requestError))
    } finally {
      setUnlocking(false)
    }
  }

  useEffect(() => {
    function handleLocked() {
      setAgentChatSessionToken(null)
      setUnlocked(false)
      setUnlockPassword('')
      setConversationId(null)
      setMessages([])
      setError('')
      setUnlockError('Your Agent session locked. Enter your Agent Password to continue.')
    }
    window.addEventListener('zeekpay:agent-locked', handleLocked)
    return () => window.removeEventListener('zeekpay:agent-locked', handleLocked)
  }, [])

  useEffect(() => {
    if (!unlocked) return undefined
    let active = true
    let refreshAt = Date.now()
    let lockTimer

    function scheduleLock() {
      window.clearTimeout(lockTimer)
      lockTimer = window.setTimeout(() => {
        window.dispatchEvent(new CustomEvent('zeekpay:agent-locked'))
      }, 10 * 60 * 1000)
    }

    scheduleLock()

    async function recordActivity() {
      if (!active) return
      lastActivityRef.current = Date.now()
      scheduleLock()
      if (Date.now() - refreshAt >= 45_000) {
        refreshAt = Date.now()
        try {
          await agentSecurityApi.refreshChat()
        } catch (requestError) {
          if (requestError?.response?.status === 423) {
            window.dispatchEvent(new CustomEvent('zeekpay:agent-locked'))
          }
        }
      }
    }

    function handleVisibility() {
      if (document.visibilityState === 'visible' && Date.now() - lastActivityRef.current >= 10 * 60 * 1000) {
        window.dispatchEvent(new CustomEvent('zeekpay:agent-locked'))
      }
    }

    window.addEventListener('pointerdown', recordActivity)
    window.addEventListener('keydown', recordActivity)
    window.addEventListener('touchstart', recordActivity)
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      active = false
      window.clearTimeout(lockTimer)
      window.removeEventListener('pointerdown', recordActivity)
      window.removeEventListener('keydown', recordActivity)
      window.removeEventListener('touchstart', recordActivity)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [unlocked])

  useEffect(() => {
    const messageList = messageListRef.current
    if (messageList) messageList.scrollTop = messageList.scrollHeight
  }, [messages, sending, loading])

  async function sendMessage(event) {
    event.preventDefault()
    const message = draft.trim()
    if (!message || sending || loading || !unlocked) return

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
      {!unlocked ? (
        <section className="agent-lock-shell" aria-labelledby="agent-lock-title">
          <div className="agent-lock-icon"><LockKeyhole size={23} /></div>
          <h2 id="agent-lock-title">Agent locked</h2>
          <p>Verify your Agent Password to open private account assistance.</p>
          <form onSubmit={unlockAgent}>
            <label htmlFor="agent-unlock-password">Agent Password</label>
            <input
              id="agent-unlock-password"
              type="password"
              value={unlockPassword}
              onChange={(event) => setUnlockPassword(event.target.value)}
              autoComplete="current-password"
              maxLength={72}
              required
              disabled={unlocking}
            />
            {unlockError && <p className="field-error" role="alert">{unlockError}</p>}
            <button type="submit" className="send-submit-button" disabled={unlocking || !unlockPassword}>
              {unlocking ? 'Unlocking…' : 'Unlock Agent'}
            </button>
          </form>
        </section>
      ) : (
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
      )}
    </DashboardShell>
  )
}
