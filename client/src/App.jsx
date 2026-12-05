import { Navigate, Route, Routes } from 'react-router-dom'
import './App.css'
import { useAuth } from './hooks/useAuth.js'
import DashboardPage from './pages/DashboardPage.jsx'
import LoginPage from './pages/LoginPage.jsx'
import RegisterPage from './pages/RegisterPage.jsx'
import WalletSetupPage from './pages/WalletSetupPage.jsx'
import WalletSuccessPage from './pages/WalletSuccessPage.jsx'
import WalletPageShell from './components/WalletPageShell.jsx'
import TransactionsPage from './pages/TransactionsPage.jsx'
import ReceivePage from './pages/ReceivePage.jsx'
import SendPage from './pages/SendPage.jsx'
import AgentPage from './pages/AgentPage.jsx'
import SettingsPage from './pages/SettingsPage.jsx'
import AssetDetailPage from './pages/AssetDetailPage.jsx'
import SwapPage from './pages/SwapPage.jsx'
import TextileSwapPage from './pages/TextileSwapPage.jsx'

function WalletLoadingPage() {
  return (
    <WalletPageShell>
      <section className="wallet-state-card" role="status" aria-live="polite">
        <span className="wallet-spinner" aria-hidden="true" />
        <h1>Checking your wallet</h1>
        <p>One moment while we securely confirm your wallet status.</p>
      </section>
    </WalletPageShell>
  )
}

function WalletErrorPage() {
  const { walletError, refreshWallet } = useAuth()

  return (
    <WalletPageShell>
      <section className="wallet-state-card" aria-labelledby="wallet-error-title">
        <h1 id="wallet-error-title">We couldn&apos;t check your wallet</h1>
        <p role="alert">{walletError}</p>
        <button className="primary-button" type="button" onClick={refreshWallet}>
          Try again
        </button>
      </section>
    </WalletPageShell>
  )
}

function WalletGate({ children }) {
  const { isAuthenticated, walletStatus } = useAuth()

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />
  }
  if (walletStatus === 'idle' || walletStatus === 'loading') {
    return <WalletLoadingPage />
  }
  if (walletStatus === 'error') {
    return <WalletErrorPage />
  }

  return children
}

function HomeRoute() {
  const { walletStatus } = useAuth()

  return (
    <WalletGate>
      <Navigate
        to={walletStatus === 'has-wallet' ? '/dashboard' : '/wallet/setup'}
        replace
      />
    </WalletGate>
  )
}

function WalletSetupRoute() {
  const { walletStatus, walletCreated } = useAuth()

  return (
    <WalletGate>
      {walletStatus === 'has-wallet' ? (
        <Navigate to={walletCreated ? '/wallet/success' : '/dashboard'} replace />
      ) : (
        <WalletSetupPage />
      )}
    </WalletGate>
  )
}

function WalletSuccessRoute() {
  const { wallet, walletCreated, walletStatus } = useAuth()

  return (
    <WalletGate>
      {walletStatus !== 'has-wallet' || !wallet ? (
        <Navigate to="/wallet/setup" replace />
      ) : walletCreated ? (
        <WalletSuccessPage />
      ) : (
        <Navigate to="/dashboard" replace />
      )}
    </WalletGate>
  )
}

function DashboardRoute() {
  const { walletStatus } = useAuth()

  return (
    <WalletGate>
      {walletStatus === 'has-wallet' ? (
        <DashboardPage />
      ) : (
        <Navigate to="/wallet/setup" replace />
      )}
    </WalletGate>
  )
}

function ProtectedPage({ children }) {
  const { walletStatus } = useAuth()
  return (
    <WalletGate>
      {walletStatus === 'has-wallet' ? children : <Navigate to="/wallet/setup" replace />}
    </WalletGate>
  )
}

function App() {
  const { isAuthenticated } = useAuth()

  return (
    <Routes>
      <Route
        path="/register"
        element={isAuthenticated ? <Navigate to="/" replace /> : <RegisterPage />}
      />
      <Route
        path="/login"
        element={isAuthenticated ? <Navigate to="/" replace /> : <LoginPage />}
      />
      <Route
        path="/"
        element={isAuthenticated ? <HomeRoute /> : <Navigate to="/login" replace />}
      />
      <Route path="/wallet/setup" element={<WalletSetupRoute />} />
      <Route path="/wallet/success" element={<WalletSuccessRoute />} />
      <Route path="/dashboard" element={<DashboardRoute />} />
      <Route path="/transactions" element={<ProtectedPage><TransactionsPage /></ProtectedPage>} />
      <Route path="/receive" element={<ProtectedPage><ReceivePage /></ProtectedPage>} />
      <Route path="/send" element={<ProtectedPage><SendPage /></ProtectedPage>} />
      <Route path="/swap" element={<ProtectedPage><SwapPage /></ProtectedPage>} />
      <Route path="/textile-fx" element={<ProtectedPage><TextileSwapPage /></ProtectedPage>} />
      <Route path="/agent" element={<ProtectedPage><AgentPage /></ProtectedPage>} />
      <Route path="/settings" element={<ProtectedPage><SettingsPage /></ProtectedPage>} />
      <Route path="/assets/:asset" element={<ProtectedPage><AssetDetailPage /></ProtectedPage>} />
      <Route path="*" element={<Navigate to={isAuthenticated ? '/' : '/login'} replace />} />
    </Routes>
  )
}

export default App
