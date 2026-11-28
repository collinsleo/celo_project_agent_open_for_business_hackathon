import { useState } from 'react'
import { Eye, EyeOff, LockKeyhole } from 'lucide-react'

export default function PasswordField({
  id,
  name = 'password',
  value,
  onChange,
  error,
  autoComplete,
  hint,
}) {
  const [isVisible, setIsVisible] = useState(false)
  const errorId = `${id}-error`
  const hintId = `${id}-hint`

  return (
    <div className="form-field">
      <label className="form-field-label" htmlFor={id}>
        Password
      </label>
      <div className={`input-shell${error ? ' has-error' : ''}`}>
        <LockKeyhole className="input-icon" aria-hidden="true" />
        <input
          id={id}
          name={name}
          type={isVisible ? 'text' : 'password'}
          placeholder="Enter your password"
          value={value}
          onChange={onChange}
          autoComplete={autoComplete}
          aria-invalid={Boolean(error)}
          aria-describedby={
            [error ? errorId : null, hint && !error ? hintId : null]
              .filter(Boolean)
              .join(' ') || undefined
          }
        />
        <button
          className="password-toggle"
          type="button"
          aria-label={isVisible ? 'Hide password' : 'Show password'}
          aria-pressed={isVisible}
          onClick={() => setIsVisible((visible) => !visible)}
        >
          {isVisible ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
        </button>
      </div>
      {error && (
        <p className="field-error" id={errorId}>
          {error}
        </p>
      )}
      {!error && hint && (
        <p className="field-hint" id={hintId}>
          {hint}
        </p>
      )}
    </div>
  )
}
