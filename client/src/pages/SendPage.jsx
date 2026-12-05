import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Camera, Check, CircleAlert, LoaderCircle, ScanLine, X } from 'lucide-react'
import { Html5QrcodeScanner } from 'html5-qrcode'
import { Link } from 'react-router-dom'
import DashboardShell from '../components/DashboardShell.jsx'
import AgentPasswordPrompt from '../components/AgentPasswordPrompt.jsx'
import {
  getApiErrorMessage,
  portfolioApi,
  recipientApi,
  transferApi,
} from '../services/api.js'

const ASSETS = [
  { symbol: 'USDT', name: 'Tether USD', icon: '$', iconClass: 'usdt' },
  { symbol: 'CELO', name: 'Celo', icon: 'C', iconClass: 'celo' },
]

function isValidCeloAddress(address) {
  return /^0x[a-fA-F0-9]{40}$/.test(address.trim())
}

function formatAmount(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number.toLocaleString(undefined, {
    maximumFractionDigits: 8,
  }) : '—'
}

export default function SendPage() {
  const [selectedAsset, setSelectedAsset] = useState('USDT')
  const [amount, setAmount] = useState('')
  const [recipientType, setRecipientType] = useState('internal')
  const [username, setUsername] = useState('')
  const [recipients, setRecipients] = useState([])
  const [recipient, setRecipient] = useState(null)
  const [recipientSearchLoading, setRecipientSearchLoading] = useState(false)
  const [externalAddress, setExternalAddress] = useState('')
  const [portfolio, setPortfolio] = useState(null)
  const [portfolioLoading, setPortfolioLoading] = useState(true)
  const [portfolioError, setPortfolioError] = useState('')
  const [prepareLoading, setPrepareLoading] = useState(false)
  const [approveLoading, setApproveLoading] = useState(false)
  const [review, setReview] = useState(null)
  const [success, setSuccess] = useState(null)
  const [error, setError] = useState('')
  const [scannerOpen, setScannerOpen] = useState(false)
  const scannerRef = useRef(null)

  useEffect(() => {
    const controller = new AbortController()
    portfolioApi
      .getSummary({ signal: controller.signal })
      .then((response) => {
        if (!controller.signal.aborted) setPortfolio(response?.data || null)
      })
      .catch((requestError) => {
        if (!controller.signal.aborted) {
          setPortfolioError(getApiErrorMessage(requestError))
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setPortfolioLoading(false)
      })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    const normalized = username.trim().replace(/^@/, '').toLowerCase()
    if (recipientType !== 'internal' || normalized.length < 2) {
      return undefined
    }

    const controller = new AbortController()
    const timeout = window.setTimeout(() => {
      recipientApi
        .search(normalized, { signal: controller.signal })
        .then((response) => {
          if (!controller.signal.aborted) setRecipients(response?.data || [])
        })
        .catch((requestError) => {
          if (!controller.signal.aborted) setError(getApiErrorMessage(requestError))
        })
        .finally(() => {
          if (!controller.signal.aborted) setRecipientSearchLoading(false)
        })
    }, 350)

    return () => {
      window.clearTimeout(timeout)
      controller.abort()
    }
  }, [username, recipientType])

  useEffect(() => {
    if (!scannerOpen) return undefined

    const scanner = new Html5QrcodeScanner(
      'zeekpay-qr-reader',
      { fps: 10, qrbox: { width: 250, height: 250 } },
      false,
    )
    scannerRef.current = scanner
    scanner.render(
      (decodedText) => {
        setExternalAddress(decodedText.trim())
        setScannerOpen(false)
        scanner.clear().catch(() => {})
      },
      () => {},
    )

    return () => {
      if (scannerRef.current) {
        scannerRef.current.clear().catch(() => {})
        scannerRef.current = null
      }
    }
  }, [scannerOpen])

  const assetData = portfolio?.assets?.[selectedAsset.toLowerCase()]
  const balance = typeof assetData?.balance === 'string' ? assetData.balance : null
  const celoData = portfolio?.assets?.celo
  const celoBalance = typeof celoData?.balance === 'string' ? celoData.balance : null
  const numericAmount = Number(amount)
  const numericBalance = balance === null ? null : Number(balance)
  const amountValid =
    amount !== '' &&
    Number.isFinite(numericAmount) &&
    numericAmount > 0 &&
    (numericBalance === null || numericAmount <= numericBalance)

  let recipientValid = false
  if (recipientType === 'internal') {
    recipientValid = Boolean(
      recipient &&
      recipient.status === 'active' &&
      recipient.userId
    )
  } else {
    recipientValid = isValidCeloAddress(externalAddress)
  }

  const sendEnabled =
    amountValid &&
    recipientValid &&
    !prepareLoading &&
    !approveLoading &&
    !portfolioLoading &&
    balance !== null

  function selectAsset(symbol) {
    setSelectedAsset(symbol)
    setAmount('')
    setError('')
  }

  function selectRecipient(nextRecipient) {
    setRecipient(nextRecipient)
    setError('')
  }

  async function prepareTransfer() {
    if (!sendEnabled) return
    setPrepareLoading(true)
    setError('')

    const payload = {
      asset: selectedAsset,
      amount: amount.trim(),
      recipientType,
      ...(recipientType === 'internal'
        ? { recipientUserId: recipient.userId }
        : { recipientAddress: externalAddress.trim() }),
    }

    try {
      const response = await transferApi.prepare(payload)
      const prepared = response?.data?.transfer
      if (!prepared?.id) {
        throw new Error('The server returned an incomplete prepared transfer.')
      }
      setReview({
        ...prepared,
        recipientProfile: recipientType === 'internal' ? recipient : null,
      })
    } catch (requestError) {
      setError(getApiErrorMessage(requestError))
    } finally {
      setPrepareLoading(false)
    }
  }

  async function approveTransfer(authorizationToken) {
    if (!review?.id || approveLoading) return
    setApproveLoading(true)
    setError('')

    try {
      const response = await transferApi.approve(review.id, authorizationToken)
      const result = response?.data
      if (!result?.transactionHash) {
        throw new Error('The server returned no transaction hash.')
      }
      setReview(null)
      setSuccess({
        ...result,
        recipientProfile: review.recipientProfile,
      })
    } catch (requestError) {
      setError(getApiErrorMessage(requestError))
    } finally {
      setApproveLoading(false)
    }
  }

  return (
    <DashboardShell title="Send" subtitle="Prepare and securely broadcast a Celo payment.">
      {success ? (
        <section className="transfer-success-wrap">
          <div className="transfer-success-burst" aria-hidden="true">
            {Array.from({ length: 10 }).map((_, index) => (
              <span key={index} style={{ '--particle': index }} />
            ))}
          </div>
          <section className="dashboard-card transfer-success-card" role="status" aria-live="polite">
            <div className="transfer-success-icon"><Check size={28} /></div>
            <span className="transfer-success-kicker">Submitted</span>
            <h2>Transaction submitted successfully</h2>
            <p>Your transaction has been submitted and is awaiting blockchain confirmation.</p>
            <div className="transfer-success-details">
              <div><span>Asset</span><strong>{success.asset} · {formatAmount(success.amount)}</strong></div>
              <div>
                <span>Recipient</span>
                <strong>
                  {success.recipientProfile
                    ? `${success.recipientProfile.fullName} (@${success.recipientProfile.username})`
                    : success.recipientAddress}
                </strong>
              </div>
              <div className="transfer-hash">
                <span>Transaction hash</span>
                <code>{success.transactionHash}</code>
              </div>
            </div>
            <a
              className="transfer-explorer-link"
              href={`https://celoscan.io/tx/${success.transactionHash}`}
              target="_blank"
              rel="noreferrer"
            >
              View on Celo explorer
            </a>
            <Link className="transfer-dashboard-button" to="/dashboard">Return to dashboard</Link>
          </section>
        </section>
      ) : (
        <div className="send-layout">
          <section className="dashboard-card send-card">
            <div className="send-section-heading">
              <span>1</span>
              <div><h2>Select asset</h2><p>Choose the asset you want to send.</p></div>
            </div>
            <div className="send-asset-grid">
              {ASSETS.map((asset) => {
                const active = selectedAsset === asset.symbol
                const displayBalance = portfolio?.assets?.[asset.symbol.toLowerCase()]?.balance
                return (
                  <button
                    type="button"
                    key={asset.symbol}
                    className={active ? 'send-asset-option active' : 'send-asset-option'}
                    aria-pressed={active}
                    onClick={() => selectAsset(asset.symbol)}
                  >
                    <span className={`asset-token ${asset.iconClass}`}>{asset.icon}</span>
                    <span className="send-asset-name"><strong>{asset.symbol}</strong><small>{asset.name}</small></span>
                    <span className="send-asset-balance">
                      {portfolioLoading ? '…' : typeof displayBalance === 'string' ? `${displayBalance} ${asset.symbol}` : '—'}
                    </span>
                    {active && <Check className="send-asset-check" size={16} />}
                  </button>
                )
              })}
            </div>

            {portfolioError && <div className="dashboard-error" role="alert">{portfolioError}</div>}

            <div className="send-section-heading">
              <span>2</span>
              <div><h2>Enter amount</h2><p>Available: {balance === null ? '—' : `${balance} ${selectedAsset}`}</p></div>
            </div>
            <div className="send-amount-shell">
              <input
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                value={amount}
                onChange={(event) => { setAmount(event.target.value); setError('') }}
                placeholder="0.00"
                aria-label={`Amount in ${selectedAsset}`}
              />
              <strong>{selectedAsset}</strong>
              {balance !== null && (
                <button type="button" onClick={() => setAmount(String(balance))}>MAX</button>
              )}
            </div>
            {amount !== '' && !amountValid && (
              <p className="field-error" role="alert">
                {numericAmount <= 0
                  ? 'Amount must be greater than zero.'
                  : numericBalance !== null && numericAmount > numericBalance
                    ? `Amount exceeds your ${selectedAsset} balance.`
                    : 'Enter a valid amount.'}
              </p>
            )}
            {selectedAsset === 'USDT' && celoBalance !== null && (
              <p className="send-gas-note">CELO is also required to pay network gas fees. Available CELO: {celoBalance} CELO</p>
            )}
          </section>

          <section className="dashboard-card send-card send-recipient-card">
            <div className="send-section-heading">
              <span>3</span>
              <div><h2>Choose recipient</h2><p>Send to a ZeekPay member or an external Celo wallet.</p></div>
            </div>
            <div className="send-recipient-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={recipientType === 'internal'}
                className={recipientType === 'internal' ? 'active' : ''}
                onClick={() => { setRecipientType('internal'); setRecipient(null); setError('') }}
              >
                ZeekPay member
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={recipientType === 'external'}
                className={recipientType === 'external' ? 'active' : ''}
                onClick={() => { setRecipientType('external'); setRecipient(null); setError('') }}
              >
                External wallet
              </button>
            </div>

            {recipientType === 'internal' ? (
              <div className="send-recipient-search">
                <label htmlFor="recipient-username">ZeekPay username</label>
                <div className="input-shell">
                  <span className="input-icon">@</span>
                  <input
                    id="recipient-username"
                    value={username}
                    onChange={(event) => {
                      const nextUsername = event.target.value
                      setUsername(nextUsername)
                      setRecipient(null)
                      setRecipients([])
                      setRecipientSearchLoading(nextUsername.trim().replace(/^@/, '').length >= 2)
                    }}
                    placeholder="Search username"
                    autoComplete="off"
                  />
                </div>
                {recipientSearchLoading && (
                  <p className="send-search-status"><LoaderCircle size={15} /> Searching active accounts…</p>
                )}
                {!recipientSearchLoading && username.trim().length >= 2 && recipients.length === 0 && (
                  <p className="send-search-status">No active ZeekPay recipient found.</p>
                )}
                {recipients.length > 0 && (
                  <div className="send-recipient-results">
                    {recipients.map((item) => (
                      <button
                        type="button"
                        key={item.userId}
                        className={recipient?.userId === item.userId ? 'active' : ''}
                        onClick={() => selectRecipient(item)}
                      >
                        <span className="recipient-avatar">{item.fullName?.charAt(0)?.toUpperCase() || 'Z'}</span>
                        <span><strong>{item.fullName}</strong><small>@{item.username}</small></span>
                        <span className="recipient-active">ACTIVE</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="send-external-recipient">
                <label htmlFor="recipient-address">Celo wallet address</label>
                <div className="send-address-row">
                  <input
                    id="recipient-address"
                    value={externalAddress}
                    onChange={(event) => { setExternalAddress(event.target.value.trim()); setError('') }}
                    placeholder="0x..."
                    spellCheck="false"
                  />
                  <button type="button" onClick={() => setScannerOpen(true)}>
                    <Camera size={17} /> Scan
                  </button>
                </div>
                {externalAddress && (
                  isValidCeloAddress(externalAddress)
                    ? <p className="send-address-valid"><Check size={15} /> VALID ADDRESS</p>
                    : <p className="send-address-invalid"><CircleAlert size={15} /> Enter a valid Celo wallet address</p>
                )}
              </div>
            )}
          </section>

          {error && <div className="dashboard-error send-error" role="alert">{error}</div>}
          <button
            className="send-submit-button"
            type="button"
            disabled={!sendEnabled}
            onClick={prepareTransfer}
          >
            {prepareLoading ? <><LoaderCircle size={18} /> Preparing transfer…</> : <>Review &amp; send <ScanLine size={18} /></>}
          </button>
        </div>
      )}

      {review && (
        <div className="transfer-overlay" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !approveLoading) setReview(null)
        }}>
          <section className="transfer-review-sheet" role="dialog" aria-modal="true" aria-labelledby="transfer-review-title">
            <button
              className="transfer-sheet-close"
              type="button"
              aria-label="Close review"
              disabled={approveLoading}
              onClick={() => setReview(null)}
            >
              <X size={19} />
            </button>
            <span className="transfer-review-kicker">Review transfer</span>
            <h2 id="transfer-review-title">Confirm payment</h2>
            <div className="transfer-review-details">
              <div><span>Recipient</span><strong>
                {review.recipientProfile
                  ? `${review.recipientProfile.fullName} (@${review.recipientProfile.username})`
                  : review.recipient.address}
              </strong></div>
              <div><span>Asset</span><strong>{review.asset}</strong></div>
              <div><span>Amount</span><strong>{formatAmount(review.amount)} {review.asset}</strong></div>
              <div><span>Network</span><strong>Celo Mainnet</strong></div>
              <div><span>Estimated gas fee</span><strong>{formatAmount(review.fee?.estimatedAmount)} CELO</strong></div>
              <div className="transfer-review-total"><span>{review.asset === 'CELO' ? 'Total debit' : 'Applicable fee'}</span><strong>
                {review.asset === 'CELO'
                  ? `${formatAmount(Number(review.amount) + Number(review.fee?.estimatedAmount || 0))} CELO`
                  : `${formatAmount(review.fee?.estimatedAmount)} CELO`}
              </strong></div>
            </div>
            {error && <div className="dashboard-error" role="alert">{error}</div>}
            <div className="transfer-review-actions">
              <button type="button" disabled={approveLoading} onClick={() => setReview(null)}>
                <ArrowLeft size={17} /> Cancel
              </button>
              <AgentPasswordPrompt
                kind="transfer"
                resourceId={review.id}
                actionLabel="Verify password and send"
                disabled={approveLoading}
                onAuthorized={approveTransfer}
              />
            </div>
          </section>
        </div>
      )}

      {scannerOpen && (
        <div className="transfer-overlay" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setScannerOpen(false)
        }}>
          <section className="transfer-scanner-sheet" role="dialog" aria-modal="true" aria-label="Scan wallet address QR code">
            <button className="transfer-sheet-close" type="button" aria-label="Close scanner" onClick={() => setScannerOpen(false)}>
              <X size={19} />
            </button>
            <h2>Scan Celo wallet QR</h2>
            <div id="zeekpay-qr-reader" />
          </section>
        </div>
      )}
    </DashboardShell>
  )
}
