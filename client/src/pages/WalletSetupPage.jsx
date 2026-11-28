import { useRef, useState } from 'react'
import { AlertCircle, LockKeyhole, Network, WalletCards } from 'lucide-react'
import WalletPageShell from '../components/WalletPageShell.jsx'
import { useAuth } from '../hooks/useAuth.js'
import { getApiErrorMessage } from '../services/api.js'

function getCreationErrorMessage(error) {
  if (error?.response || error?.code === 'ECONNABORTED') {
    return getApiErrorMessage(error)
  }
  return error?.message || 'We could not create your wallet. Please try again.'
}

export default function WalletSetupPage() {
  const { createWallet } = useAuth()
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [formError, setFormError] = useState('')
  const submissionInProgress = useRef(false)

  async function handleCreateWallet() {
    if (submissionInProgress.current) {
      return
    }

    submissionInProgress.current = true
    setIsSubmitting(true)
    setFormError('')

    try {
      await createWallet()
    } catch (error) {
      if (error?.response?.status !== 401) {
        setFormError(getCreationErrorMessage(error))
      }
    } finally {
      submissionInProgress.current = false
      setIsSubmitting(false)
    }
  }

  return (
    <WalletPageShell>
      <section className="wallet-setup-card" aria-labelledby="wallet-setup-title">
        <span className="wallet-kicker">Wallet setup</span>
        <h1 id="wallet-setup-title">Your ZeekPay Wallet</h1>
        <p className="wallet-description">
          Create your personal ZeekPay wallet to start receiving and managing
          digital payments.
        </p>

        <div className="wallet-details" aria-label="Wallet details">
          <div className="wallet-detail">
            <span className="wallet-detail-icon">
              <Network size={18} aria-hidden="true" />
            </span>
            <span className="wallet-detail-copy">
              <span>Network</span>
              <strong>Celo</strong>
            </span>
          </div>
          <div className="wallet-detail">
            <span className="wallet-detail-icon">
              <WalletCards size={18} aria-hidden="true" />
            </span>
            <span className="wallet-detail-copy">
              <span>Wallet type</span>
              <strong>ZeekPay managed wallet</strong>
            </span>
          </div>
        </div>

        <div className="wallet-security-note">
          <LockKeyhole size={19} aria-hidden="true" />
          <p>
            Your wallet is generated and encrypted securely by ZeekPay. Your
            private key is never displayed or stored in your browser.
          </p>
        </div>

        {formError && (
          <div className="form-alert wallet-form-alert" role="alert">
            <AlertCircle aria-hidden="true" />
            <span>{formError}</span>
          </div>
        )}

        <button
          className="primary-button wallet-create-button"
          type="button"
          onClick={handleCreateWallet}
          disabled={isSubmitting}
        >
          {isSubmitting ? (
            <>
              <span className="button-spinner" aria-hidden="true" />
              Creating your wallet...
            </>
          ) : (
            'Create My Wallet'
          )}
        </button>
        <p className="wallet-action-caption">
          Your wallet will only be created after you select the button above.
        </p>
      </section>
    </WalletPageShell>
  )
}
