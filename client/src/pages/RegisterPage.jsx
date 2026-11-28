import { useState } from 'react'
import { AlertCircle, Building2, Mail, UserRound } from 'lucide-react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import AuthLayout from '../components/AuthLayout.jsx'
import FormField from '../components/FormField.jsx'
import PasswordField from '../components/PasswordField.jsx'
import { useAuth } from '../hooks/useAuth.js'
import { getApiErrorMessage } from '../services/api.js'

const initialForm = {
  fullName: '',
  email: '',
  password: '',
  accountType: 'individual',
  businessName: '',
}

function validateForm(form) {
  const errors = {}
  const normalizedEmail = form.email.trim()

  const fullNameLength = form.fullName.trim().length
  if (fullNameLength < 2 || fullNameLength > 120) {
    errors.fullName = 'Your name must be between 2 and 120 characters.'
  }
  if (
    normalizedEmail.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)
  ) {
    errors.email = 'Enter a valid email address.'
  }
  if (form.password.length < 12) {
    errors.password = 'Use a password with at least 12 characters.'
  } else if (new TextEncoder().encode(form.password).length > 72) {
    errors.password = 'Password must be 72 UTF-8 bytes or fewer.'
  }
  const businessNameLength = form.businessName.trim().length
  if (
    form.accountType === 'business' &&
    (businessNameLength < 2 || businessNameLength > 160)
  ) {
    errors.businessName = 'Business name must be between 2 and 160 characters.'
  }

  return errors
}

export default function RegisterPage() {
  const { isAuthenticated, register } = useAuth()
  const navigate = useNavigate()
  const [form, setForm] = useState(initialForm)
  const [errors, setErrors] = useState({})
  const [formError, setFormError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  if (isAuthenticated) {
    return <Navigate to="/" replace />
  }

  function handleChange(event) {
    const { name, value } = event.target
    setForm((current) => ({ ...current, [name]: value }))
    setErrors((current) => ({ ...current, [name]: '' }))
    setFormError('')
  }

  function handleAccountTypeChange(event) {
    const accountType = event.target.value
    setForm((current) => ({
      ...current,
      accountType,
      businessName: accountType === 'business' ? current.businessName : '',
    }))
    setErrors((current) => ({ ...current, businessName: '' }))
    setFormError('')
  }

  async function handleSubmit(event) {
    event.preventDefault()
    const nextErrors = validateForm(form)
    setErrors(nextErrors)
    setFormError('')

    if (Object.keys(nextErrors).length > 0) {
      return
    }

    const payload = {
      fullName: form.fullName.trim(),
      email: form.email.trim().toLowerCase(),
      password: form.password,
      accountType: form.accountType,
    }
    if (form.accountType === 'business') {
      payload.businessName = form.businessName.trim()
    }

    setIsSubmitting(true)
    try {
      await register(payload)
      navigate('/', { replace: true })
    } catch (error) {
      setFormError(getApiErrorMessage(error))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <AuthLayout>
      <div className="auth-heading">
        <h1>Create Account</h1>
        <p>Get started with ZeekPay today</p>
      </div>

      {formError && (
        <div className="form-alert" role="alert">
          <AlertCircle aria-hidden="true" />
          <span>{formError}</span>
        </div>
      )}

      <form className="auth-form flex flex-col" noValidate onSubmit={handleSubmit}>
        <fieldset className="account-type-fieldset">
          <legend>Account Type</legend>
          <div
            className="account-type-options grid grid-cols-2 gap-2"
            role="radiogroup"
            aria-label="Account type"
          >
            <label className="account-type-option">
              <input
                type="radio"
                name="accountType"
                value="individual"
                checked={form.accountType === 'individual'}
                onChange={handleAccountTypeChange}
              />
              <span>Individual</span>
            </label>
            <label className="account-type-option">
              <input
                type="radio"
                name="accountType"
                value="business"
                checked={form.accountType === 'business'}
                onChange={handleAccountTypeChange}
              />
              <span>Business</span>
            </label>
          </div>
        </fieldset>

        <FormField
          id="fullName"
          name="fullName"
          label="Full Name"
          icon={UserRound}
          placeholder="Enter your full name"
          value={form.fullName}
          onChange={handleChange}
          autoComplete="name"
          error={errors.fullName}
        />

        <FormField
          id="email"
          name="email"
          label="Email Address"
          type="email"
          icon={Mail}
          placeholder="you@example.com"
          value={form.email}
          onChange={handleChange}
          autoComplete="email"
          inputMode="email"
          error={errors.email}
        />

        <PasswordField
          id="registerPassword"
          value={form.password}
          onChange={handleChange}
          autoComplete="new-password"
          error={errors.password}
          hint="Use at least 12 characters."
        />

        {form.accountType === 'business' && (
          <FormField
            id="businessName"
            name="businessName"
            label="Business Name"
            icon={Building2}
            placeholder="Enter your business name"
            value={form.businessName}
            onChange={handleChange}
            autoComplete="organization"
            error={errors.businessName}
          />
        )}

        <button className="primary-button" type="submit" disabled={isSubmitting}>
          {isSubmitting ? (
            <>
              <span className="button-spinner" aria-hidden="true" />
              Creating account...
            </>
          ) : (
            'Create Account'
          )}
        </button>
      </form>

      <p className="auth-switch">
        Already have an account? <Link to="/login">Sign in</Link>
      </p>
    </AuthLayout>
  )
}
