import { useEffect, useState } from 'react'
import { AtSign, Check, CircleAlert, LoaderCircle, LogOut, Mail, Save, UserRound, X } from 'lucide-react'
import DashboardShell from '../components/DashboardShell.jsx'
import { useAuth } from '../hooks/useAuth.js'
import { getApiErrorMessage, userApi } from '../services/api.js'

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
        <button className="settings-logout" type="button" onClick={signOut}>
          <LogOut size={17} /> Logout
        </button>
      </section>
    </DashboardShell>
  )
}
