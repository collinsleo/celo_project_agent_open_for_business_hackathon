import { useEffect, useState } from 'react'
import { AtSign, Check, CircleAlert, LoaderCircle, LockKeyhole, LogOut, Mail, Save, UserRound, X } from 'lucide-react'
import DashboardShell from '../components/DashboardShell.jsx'
import { useAuth } from '../hooks/useAuth.js'
import { getApiErrorMessage, setAgentChatSessionToken, userApi } from '../services/api.js'

function isValidUsername(value) {
  return /^[a-z0-9_]{3,20}$/.test(value)
}

export default function SettingsPage() {
  const { user, wallet, signOut, updateUser } = useAuth()
  const savedUsername = user?.username || ''
  const [username, setUsername] = useState(savedUsername)
  const [availability, setAvailability] = useState({ status: 'idle', message: '' })
  const [saveError, setSaveError] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [agentPasswordStatus, setAgentPasswordStatus] = useState(null)
  const [agentPasswordForm, setAgentPasswordForm] = useState({ currentPassword: '', password: '', confirmPassword: '' })
  const [agentPasswordError, setAgentPasswordError] = useState('')
  const [agentPasswordMessage, setAgentPasswordMessage] = useState('')
  const [agentPasswordLoading, setAgentPasswordLoading] = useState(false)
  const normalizedUsername = username.trim().toLowerCase()
  const displayedAvailability = !normalizedUsername
    ? { status: 'idle', message: '' }
    : !isValidUsername(normalizedUsername)
      ? { status: 'invalid', message: 'Use 3 to 20 letters, numbers, or underscores.' }
      : normalizedUsername === savedUsername
        ? { status: 'unchanged', message: 'This is your current username.' }
        : availability

  useEffect(() => {
    if (
      !normalizedUsername ||
      !isValidUsername(normalizedUsername) ||
      normalizedUsername === savedUsername
    ) {
      return undefined
    }

    const controller = new AbortController()
    const timeout = window.setTimeout(() => {
      userApi
        .checkUsernameAvailability(normalizedUsername, { signal: controller.signal })
        .then((response) => {
          if (controller.signal.aborted) {
            return
          }
          const available = response?.data?.available
          if (typeof available !== 'boolean') {
            throw new Error('The server returned an unexpected availability response.')
          }
          setAvailability(
            available
              ? { status: 'available', message: 'Username is available.' }
              : { status: 'unavailable', message: 'That username is already taken.' },
          )
        })
        .catch((error) => {
          if (!controller.signal.aborted) {
            setAvailability({
              status: 'error',
              message: error?.response || error?.code === 'ECONNABORTED'
                ? getApiErrorMessage(error)
                : error?.message || 'Unable to check username availability.',
            })
          }
        })
    }, 350)

    return () => {
      window.clearTimeout(timeout)
      controller.abort()
    }
  }, [normalizedUsername, savedUsername])

  useEffect(() => {
    const controller = new AbortController()
    userApi.getAgentPasswordStatus({ signal: controller.signal })
      .then((response) => {
        if (!controller.signal.aborted) setAgentPasswordStatus(response?.data || null)
      })
      .catch((requestError) => {
        if (!controller.signal.aborted) setAgentPasswordError(getApiErrorMessage(requestError))
      })
    return () => controller.abort()
  }, [])

  function handleUsernameChange(event) {
    setUsername(event.target.value)
    setSaveError('')
    setAvailability({ status: 'checking', message: 'Checking availability…' })
  }

  async function handleUsernameSave(event) {
    event.preventDefault()
    if (
      !isValidUsername(normalizedUsername) ||
      displayedAvailability.status !== 'available' ||
      normalizedUsername === savedUsername
    ) {
      return
    }

    setIsSaving(true)
    setSaveError('')
    try {
      const response = await userApi.updateUsername(normalizedUsername)
      const updatedUser = response?.data?.user
      if (!updatedUser || updatedUser.username !== normalizedUsername) {
        throw new Error('The server returned an unexpected username update response.')
      }
      updateUser(updatedUser)
      setUsername(updatedUser.username)
      setAvailability({ status: 'unchanged', message: 'Username saved.' })
    } catch (error) {
      setSaveError(getApiErrorMessage(error))
      if (
        error?.response?.status === 409 &&
        error?.response?.data?.error?.code === 'USERNAME_TAKEN'
      ) {
        setAvailability({
          status: 'unavailable',
          message: 'That username is already taken.',
        })
      }
    } finally {
      setIsSaving(false)
    }
  }

  function handleAgentPasswordChange(event) {
    setAgentPasswordForm((current) => ({ ...current, [event.target.name]: event.target.value }))
    setAgentPasswordError('')
    setAgentPasswordMessage('')
  }

  async function handleAgentPasswordSave(event) {
    event.preventDefault()
    if (agentPasswordLoading) return
    setAgentPasswordLoading(true)
    setAgentPasswordError('')
    setAgentPasswordMessage('')
    try {
      const payload = agentPasswordStatus?.hasAgentPassword
        ? {
            currentPassword: agentPasswordForm.currentPassword,
            newPassword: agentPasswordForm.password,
            confirmPassword: agentPasswordForm.confirmPassword,
          }
        : {
            password: agentPasswordForm.password,
            confirmPassword: agentPasswordForm.confirmPassword,
          }
      const response = agentPasswordStatus?.hasAgentPassword
        ? await userApi.changeAgentPassword(payload)
        : await userApi.createAgentPassword(payload)
      setAgentPasswordStatus(response?.data || { hasAgentPassword: true })
      setAgentPasswordForm({ currentPassword: '', password: '', confirmPassword: '' })
      setAgentPasswordMessage(agentPasswordStatus?.hasAgentPassword
        ? 'Agent Password changed. Unlock sessions have been revoked.'
        : 'Agent Password created.')
      setAgentChatSessionToken(null)
      window.dispatchEvent(new CustomEvent('zeekpay:agent-locked'))
    } catch (requestError) {
      setAgentPasswordError(getApiErrorMessage(requestError))
    } finally {
      setAgentPasswordLoading(false)
    }
  }

  return (
    <DashboardShell title="Settings" subtitle="Manage your ZeekPay account.">
      <section className="dashboard-card settings-card">
        <h2>Account</h2>
        <div className="setting-row">
          <UserRound size={18} />
          <div><span>Name</span><strong>{user?.fullName || 'Unavailable'}</strong></div>
        </div>
        <div className="setting-row">
          <AtSign size={18} />
          <div><span>Username</span><strong>{savedUsername ? `@${savedUsername}` : 'Not set'}</strong></div>
        </div>
        <div className="setting-row">
          <Mail size={18} />
          <div><span>Email</span><strong>{user?.email || 'Unavailable'}</strong></div>
        </div>
        <div className="setting-row">
          <span className="setting-celo">C</span>
          <div><span>Wallet network</span><strong>{wallet?.network || 'Celo'} · {wallet?.status || 'active'}</strong></div>
        </div>
        <form className="settings-username-form" onSubmit={handleUsernameSave}>
          <label className="form-field-label" htmlFor="settings-username">
            {savedUsername ? 'Change username' : 'Choose a username'}
          </label>
          <div className="input-shell">
            <AtSign className="input-icon" aria-hidden="true" />
            <input
              id="settings-username"
              name="username"
              type="text"
              autoComplete="username"
              placeholder="Your unique username"
              value={username}
              maxLength={20}
              onChange={handleUsernameChange}
              disabled={isSaving}
              aria-describedby="settings-username-status"
              aria-invalid={displayedAvailability.status === 'invalid' || displayedAvailability.status === 'unavailable'}
            />
          </div>
          <p
            id="settings-username-status"
            className={`settings-username-status is-${displayedAvailability.status}`}
            role="status"
            aria-live="polite"
          >
            {displayedAvailability.status === 'checking' && <LoaderCircle size={15} aria-hidden="true" />}
            {displayedAvailability.status === 'available' && <Check size={15} aria-hidden="true" />}
            {displayedAvailability.status === 'unavailable' && <X size={15} aria-hidden="true" />}
            {displayedAvailability.status === 'invalid' && <CircleAlert size={15} aria-hidden="true" />}
            <span>{displayedAvailability.message || '3–20 characters: letters, numbers, and underscores.'}</span>
          </p>
          {saveError && <p className="field-error" role="alert">{saveError}</p>}
          <button
            className="settings-username-save"
            type="submit"
            disabled={
              isSaving ||
              displayedAvailability.status !== 'available' ||
              normalizedUsername === savedUsername
            }
          >
            {isSaving ? <LoaderCircle size={16} aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
            {isSaving ? 'Saving…' : 'Save username'}
          </button>
        </form>
        <section className="settings-agent-password" aria-labelledby="agent-password-title">
          <div className="settings-agent-password-heading">
            <LockKeyhole size={19} aria-hidden="true" />
            <div>
              <h2 id="agent-password-title">Agent Password</h2>
              <p>Required to unlock AI chat and authorize each transaction.</p>
            </div>
          </div>
          {agentPasswordStatus === null ? (
            <p className="settings-agent-password-status" role="status">Checking Agent Password status…</p>
          ) : (
            <form className="settings-agent-password-form" onSubmit={handleAgentPasswordSave}>
              {agentPasswordStatus.hasAgentPassword && (
                <label>
                  Current Agent Password
                  <input
                    type="password"
                    name="currentPassword"
                    value={agentPasswordForm.currentPassword}
                    onChange={handleAgentPasswordChange}
                    autoComplete="current-password"
                    maxLength={72}
                    required
                    disabled={agentPasswordLoading}
                  />
                </label>
              )}
              <label>
                {agentPasswordStatus.hasAgentPassword ? 'New Agent Password' : 'Create Agent Password'}
                <input
                  type="password"
                  name="password"
                  value={agentPasswordForm.password}
                  onChange={handleAgentPasswordChange}
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={72}
                  required
                  disabled={agentPasswordLoading}
                />
              </label>
              <label>
                Confirm Agent Password
                <input
                  type="password"
                  name="confirmPassword"
                  value={agentPasswordForm.confirmPassword}
                  onChange={handleAgentPasswordChange}
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={72}
                  required
                  disabled={agentPasswordLoading}
                />
              </label>
              <p className="settings-agent-password-hint">Use 12–72 characters with uppercase and lowercase letters, a number, and a symbol.</p>
              {agentPasswordError && <p className="field-error" role="alert">{agentPasswordError}</p>}
              {agentPasswordMessage && <p className="settings-agent-password-success" role="status"><Check size={15} />{agentPasswordMessage}</p>}
              <button type="submit" className="settings-username-save" disabled={agentPasswordLoading}>
                {agentPasswordLoading ? <LoaderCircle size={16} /> : <Save size={16} />}
                {agentPasswordLoading ? 'Saving…' : agentPasswordStatus.hasAgentPassword ? 'Change Agent Password' : 'Create Agent Password'}
              </button>
            </form>
          )}
        </section>
        <button className="settings-logout" type="button" onClick={signOut}>
          <LogOut size={17} /> Logout
        </button>
      </section>
    </DashboardShell>
  )
}
