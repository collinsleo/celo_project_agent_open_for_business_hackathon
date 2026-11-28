import { useState } from 'react'
import { Check, CheckCircle2, Copy, Network } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import WalletPageShell from '../components/WalletPageShell.jsx'
import { useAuth } from '../hooks/useAuth.js'

export default function WalletSuccessPage() {
  const { wallet } = useAuth()
  const navigate = useNavigate()
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState('')

  async function handleCopyAddress() {
    setCopied(false)
    setCopyError('')

    try {
      await navigator.clipboard.writeText(wallet.address)
      setCopied(true)
    } catch {
      setCopyError('Could not access the clipboard. Select and copy the address instead.')
    }
  }

  return (
    <WalletPageShell>
      <section className="wallet-success-card" aria-labelledby="wallet-success-title">
        <div className="wallet-success-icon">
          <CheckCircle2 size={32} aria-hidden="true" />
        </div>
        <span className="wallet-kicker">Wallet ready</span>
        <h1 id="wallet-success-title">Your wallet is ready</h1>
        <p className="wallet-description">
          Your ZeekPay wallet has been created. You can now use it to receive
          and manage digital payments.
        </p>

        <div className="wallet-address-block">
          <span className="wallet-address-label">Public wallet address</span>
          <div className="wallet-address-row">
            <code>{wallet.address}</code>
            <button
              className="wallet-copy-button"
              type="button"
              onClick={handleCopyAddress}
              aria-label={copied ? 'Wallet address copied' : 'Copy wallet address'}
            >
              {copied ? <Check size={17} aria-hidden="true" /> : <Copy size={17} aria-hidden="true" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
          {copyError && (
            <p className="wallet-copy-error" role="alert">
              {copyError}
            </p>
          )}
        </div>

        <div className="wallet-network-row">
          <Network size={18} aria-hidden="true" />
          <span>Network</span>
          <strong>Celo</strong>
        </div>

        <button
          className="primary-button wallet-create-button"
          type="button"
          onClick={() => navigate('/dashboard', { replace: true })}
        >
          Continue to Dashboard
        </button>
      </section>
    </WalletPageShell>
  )
}
