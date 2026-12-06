
import { useEffect, useState } from 'react'
import {
  ArrowLeftRight,
  Check,
  CircleAlert,
  LoaderCircle,
  ShieldCheck,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import DashboardShell from '../components/DashboardShell.jsx'
import AgentPasswordPrompt from '../components/AgentPasswordPrompt.jsx'
import {
  getApiErrorMessage,
  portfolioApi,
  textileFxApi,
} from '../services/api.js'

const ASSETS = {
  cNGN: {
    symbol: 'cNGN',
    name: 'Compliant Naira',
    decimals: 6,
    icon: 'N',
    className: 'cngn',
  },
  USDT: {
    symbol: 'USDT',
    name: 'Tether USD',
    decimals: 6,
    icon: '$',
    className: 'usdt',
  },
}

function displayAmount(value) {
  if (typeof value !== 'string') return '—'

  const [whole, fraction = ''] = value.split('.')
  const trimmedFraction = fraction.replace(/0+$/, '')

  return trimmedFraction ? `${whole}.${trimmedFraction}` : whole
}

function displayExpiry(value) {
  if (!value) return '—'

  const date = new Date(value)

  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString()
}

function formatQuoteReview(quote) {
  if (!quote) return null

  return quote.review || {
    tokenIn: quote.tokenIn,
    tokenOut: quote.tokenOut,
    amountIn: quote.amountIn,
    buyAmount: quote.buyAmount,
    feeAmount: quote.feeAmount,
    takerPays: quote.takerPays,
    expiresAt: quote.expiresAt,
    orderDeadline: quote.orderDeadline,
    latestOrderDeadline: quote.latestOrderDeadline,
    walletAddress: quote.takerAddress,
    spenderAddress: quote.spenderAddress,
    network: 'Celo Mainnet',
  }
}

function noQuoteMessage(reason) {
  if (reason === 'no_makers_online') {
    return 'No Textile market makers are online for this pair right now.'
  }

  if (reason === 'no_restricted_liquidity') {
    return 'No available liquidity can fill this complete amount.'
  }

  return 'Textile could not find a firm quote for this amount. Try a different size or try again shortly.'
}

export default function TextileSwapPage() {
  const [tokenIn, setTokenIn] = useState('cNGN')
  const [amount, setAmount] = useState('')
  const [preview, setPreview] = useState(null)
  const [quote, setQuote] = useState(null)
  const [allowance, setAllowance] = useState(null)
  const [approval, setApproval] = useState(null)
  const [loading, setLoading] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [now, setNow] = useState(0)

  const [portfolioData, setPortfolioData] = useState(null)
  const [balanceLoading, setBalanceLoading] = useState(true)
  const [balanceError, setBalanceError] = useState('')

  const tokenOut = tokenIn === 'cNGN' ? 'USDT' : 'cNGN'

  const inputAsset = ASSETS[tokenIn]
  const outputAsset = ASSETS[tokenOut]

  const quoteReview = formatQuoteReview(quote)
  const quoteStatus = quote?.status
  const hasTx = Boolean(quote?.transactionHash)

  const amountValid =
    /^\d+(?:\.\d{1,6})?$/.test(amount.trim()) &&
    Number(amount) > 0

  const quoteExpired = quoteReview?.expiresAt
    ? new Date(quoteReview.expiresAt).getTime() <= now
    : false

  const busy = Boolean(loading)

  // Get the actual wallet balances.
  useEffect(() => {
    const controller = new AbortController()

    setBalanceLoading(true)

    portfolioApi.getSummary({ signal: controller.signal })
      .then((response) => {
        if (controller.signal.aborted) return

        setPortfolioData(response?.data || null)
        setBalanceError('')
      })
      .catch((requestError) => {
        if (controller.signal.aborted) return

        setBalanceError(getApiErrorMessage(requestError))
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setBalanceLoading(false)
        }
      })

    return () => controller.abort()
  }, [quoteStatus])

  // Select the balance belonging to the currently selected input token.
  const inputBalance = portfolioData?.assets?.[tokenIn.toLowerCase()]

  const availableBalance =
    inputBalance?.available === true &&
    typeof inputBalance.balance === 'string'
      ? inputBalance.balance
      : null

  const canUseMax =
    Boolean(availableBalance) &&
    Number(availableBalance) > 0 &&
    !busy &&
    !['approval_pending', 'executing', 'pending'].includes(quoteStatus)

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setNow(Date.now())
    }, 1000)

    return () => window.clearInterval(intervalId)
  }, [])

  // Restore the latest active Textile quote.
  useEffect(() => {
    const controller = new AbortController()

    textileFxApi.getHistory({ limit: 10 })
      .then((response) => {
        if (controller.signal.aborted) return

        const activeQuote = (response?.data?.quotes || []).find((item) =>
          ['quoted', 'approval_pending', 'executing', 'pending'].includes(item.status),
        )

        if (!activeQuote) return

        setQuote(activeQuote)
        setTokenIn(activeQuote.tokenIn)
        setAmount(activeQuote.amountIn)
      })
      .catch((requestError) => {
        if (!controller.signal.aborted) {
          setError(getApiErrorMessage(requestError))
        }
      })

    return () => controller.abort()
  }, [])

  // Monitor approval and swap transaction status.
  useEffect(() => {
    if (
      !quote?.quoteId ||
      !['approval_pending', 'executing', 'pending'].includes(quote.status)
    ) {
      return undefined
    }

    let active = true

    async function refreshStatus() {
      try {
        const response = await textileFxApi.getStatus(quote.quoteId)

        if (!active) return

        setQuote((current) => ({
          ...response?.data,
          review: current?.review,
        }))
      } catch (requestError) {
        if (active) {
          setError(getApiErrorMessage(requestError))
        }
      }
    }

    refreshStatus()

    const intervalId = window.setInterval(refreshStatus, 4000)

    return () => {
      active = false
      window.clearInterval(intervalId)
    }
  }, [quote?.quoteId, quote?.status])

  // Check allowance after a firm quote is available.
  useEffect(() => {
    if (
      quote?.status !== 'quoted' ||
      !['confirmed', 'not_required'].includes(quote.approvalStatus)
    ) {
      return
    }

    let active = true

    textileFxApi.getAllowance(quote.quoteId)
      .then((response) => {
        if (active) {
          setAllowance(response?.data || null)
        }
      })
      .catch(() => {})

    return () => {
      active = false
    }
  }, [quote?.quoteId, quote?.status, quote?.approvalStatus])

  function resetQuoteState() {
    setPreview(null)
    setQuote(null)
    setAllowance(null)
    setApproval(null)
    setNotice('')
    setError('')
  }

  function applyMaxBalance() {
    if (!canUseMax) return

    setAmount(availableBalance)
    resetQuoteState()
  }

  function switchDirection() {
    setTokenIn((current) =>
      current === 'cNGN' ? 'USDT' : 'cNGN',
    )

    setAmount('')
    resetQuoteState()
  }

  async function getPreview() {
    if (!amountValid || busy) return

    setLoading('preview')
    setError('')
    setNotice('')
    setQuote(null)
    setAllowance(null)
    setApproval(null)

    try {
      const response = await textileFxApi.preview({
        tokenIn,
        tokenOut,
        amountIn: amount.trim(),
      })

      const result = response?.data

      if (!result?.status) {
        throw new Error('Textile returned an incomplete price preview.')
      }

      setPreview(result)

      if (result.status === 'no_quote') {
        setNotice(noQuoteMessage(result.reason))
      }
    } catch (requestError) {
      setError(getApiErrorMessage(requestError))
    } finally {
      setLoading('')
    }
  }

  async function requestQuote() {
    if (!amountValid || busy) return

    setLoading('quote')
    setError('')
    setNotice('')
    setQuote(null)
    setAllowance(null)
    setApproval(null)

    try {
      const response = await textileFxApi.requestQuote({
        tokenIn,
        tokenOut,
        amountIn: amount.trim(),
      })

      const result = response?.data

      if (result?.status === 'no_quote') {
        setPreview(result)
        setNotice(noQuoteMessage(result.reason))
        return
      }

      if (
        result?.status !== 'quoted' ||
        !result.quote?.quoteId ||
        !result.review
      ) {
        throw new Error('Textile returned an incomplete firm quote.')
      }

      setQuote({
        ...result.quote,
        review: result.review,
      })

      setPreview(null)

      setNotice(
        'Review the exact debit and receive amount. No transaction is sent until you approve it below.',
      )
    } catch (requestError) {
      setError(getApiErrorMessage(requestError))
    } finally {
      setLoading('')
    }
  }

  async function checkAllowance() {
    if (!quote || busy || quoteExpired) return

    setLoading('allowance')
    setError('')

    try {
      const response = await textileFxApi.getAllowance(quote.quoteId)

      setAllowance(response?.data || null)
      setApproval(null)
    } catch (requestError) {
      setError(getApiErrorMessage(requestError))
    } finally {
      setLoading('')
    }
  }

  async function prepareApproval() {
    if (!quote || busy || quoteExpired) return

    setLoading('prepare-approval')
    setError('')

    try {
      const response = await textileFxApi.prepareApproval(quote.quoteId)

      setApproval(response?.data || null)

      if (response?.data?.allowanceSufficient) {
        setAllowance(response.data)
      }
    } catch (requestError) {
      setError(getApiErrorMessage(requestError))
    } finally {
      setLoading('')
    }
  }

  async function confirmApproval(authorizationToken) {
    if (
      !quote ||
      !approval?.approvalStage ||
      busy ||
      quoteExpired
    ) {
      return
    }

    setLoading('approval')
    setError('')

    try {
      const response = await textileFxApi.executeApproval(
        quote.quoteId,
        approval.approvalStage,
        authorizationToken,
      )

      if (response?.data?.status === 'confirmed') {
        setNotice(
          approval.approvalStage === 'reset'
            ? 'Allowance reset confirmed. Prepare the exact approval next.'
            : 'Token approval confirmed. The swap still requires your separate confirmation.',
        )

        setApproval(null)

        const statusResponse = await textileFxApi.getStatus(quote.quoteId)

        setQuote((current) => ({
          ...statusResponse?.data,
          review: current?.review,
        }))

        const allowanceResponse = await textileFxApi.getAllowance(quote.quoteId)

        setAllowance(allowanceResponse?.data || null)
      } else {
        const statusResponse = await textileFxApi.getStatus(quote.quoteId)

        setQuote((current) => ({
          ...statusResponse?.data,
          review: current?.review,
        }))

        setNotice('Approval submitted. Waiting for Celo confirmation.')
      }
    } catch (requestError) {
      setError(getApiErrorMessage(requestError))
    } finally {
      setLoading('')
    }
  }

  async function confirmSwap(authorizationToken) {
    if (
      !quote ||
      !allowance?.allowanceSufficient ||
      busy ||
      quoteExpired
    ) {
      return
    }

    setLoading('swap')
    setError('')
    setNotice('')

    try {
      const response = await textileFxApi.executeSwap(
        quote.quoteId,
        authorizationToken,
      )

      const result = response?.data

      if (!result?.transactionHash) {
        throw new Error('The server did not return a swap transaction hash.')
      }

      setQuote((current) => ({
        ...current,
        status: result.status === 'confirmed' ? 'confirmed' : 'pending',
        transactionHash: result.transactionHash,
      }))

      setNotice(
        result.status === 'confirmed'
          ? 'Swap confirmed on Celo.'
          : 'Swap submitted. Waiting for Celo confirmation.',
      )
    } catch (requestError) {
      setError(getApiErrorMessage(requestError))
    } finally {
      setLoading('')
    }
  }

  return (
    <DashboardShell
      title="Textile FX"
      subtitle="Firm cNGN ↔ USDT quotes on Celo Mainnet."
    >
      <div className="textile-mode-bar">
        <span className="swap-network-badge">
          Celo Mainnet · 42220
        </span>

        <Link to="/swap">
          Uniswap CELO ↔ USDT <ArrowLeftRight size={15} />
        </Link>
      </div>

      <div className="swap-layout textile-layout">
        <section className="dashboard-card swap-card textile-card">
          <div className="swap-section-heading">
            <div>
              <h2>Exchange through Textile</h2>
              <p>Preview first, then request a 60-second firm quote.</p>
            </div>

            <span className="swap-network-badge">
              Celo Mainnet
            </span>
          </div>

          <div className="swap-token-panel">
            <div className="swap-token-heading">
              <span>You pay</span>

              <div className="textile-available-balance">
                <span>
                  {balanceLoading
                    ? 'Loading balance...'
                    : availableBalance !== null
                      ? `Available: ${displayAmount(availableBalance)} ${tokenIn}`
                      : balanceError
                        ? 'Balance unavailable'
                        : `No available ${tokenIn} balance`}
                </span>

                <button
                  type="button"
                  onClick={applyMaxBalance}
                  disabled={!canUseMax}
                  title="Use your maximum available balance"
                >
                  MAX
                </button>
              </div>
            </div>

            <div className="swap-token-row">
              <input
                type="text"
                inputMode="decimal"
                value={amount}
                onChange={(event) => {
                  setAmount(event.target.value)
                  resetQuoteState()
                }}
                placeholder="0.00"
                aria-label={`Amount in ${tokenIn}`}
                disabled={
                  busy ||
                  ['approval_pending', 'executing', 'pending'].includes(quoteStatus)
                }
              />

              <div className="swap-selected-token">
                <span className={`asset-token ${inputAsset.className}`}>
                  {inputAsset.icon}
                </span>

                <strong>{inputAsset.symbol}</strong>
              </div>
            </div>
          </div>

          <button
            type="button"
            className="swap-switch-button"
            onClick={switchDirection}
            aria-label={`Switch direction to ${tokenOut} for ${tokenIn}`}
            disabled={busy}
          >
            <ArrowLeftRight size={18} />
          </button>

          <div className="swap-token-panel swap-token-output">
            <div className="swap-token-heading">
              <span>You receive</span>
              <span>Estimated, not guaranteed</span>
            </div>

            <div className="swap-token-row">
              <strong className="swap-output-placeholder">
                {quoteReview?.buyAmount || preview?.buyAmount || '0.00'}
              </strong>

              <div className="swap-selected-token">
                <span className={`asset-token ${outputAsset.className}`}>
                  {outputAsset.icon}
                </span>

                <strong>{outputAsset.symbol}</strong>
              </div>
            </div>
          </div>

          <div className="textile-actions">
            <button
              type="button"
              className="swap-secondary-button"
              disabled={!amountValid || busy}
              onClick={getPreview}
            >
              {loading === 'preview'
                ? <><LoaderCircle size={17} /> Previewing…</>
                : 'Preview price'}
            </button>

            <button
              type="button"
              className="swap-submit-button"
              disabled={!amountValid || busy}
              onClick={requestQuote}
            >
              {loading === 'quote'
                ? <><LoaderCircle size={17} /> Requesting…</>
                : 'Request firm quote'}
            </button>
          </div>

          {notice && (
            <div className="textile-notice" role="status">
              {notice}
            </div>
          )}

          {error && (
            <div className="dashboard-error swap-error" role="alert">
              {error}
            </div>
          )}

          <p className="textile-footnote">
            The ZeekPay server uses your platform wallet for approvals and
            settlement. No transaction is sent from a preview.
          </p>
        </section>

        <aside className="dashboard-card swap-summary-card textile-summary-card">
          <div className="swap-summary-heading">
            <h2>{quote ? 'Firm quote review' : 'Quote details'}</h2>

            {quote && (
              <span
                className={
                  quoteStatus === 'confirmed'
                    ? 'swap-live-badge textile-confirmed'
                    : 'swap-live-badge'
                }
              >
                {quoteStatus}
              </span>
            )}
          </div>

          {quote && quoteReview ? (
            <div className="swap-summary-details">
              <div>
                <span>You pay</span>
                <strong>
                  {displayAmount(quoteReview.amountIn)} {quoteReview.tokenIn}
                </strong>
              </div>

              <div>
                <span>Network debit, including fee</span>
                <strong>
                  {displayAmount(quoteReview.takerPays)} {quoteReview.tokenIn}
                </strong>
              </div>

              <div>
                <span>You receive</span>
                <strong>
                  {displayAmount(quoteReview.buyAmount)} {quoteReview.tokenOut}
                </strong>
              </div>

              <div>
                <span>Protocol fee</span>
                <strong>
                  {quoteReview.feeAmount || displayAmount(quote.feeAmountRaw)} {quoteReview.tokenIn}
                </strong>
              </div>

              <div>
                <span>Settlement spender</span>
                <strong className="textile-address">
                  {quoteReview.spenderAddress || 'Textile Celo settlement'}
                </strong>
              </div>

              <div>
                <span>Accept before</span>
                <strong className={quoteExpired ? 'swap-expired' : ''}>
                  {displayExpiry(quoteReview.expiresAt)}
                </strong>
              </div>

              {hasTx && (
                <div className="textile-tx-row">
                  <span>Transaction</span>

                  <strong>
                    <a
                      href={`https://celoscan.io/tx/${quote.transactionHash}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      View on Celoscan
                    </a>
                  </strong>
                </div>
              )}

              {quoteStatus === 'confirmed' && (
                <div className="textile-success">
                  <Check size={18} /> Confirmed on Celo
                </div>
              )}

              {quoteStatus === 'pending' && (
                <div className="textile-pending">
                  <LoaderCircle size={18} />
                  Swap submitted. Waiting for Celo confirmation. This is not yet a completed swap.
                </div>
              )}

              {quoteStatus === 'failed' && (
                <div className="dashboard-error" role="alert">
                  {quote.failureReason || 'The swap transaction failed.'}
                </div>
              )}

              {quoteExpired && !hasTx && (
                <div className="dashboard-error" role="alert">
                  This quote expired. Request a new quote; the old transaction will not be sent.
                </div>
              )}

              {quoteStatus === 'quoted' && !quoteExpired && !allowance && (
                <button
                  type="button"
                  className="swap-secondary-button textile-full-button"
                  disabled={busy}
                  onClick={checkAllowance}
                >
                  {loading === 'allowance'
                    ? <><LoaderCircle size={17} /> Checking…</>
                    : 'Check balance and allowance'}
                </button>
              )}

              {quoteStatus === 'quoted' &&
                !quoteExpired &&
                allowance?.approvalRequired &&
                !approval && (
                  <button
                    type="button"
                    className="swap-submit-button textile-full-button"
                    disabled={busy}
                    onClick={prepareApproval}
                  >
                    {loading === 'prepare-approval'
                      ? <><LoaderCircle size={17} /> Preparing…</>
                      : 'Prepare token approval'}
                  </button>
                )}

              {quoteStatus === 'quoted' &&
                !quoteExpired &&
                approval?.approvalStage && (
                  <div className="textile-approval-preview">
                    <ShieldCheck size={18} />

                    <span>
                      {approval.approvalStage === 'reset'
                        ? 'Review zero-reset approval'
                        : `Review exact approval for ${displayAmount(quoteReview.takerPays)} ${tokenIn}`}
                    </span>

                    {approval.estimatedFeeCELO && (
                      <small>
                        Estimated network fee: {approval.estimatedFeeCELO} CELO
                      </small>
                    )}

                    <AgentPasswordPrompt
                      kind="textile-approval"
                      resourceId={quote.quoteId}
                      stage={approval.approvalStage}
                      actionLabel={
                        approval.approvalStage === 'reset'
                          ? 'Verify password and reset'
                          : 'Verify password and approve'
                      }
                      disabled={busy || quoteExpired}
                      onAuthorized={confirmApproval}
                    />
                  </div>
                )}

              {quoteStatus === 'quoted' &&
                allowance?.allowanceSufficient &&
                !quoteExpired && (
                  <div className="textile-allowance-ready">
                    <Check size={17} />
                    Allowance is ready. The swap still needs separate confirmation.

                    <AgentPasswordPrompt
                      kind="textile-execute"
                      resourceId={quote.quoteId}
                      actionLabel="Verify password and swap"
                      disabled={busy || quoteExpired}
                      onAuthorized={confirmSwap}
                    />
                  </div>
                )}

              {quoteStatus === 'approval_pending' && (
                <div className="textile-pending">
                  <LoaderCircle size={18} />
                  Waiting for approval confirmation before enabling the swap.
                </div>
              )}
            </div>
          ) : preview?.status === 'preview' ? (
            <div className="swap-summary-details">
              <div>
                <span>Indicative receive</span>
                <strong>
                  {preview.buyAmount} {tokenOut}
                </strong>
              </div>

              <div>
                <span>Available balance</span>
                <strong>
                  {preview.balance} {tokenIn}
                </strong>
              </div>

              <div className="textile-warning">
                <CircleAlert size={18} />
                Indicative only. Request a firm quote before approval.
              </div>
            </div>
          ) : (
            <div className="swap-empty-summary">
              <ArrowLeftRight size={24} />
              <strong>No firm quote yet</strong>
              <span>
                Preview a price or request a firm Textile RFQ.
              </span>
            </div>
          )}
        </aside>
      </div>
    </DashboardShell>
  )
}
