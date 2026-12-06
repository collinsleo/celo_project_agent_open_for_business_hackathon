
import { useEffect, useRef, useState } from 'react'
import { Bot, LockKeyhole, Send, UserRound } from 'lucide-react'
import DashboardShell from '../components/DashboardShell.jsx'
import {
  agentApi,
  agentSecurityApi,
  getAgentChatSessionToken,
  getApiErrorMessage,
  setAgentChatSessionToken,
} from '../services/api.js'

const AGENT_LAST_ACTIVITY_KEY = 'zeekpay.agent.lastActivity'
const AGENT_IDLE_LIMIT = 10 * 60 * 1000

export default function AgentPage() {
  const [conversationId, setConversationId] = useState(null)
  const [messages, setMessages] = useState([])
  const [draft, setDraft] = useState('')
  const [loading, setLoading] = useState(true)
  const [checkingSession, setCheckingSession] = useState(true)
  const [sending, setSending] = useState(false)
  const [unlocked, setUnlocked] = useState(false)
  const [unlockPassword, setUnlockPassword] = useState('')
  const [unlocking, setUnlocking] = useState(false)
  const [error, setError] = useState('')
  const [unlockError, setUnlockError] = useState('')

  const messageListRef = useRef(null)
  const lastActivityRef = useRef(0)

  async function loadConversation(signal) {
    setLoading(true)

    try {
      const response = await agentApi.getLatestConversation({ signal })

      if (signal?.aborted) return

      const conversation = response.data

      if (conversation) {
        setConversationId(conversation.conversationId)
        setMessages(conversation.messages || [])
      } else {
        setConversationId(null)
        setMessages([])
      }

      setError('')
    } catch (requestError) {
      if (requestError.name !== 'CanceledError' && !signal?.aborted) {
        setError(getApiErrorMessage(requestError))
      }
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }

  function recordLastActivity() {
    const now = Date.now()
    lastActivityRef.current = now

    try {
      sessionStorage.setItem(AGENT_LAST_ACTIVITY_KEY, String(now))
    } catch {
      // The in-memory activity timestamp still works if storage is unavailable.
    }
  }

  function clearAgentSession() {
    setAgentChatSessionToken(null)
    lastActivityRef.current = 0

    try {
      sessionStorage.removeItem(AGENT_LAST_ACTIVITY_KEY)
    } catch {
      // Ignore unavailable session storage.
    }

    setUnlocked(false)
    setUnlockPassword('')
    setConversationId(null)
    setMessages([])
    setError('')
    setLoading(false)
    setCheckingSession(false)
    setUnlockError('Your Agent session locked. Enter your Agent Password to continue.')
  }

  // Restore a still-valid session when returning to this page.
  useEffect(() => {
    let active = true
    const controller = new AbortController()

    async function restoreSession() {
      const token = getAgentChatSessionToken()

      if (!token) {
        if (active) {
          setCheckingSession(false)
          setLoading(false)
        }
        return
      }

      let lastActivity = 0

      try {
        lastActivity = Number(
          sessionStorage.getItem(AGENT_LAST_ACTIVITY_KEY) || 0,
        )
      } catch {
        lastActivity = 0
      }

      // Do not extend a session that has already exceeded the inactivity limit.
      if (lastActivity && Date.now() - lastActivity >= AGENT_IDLE_LIMIT) {
        clearAgentSession()
        return
      }

      try {
        await agentSecurityApi.refreshChat()

        if (!active) return

        recordLastActivity()
        setUnlocked(true)
        setUnlockError('')
        await loadConversation(controller.signal)
      } catch (requestError) {
        if (!active || controller.signal.aborted) return

        setAgentChatSessionToken(null)
        setUnlocked(false)
        setLoading(false)

        if (requestError?.response?.status !== 423) {
          setUnlockError(getApiErrorMessage(requestError))
        }
      } finally {
        if (active) setCheckingSession(false)
      }
    }

    function handleLocked() {
      clearAgentSession()
    }

    window.addEventListener('zeekpay:agent-locked', handleLocked)
    restoreSession()

    return () => {
      active = false
      controller.abort()
      window.removeEventListener('zeekpay:agent-locked', handleLocked)
    }
  }, [])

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
      recordLastActivity()

      await loadConversation()
    } catch (requestError) {
      setUnlockPassword('')
      setUnlockError(getApiErrorMessage(requestError))
    } finally {
      setUnlocking(false)
    }
  }

  // Lock the Agent after ten minutes without activity.
  useEffect(() => {
    if (!unlocked) return undefined

    let active = true
    let lockTimer
    let refreshAt = Date.now()

    function scheduleLock() {
      window.clearTimeout(lockTimer)

      lockTimer = window.setTimeout(() => {
        window.dispatchEvent(new CustomEvent('zeekpay:agent-locked'))
      }, AGENT_IDLE_LIMIT)
    }

    scheduleLock()

    async function recordActivity() {
      if (!active) return

      recordLastActivity()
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
      if (document.visibilityState !== 'visible') return

      const elapsed = Date.now() - lastActivityRef.current

      if (elapsed >= AGENT_IDLE_LIMIT) {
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

    if (messageList) {
      messageList.scrollTop = messageList.scrollHeight
    }
  }, [messages, sending, loading])

  async function sendMessage(event) {
    event.preventDefault()

    const message = draft.trim()

    if (!message || sending || loading || !unlocked) return

    const localId = `${Date.now()}-${Math.random()}`

    setDraft('')
    setError('')
    setMessages((current) => [
      ...current,
      { role: 'user', text: message, localId },
    ])
    setSending(true)

    try {
      const response = await agentApi.sendMessage({
        message,
        ...(conversationId ? { conversationId } : {}),
      })

      const conversation = response.data

      setConversationId(conversation.conversationId)
      setMessages(conversation.messages || [])
      recordLastActivity()
    } catch (requestError) {
      if (!conversationId) {
        setMessages((current) =>
          current.filter((item) => item.localId !== localId),
        )
      }

      setError(getApiErrorMessage(requestError))
    } finally {
      setSending(false)
    }
  }

  return (
    <DashboardShell
      title="ZeekPay AI Agent"
      subtitle="Wallet answers and recent activity, in plain language."
    >
      {checkingSession ? (
        <section className="agent-lock-shell" aria-live="polite">
          <div className="agent-lock-icon">
            <LockKeyhole size={23} />
          </div>
          <h2>Checking your session</h2>
          <p>Securely restoring your Agent session...</p>
        </section>
      ) : !unlocked ? (
        <section className="agent-lock-shell" aria-labelledby="agent-lock-title">
          <div className="agent-lock-icon">
            <LockKeyhole size={23} />
          </div>

          <h2 id="agent-lock-title">Agent locked</h2>
          <p>
            Verify your Agent Password to open private account assistance.
          </p>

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

            {unlockError && (
              <p className="field-error" role="alert">
                {unlockError}
              </p>
            )}

            <button
              type="submit"
              className="send-submit-button"
              disabled={unlocking || !unlockPassword}
            >
              {unlocking ? 'Unlocking…' : 'Unlock Agent'}
            </button>
          </form>
        </section>
      ) : (
        <section className="agent-chat-shell" aria-label="ZeekPay Agent chat">
          <div className="agent-chat-header">
            <div className="agent-avatar">
              <Bot size={21} />
            </div>

            <div>
              <strong>ZeekPay Agent</strong>
              <span><i /> Read-only account assistance</span>
            </div>

            <b>Private to your account</b>
          </div>

          <div
            className="agent-chat-body"
            ref={messageListRef}
            aria-live="polite"
            aria-busy={loading || sending}
          >
            {loading && (
              <p className="agent-loading" role="status">
                Loading your conversation...
              </p>
            )}

            {!loading && messages.length === 0 && (
              <div className="agent-message assistant">
                <div className="agent-avatar small">
                  <Bot size={16} />
                </div>
                <p>
                  Hi, I’m your ZeekPay account assistant. Ask about your
                  balances, wallet address, or recent transactions.
                </p>
              </div>
            )}

            {messages.map((message, index) => (
              <div
                className={`agent-message ${message.role}`}
                key={
                  message.localId ||
                  `${message.createdAt || 'message'}-${index}`
                }
              >
                <div
                  className={`agent-avatar small${
                    message.role === 'user' ? ' user-avatar' : ''
                  }`}
                >
                  {message.role === 'user' ? (
                    <UserRound size={16} />
                  ) : (
                    <Bot size={16} />
                  )}
                </div>

                <p>{message.text}</p>
              </div>
            ))}

            {sending && (
              <div className="agent-message assistant">
                <div className="agent-avatar small">
                  <Bot size={16} />
                </div>
                <p className="agent-typing" role="status">
                  Checking your account
                  <span aria-hidden="true">...</span>
                </p>
              </div>
            )}
          </div>

          {error && (
            <p className="agent-chat-error" role="alert">
              {error}
            </p>
          )}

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

            <button
              type="submit"
              aria-label="Send message"
              title="Send message"
              disabled={loading || sending || !draft.trim()}
            >
              <Send size={17} />
            </button>
          </form>
        </section>
      )}
    </DashboardShell>
  )
}
