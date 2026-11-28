import { CheckCircle2, LogOut } from 'lucide-react'
import AuthLayout from '../components/AuthLayout.jsx'
import { useAuth } from '../hooks/useAuth.js'

export default function AuthCompletePage() {
  const { user, signOut } = useAuth()

  return (
    <AuthLayout>
      <section className="completion-card" aria-labelledby="completion-title">
        <div className="completion-icon">
          <CheckCircle2 aria-hidden="true" />
        </div>
        <h1 id="completion-title">You&apos;re signed in</h1>
        <p>Welcome to ZeekPay, {user?.fullName}.</p>
        <div className="completion-account">
          <span>Signed in as</span>
          <strong>{user?.email}</strong>
        </div>
        <button className="secondary-button" type="button" onClick={signOut}>
          <LogOut size={17} aria-hidden="true" />
          Sign out
        </button>
      </section>
    </AuthLayout>
  )
}
