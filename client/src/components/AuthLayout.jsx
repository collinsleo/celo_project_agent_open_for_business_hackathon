import BrandLogo from './BrandLogo.jsx'

export default function AuthLayout({ children }) {
  return (
    <div className="auth-layout min-h-screen">
      <aside className="brand-panel">
        <div className="brand-panel-content flex flex-col">
          <BrandLogo />
          <p className="brand-tagline">
            Send. Receive. Pay.
            <br />
            On Celo.
          </p>
          <p className="brand-subtitle">Your Payment, Simplified.</p>
        </div>
      </aside>

      <main className="auth-main flex items-center justify-center">
        <div className="auth-main-content">
          <header className="mobile-brand flex items-center justify-between">
            <BrandLogo variant="navy" />
            <span className="mobile-brand-tagline">Your Payment, Simplified.</span>
          </header>
          {children}
        </div>
      </main>
    </div>
  )
}
