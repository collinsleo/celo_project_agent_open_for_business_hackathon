import { useState } from 'react'
import { LoaderCircle, LockKeyhole } from 'lucide-react'
import { agentSecurityApi, getApiErrorMessage } from '../services/api.js'

export default function AgentPasswordPrompt({
  kind,
  resourceId,
  stage = null,
  actionLabel = 'Authorize and continue',
  disabled = false,
  onAuthorized,
}) {
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  async function submit(event) {
    event.preventDefault()
    if (!password || loading || disabled) return
    setLoading(true)
    setError('')
    try {
      const response = await agentSecurityApi.authorizeApproval({
        kind,
        resourceId,
        stage,
        password,
      })
      const authorizationToken = response?.data?.authorizationToken
      if (!authorizationToken) throw new Error('Authorization was not issued. Please try again.')
      await onAuthorized(authorizationToken)
    } catch (requestError) {
      setError(getApiErrorMessage(requestError))
    } finally {
      setPassword('')
      setLoading(false)
    }
  }

  return (
    <form className="agent-password-prompt" onSubmit={submit}>
      <label htmlFor={`agent-password-${kind}-${stage || 'execute'}`}>Agent Password</label>
      <div className="agent-password-input-row">
        <LockKeyhole size={17} aria-hidden="true" />
        <input
          id={`agent-password-${kind}-${stage || 'execute'}`}
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="current-password"
          maxLength={72}
          required
          disabled={loading || disabled}
          aria-describedby={error ? `agent-password-error-${kind}-${stage || 'execute'}` : undefined}
        />
      </div>
      {error && <p className="field-error" role="alert" id={`agent-password-error-${kind}-${stage || 'execute'}`}>{error}</p>}
      <button className="confirm agent-password-confirm" type="submit" disabled={loading || disabled || !password}>
        {loading ? <><LoaderCircle size={16} /> Verifying…</> : actionLabel}
      </button>
    </form>
  )
}