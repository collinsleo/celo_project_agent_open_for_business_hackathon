import { LogOut } from 'lucide-react'
import { useAuth } from '../hooks/useAuth.js'
import BrandLogo from './BrandLogo.jsx'

export default function WalletPageShell({ children }) {
  const { signOut } = useAuth()

  return (
    <div className="wallet-page">
      <header className="wallet-header">
        <BrandLogo variant="navy" />
        <button className="wallet-signout" type="button" onClick={signOut}>
          <LogOut size={17} aria-hidden="true" />
          Sign out
        </button>
      </header>
      <main className="wallet-main">{children}</main>
      <footer className="wallet-footer">Secure payments on Celo</footer>
    </div>
  )
}
