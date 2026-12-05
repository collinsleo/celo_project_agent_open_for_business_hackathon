import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import AgentPasswordPrompt from '../components/AgentPasswordPrompt.jsx'
import {
  ArrowLeft,
  ArrowLeftRight,
  Check,
  CircleAlert,
  LoaderCircle,
  ShieldCheck,
  X,
} from 'lucide-react'
import DashboardShell from '../components/DashboardShell.jsx'
import {
  getApiErrorMessage,
  portfolioApi,
  swapApi,
} from '../services/api.js'

const ASSETS = {
  CELO: {
    symbol: 'CELO',
    name: 'Celo',
    icon: 'C',
    iconClass: 'celo',
    decimals: 18,
  },
  USDT: {
    symbol: 'USDT',
    name: 'Tether USD',
    icon: '$',
    iconClass: 'usdt',
    decimals: 6,
  },
}

const SLIPPAGE_OPTIONS = [
  { label: '0.1%', value: 10 },
  { label: '0.5%', value: 50 },
  { label: '1%', value: 100 },
]

function parseDecimalToRaw(value, decimals) {
  if (typeof value !== 'string') return null
  const normalized = value.trim()
  if (!/^\d+(?:\.\d+)?$/.test(normalized)) return null

  const [whole, fraction = ''] = normalized.split('.')
  if (fraction.length > decimals) return null

  try {
    const rawWhole = BigInt(whole || '0')
    const rawFraction = fraction
      ? BigInt(fraction.padEnd(decimals, '0'))
      : 0n
    return rawWhole * (10n ** BigInt(decimals)) + rawFraction
  } catch {
    return null
  }
}

function formatRawAmount(value, decimals, maximumFractionDigits = decimals) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return '—'

  try {
    const raw = BigInt(value)
    const divisor = 10n ** BigInt(decimals)
    const whole = raw / divisor
    const fraction = (raw % divisor).toString().padStart(decimals, '0')
    const visibleFraction = fraction
      .slice(0, maximumFractionDigits)
      .replace(/0+$/, '')

    return visibleFraction
      ? `${whole.toString()}.${visibleFraction}`
      : whole.toString()
  } catch {
    return '—'
  }
}

function formatHumanAmount(value) {
  if (typeof value !== 'string') return '—'
  const [whole, fraction = ''] = value.trim().split('.')
  const fractionText = fraction.replace(/0+$/, '')
  return fractionText ? `${whole}.${fractionText}` : whole
}

function formatExpiry(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString()
}

function calculateExchangeRate(amountIn, estimatedAmountOut, tokenIn, tokenOut) {
  const inputRaw = parseDecimalToRaw(amountIn, ASSETS[tokenIn]?.decimals)
  const outputRaw = parseDecimalToRaw(estimatedAmountOut, ASSETS[tokenOut]?.decimals)
  if (inputRaw === null || outputRaw === null || inputRaw <= 0n || outputRaw <= 0n) {
    return null
  }

  const inputDecimals = ASSETS[tokenIn].decimals
  const outputDecimals = ASSETS[tokenOut].decimals
  const scaled =
    (outputRaw *
      (10n ** BigInt(inputDecimals)) *
      1_000_000n) /
    (inputRaw * (10n ** BigInt(outputDecimals)))
  const whole = scaled / 1_000_000n
  const fraction = (scaled % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '')
  return fraction ? `${whole}.${fraction}` : whole.toString()
}

export default function SwapPage() {
  const [tokenIn, setTokenIn] = useState('CELO')
  const [amount, setAmount] = useState('')
  const [slippageBps, setSlippageBps] = useState(50)
  const [portfolio, setPortfolio] = useState(null)
  const [portfolioLoading, setPortfolioLoading] = useState(true)
  const [portfolioError, setPortfolioError] = useState('')
  const [quoteLoading, setQuoteLoading] = useState(false)
  const [allowanceLoading, setAllowanceLoading] = useState(false)
  const [approvalLoading, setApprovalLoading] = useState(false)
  const [executionLoading, setExecutionLoading] = useState(false)
  const [quote, setQuote] = useState(null)
  const [allowance, setAllowance] = useState(null)
  const [approval, setApproval] = useState(null)
  const [reviewOpen, setReviewOpen] = useState(false)
  const [error, setError] = useState('')
  const [now, setNow] = useState(() => Date.now())

  const tokenOut = tokenIn === 'CELO' ? 'USDT' : 'CELO'

  useEffect(() => {
    const controller = new AbortController()

    async function loadPortfolio() {
      setPortfolioLoading(true)
      setPortfolioError('')
      try {
        const response = await portfolioApi.getSummary({ signal: controller.signal })
        if (!controller.signal.aborted) setPortfolio(response?.data || null)
      } catch (requestError) {
        if (!controller.signal.aborted) {
          setPortfolioError(getApiErrorMessage(requestError))
        }
      } finally {
        if (!controller.signal.aborted) setPortfolioLoading(false)
      }
    }

    loadPortfolio()
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (!quote?.review?.expiresAt) return undefined

    const intervalId = window.setInterval(() => {
      setNow(Date.now())
    }, 1000)

    return () => window.clearInterval(intervalId)
  }, [quote?.review?.expiresAt])

  useEffect(() => {
    if (!allowance?.transactionHash || !quote) return undefined
    if (allowance.swapStatus === 'confirmed' || allowance.swapStatus === 'failed') {
      return undefined
    }

    const swapId = quote.swap.id || quote.swap._id
    const controller = new AbortController()

    async function pollStatus() {
      try {
        const response = await swapApi.getStatus(swapId)
        if (controller.signal.aborted) return
        const swapStatus = response?.data
        if (!swapStatus?.status) return

        setAllowance((current) => ({
          ...(current || {}),
          swapStatus: swapStatus.status,
          transactionHash: swapStatus.transactionHash || current?.transactionHash,
          confirmedAt: swapStatus.confirmedAt,
          failureReason: swapStatus.failureReason,
        }))

        if (swapStatus.status === 'confirmed') {
          portfolioApi
            .getSummary({ signal: controller.signal })
            .then((portfolioResponse) => {
              if (!controller.signal.aborted) {
                setPortfolio(portfolioResponse?.data || null)
              }
            })
            .catch(() => {})
        }
        if (swapStatus.status === 'prepared' && swapStatus.approvalStatus === 'confirmed') {
          swapApi.getAllowance(swapId)
            .then((allowanceResponse) => setAllowance(allowanceResponse?.data || null))
            .catch(() => {})
          setApproval(null)
        }
        if (swapStatus.approvalResetStatus === 'confirmed') {
          swapApi.getAllowance(swapId)
            .then((allowanceResponse) => {
              setAllowance(allowanceResponse?.data || null)
              setApproval(null)
            })
            .catch(() => {})
        }
      } catch (requestError) {
        if (!controller.signal.aborted) {
          setError(getApiErrorMessage(requestError))
        }
      }
    }

    pollStatus()
    const intervalId = window.setInterval(pollStatus, 5000)
    return () => {
      window.clearInterval(intervalId)
      controller.abort()
    }
  }, [allowance?.transactionHash, allowance?.swapStatus, quote])

  const inputAsset = ASSETS[tokenIn]
  const outputAsset = ASSETS[tokenOut]
  const inputBalance = portfolio?.assets?.[tokenIn.toLowerCase()]?.balance
  const inputBalanceRaw = useMemo(
    () => typeof inputBalance === 'string'
      ? parseDecimalToRaw(inputBalance, inputAsset.decimals)
      : null,
    [inputBalance, inputAsset.decimals],
  )
  const amountRaw = useMemo(
    () => parseDecimalToRaw(amount, inputAsset.decimals),
    [amount, inputAsset.decimals],
  )

  const amountValid =
    amountRaw !== null &&
    amountRaw > 0n &&
    inputBalanceRaw !== null &&
    amountRaw <= inputBalanceRaw

  let amountError = ''
  if (amount !== '' && amountRaw === null) {
    amountError = `Enter a valid amount with no more than ${inputAsset.decimals} decimal places for ${tokenIn}.`
  } else if (amount !== '' && amountRaw !== null && amountRaw <= 0n) {
    amountError = 'Amount must be greater than zero.'
  } else if (amount !== '' && inputBalanceRaw !== null && amountRaw > inputBalanceRaw) {
    amountError = `Amount exceeds your ${tokenIn} balance.`
  }

  const getQuoteEnabled =
    amountValid &&
    !quoteLoading &&
    !portfolioLoading &&
    typeof slippageBps === 'number'

  function switchTokens() {
    setTokenIn((current) => (current === 'CELO' ? 'USDT' : 'CELO'))
    setAmount('')
    setQuote(null)
    setAllowance(null)
    setApproval(null)
    setReviewOpen(false)
    setError('')
  }

  function setMaximumAmount() {
    if (typeof inputBalance === 'string') {
      setAmount(inputBalance)
      setError('')
    }
  }

  async function getQuote() {
    if (!getQuoteEnabled) return

    setQuoteLoading(true)
    setError('')
    setQuote(null)
    setAllowance(null)
    setApproval(null)
    setReviewOpen(false)

    try {
      const response = await swapApi.prepare({
        tokenIn,
        tokenOut,
        amountIn: amount.trim(),
        slippageBps,
      })
      const result = response?.data
      if (!result?.swap?.id && !result?.swap?._id) {
        throw new Error('The server returned an incomplete prepared swap.')
      }
      if (!result?.review) {
        throw new Error('The server returned no swap quote review.')
      }
      setQuote(result)
      setReviewOpen(true)
    } catch (requestError) {
      setError(
        requestError?.response
          ? getApiErrorMessage(requestError)
          : requestError?.message || getApiErrorMessage(requestError),
      )
    } finally {
      setQuoteLoading(false)
    }
  }

  async function checkAllowance() {
    if (!quote) return
    const swapId = quote.swap.id || quote.swap._id

    setAllowanceLoading(true)
    setError('')

    try {
      const response = await swapApi.getAllowance(swapId)
      setAllowance(response?.data || null)
    } catch (requestError) {
      setError(getApiErrorMessage(requestError))
    } finally {
      setAllowanceLoading(false)
    }
  }

  async function prepareApproval() {
    if (!quote) return
    const swapId = quote.swap.id || quote.swap._id

    setApprovalLoading(true)
    setError('')

    try {
      const response = await swapApi.prepareApproval(swapId)
      setApproval(response?.data || null)
    } catch (requestError) {
      setError(getApiErrorMessage(requestError))
    } finally {
      setApprovalLoading(false)
    }
  }

  async function executeApproval(authorizationToken) {
    if (!quote || !approval || approvalLoading) return
    const swapId = quote.swap.id || quote.swap._id

    setApprovalLoading(true)
    setError('')

    try {
      const response = await swapApi.executeApproval(swapId, approval.approvalStage, authorizationToken)
      const result = response?.data
      if (!result?.transactionHash) {
        throw new Error('The server did not return a real approval transaction hash.')
      }
      setApproval(result)
      setAllowance((current) => ({
        ...(current || {}),
        swapStatus: 'approval_pending',
        transactionHash: result.transactionHash,
      }))
    } catch (requestError) {
      setError(getApiErrorMessage(requestError))
    } finally {
      setApprovalLoading(false)
    }
  }

  async function executeSwap(authorizationToken) {
    if (!quote || executionLoading) return
    const swapId = quote.swap.id || quote.swap._id
    if (!allowance?.allowanceSufficient || quoteExpired) return

    setExecutionLoading(true)
    setError('')

    try {
      const response = await swapApi.execute(swapId, authorizationToken)
      const result = response?.data
      if (!result?.transactionHash) {
        throw new Error('The server did not return a real swap transaction hash.')
      }
      setAllowance((current) => ({
        ...(current || {}),
        swapStatus: 'pending',
        transactionHash: result.transactionHash,
      }))
    } catch (requestError) {
      setError(getApiErrorMessage(requestError))
    } finally {
      setExecutionLoading(false)
    }
  }

  const exchangeRate = quote
    ? calculateExchangeRate(
        quote.review.amountIn,
        quote.review.estimatedAmountOut,
        quote.review.tokenIn,
        quote.review.tokenOut,
      )
    : null

  const quoteExpired = quote?.review?.expiresAt
    ? new Date(quote.review.expiresAt).getTime() <= now
    : false

  return (
    <DashboardShell
      title="Swap"
      subtitle="Prepare a Celo Mainnet token swap for review."
    >
      <div className="swap-layout">
        <Link className="textile-mode-link" to="/textile-fx">
          Textile FX: cNGN ↔ USDT
        </Link>
        <section className="dashboard-card swap-card">
          <div className="swap-section-heading">
            <div>
              <h2>Exchange assets</h2>
              <p>Live CELO and USDT balances</p>
            </div>
            <span className="swap-network-badge">Celo Mainnet</span>
          </div>

          {portfolioError && (
            <div className="dashboard-error" role="alert">
              {portfolioError}
            </div>
          )}

          <div className="swap-token-panel">
            <div className="swap-token-heading">
              <span>You pay</span>
              <span>
                Available:{' '}
                {portfolioLoading
                  ? 'Loading…'
                  : typeof inputBalance === 'string'
                    ? `${inputBalance} ${tokenIn}`
                    : '—'}
              </span>
            </div>
            <div className="swap-token-row">
              <input
                type="text"
                inputMode="decimal"
                value={amount}
                onChange={(event) => {
                  setAmount(event.target.value)
                  setQuote(null)
                  setAllowance(null)
                  setApproval(null)
                  setError('')
                }}
                placeholder="0.00"
                aria-label={`Amount in ${tokenIn}`}
              />
              <div className="swap-selected-token">
                <span className={`asset-token ${inputAsset.iconClass}`}>
                  {inputAsset.icon}
                </span>
                <strong>{inputAsset.symbol}</strong>
              </div>
              {typeof inputBalance === 'string' && (
                <button type="button" className="swap-max-button" onClick={setMaximumAmount}>
                  MAX
                </button>
              )}
            </div>
            {amountError && (
              <p className="field-error swap-field-error" role="alert">
                {amountError}
              </p>
            )}
          </div>

          <button
            type="button"
            className="swap-switch-button"
            onClick={switchTokens}
            aria-label={`Switch to ${outputAsset.symbol} to ${inputAsset.symbol}`}
          >
            <ArrowLeftRight size={18} />
          </button>

          <div className="swap-token-panel swap-token-output">
            <div className="swap-token-heading">
              <span>You receive</span>
              <span>
                Available:{' '}
                {portfolioLoading
                  ? 'Loading…'
                  : typeof portfolio?.assets?.[tokenOut.toLowerCase()]?.balance === 'string'
                    ? `${portfolio.assets[tokenOut.toLowerCase()].balance} ${tokenOut}`
                    : '—'}
              </span>
            </div>
            <div className="swap-token-row">
              <strong className="swap-output-placeholder">
                {quote?.review?.estimatedAmountOut
                  ? formatHumanAmount(quote.review.estimatedAmountOut)
                  : '0.00'}
              </strong>
              <div className="swap-selected-token">
                <span className={`asset-token ${outputAsset.iconClass}`}>
                  {outputAsset.icon}
                </span>
                <strong>{outputAsset.symbol}</strong>
              </div>
            </div>
          </div>

          <div className="swap-slippage">
            <span>Slippage tolerance</span>
            <div role="radiogroup" aria-label="Slippage tolerance">
              {SLIPPAGE_OPTIONS.map((option) => (
                <button
                  type="button"
                  key={option.value}
                  role="radio"
                  aria-checked={slippageBps === option.value}
                  className={slippageBps === option.value ? 'active' : ''}
                  onClick={() => {
                    setSlippageBps(option.value)
                    setQuote(null)
                    setAllowance(null)
                    setApproval(null)
                  }}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          {error && (
            <div className="dashboard-error swap-error" role="alert">
              {error}
            </div>
          )}

          <button
            type="button"
            className="swap-submit-button"
            disabled={!getQuoteEnabled}
            onClick={getQuote}
          >
            {quoteLoading ? (
              <>
                <LoaderCircle size={18} /> Getting quote…
              </>
            ) : (
              'Get quote'
            )}
          </button>
        </section>

        <aside className="dashboard-card swap-summary-card">
          <div className="swap-summary-heading">
            <h2>Quote summary</h2>
            {quote && <span className="swap-live-badge">Live quote</span>}
          </div>

          {quote ? (
            <div className="swap-summary-details">
              <div>
                <span>Estimated output</span>
                <strong>
                  {formatHumanAmount(quote.review.estimatedAmountOut)} {tokenOut}
                </strong>
              </div>
              <div>
                <span>Minimum received</span>
                <strong>
                  {formatHumanAmount(quote.review.minAmountOut)} {tokenOut}
                </strong>
              </div>
              <div>
                <span>Exchange rate</span>
                <strong>
                  {exchangeRate
                    ? `1 ${tokenIn} ≈ ${exchangeRate} ${tokenOut}`
                    : '—'}
                </strong>
              </div>
              <div>
                <span>Slippage</span>
                <strong>{(slippageBps / 100).toFixed(1)}%</strong>
              </div>
              <div>
                <span>Pool fee tier</span>
                <strong>{quote.review.feeTier / 10000}%</strong>
              </div>
              <div>
                <span>Quote expires</span>
                <strong className={quoteExpired ? 'swap-expired' : ''}>
                  {formatExpiry(quote.review.expiresAt)}
                </strong>
              </div>
            </div>
          ) : (
            <div className="swap-empty-summary">
              <ArrowLeftRight size={24} />
              <strong>No quote yet</strong>
              <span>Enter an amount and get a live quote.</span>
            </div>
          )}
        </aside>
      </div>

      {reviewOpen && quote && (
        <div
          className="transfer-overlay"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setReviewOpen(false)
          }}
        >
          <section
            className="transfer-review-sheet swap-review-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="swap-review-title"
          >
            <button
              type="button"
              className="transfer-sheet-close"
              aria-label="Close swap review"
              onClick={() => setReviewOpen(false)}
            >
              <X size={19} />
            </button>

            <span className="transfer-review-kicker">Review swap</span>
            <h2 id="swap-review-title">Confirm quote</h2>

            <div className="swap-review-route">
              <div>
                <span className={`asset-token ${inputAsset.iconClass}`}>{inputAsset.icon}</span>
                <strong>{formatHumanAmount(quote.review.amountIn)} {tokenIn}</strong>
                <small>You pay</small>
              </div>
              <ArrowLeftRight size={19} />
              <div>
                <span className={`asset-token ${outputAsset.iconClass}`}>{outputAsset.icon}</span>
                <strong>{formatHumanAmount(quote.review.estimatedAmountOut)} {tokenOut}</strong>
                <small>You receive</small>
              </div>
            </div>

            <div className="transfer-review-details">
              <div>
                <span>Minimum received</span>
                <strong>{formatHumanAmount(quote.review.minAmountOut)} {tokenOut}</strong>
              </div>
              <div>
                <span>Exchange rate</span>
                <strong>
                  {exchangeRate
                    ? `1 ${tokenIn} ≈ ${exchangeRate} ${tokenOut}`
                    : '—'}
                </strong>
              </div>
              <div>
                <span>Slippage tolerance</span>
                <strong>{(quote.review.slippageBps / 100).toFixed(2)}%</strong>
              </div>
              <div>
                <span>Network</span>
                <strong>Celo Mainnet</strong>
              </div>
              <div>
                <span>Quote expiry</span>
                <strong>{formatExpiry(quote.review.expiresAt)}</strong>
              </div>
              <div>
                <span>Execution gas fee</span>
                <strong>Calculated after approval transaction preparation</strong>
              </div>
            </div>

            {quoteExpired && (
              <div className="dashboard-error swap-error" role="alert">
                This quote has expired. Close this review and get a fresh quote.
              </div>
            )}

            {allowance && (
              <div className={`swap-allowance-state ${allowance.approvalRequired ? 'required' : 'sufficient'}`}>
                {allowance.approvalRequired
                  ? <CircleAlert size={18} />
                  : <Check size={18} />}
                <div>
                  <strong>
                    {allowance.approvalRequired
                      ? 'Token approval required'
                      : 'Allowance sufficient'}
                  </strong>
                  <span>
                    Required: {formatRawAmount(
                      allowance.requiredAllowanceRaw,
                      inputAsset.decimals,
                      inputAsset.decimals,
                    )} {tokenIn}
                  </span>
                </div>
              </div>
            )}

            {allowance?.transactionHash && (
              <div className={`swap-allowance-state ${
                allowance.swapStatus === 'confirmed'
                  ? 'sufficient'
                  : allowance.swapStatus === 'failed'
                    ? 'required'
                    : ''
              }`}>
                {allowance.swapStatus === 'confirmed'
                  ? <Check size={18} />
                  : <LoaderCircle size={18} />}
                <div>
                  <strong>
                    {allowance.swapStatus === 'confirmed'
                      ? 'Swap confirmed'
                      : allowance.swapStatus === 'failed'
                        ? 'Swap failed'
                        : allowance.swapStatus === 'approval_pending'
                          ? 'Approval pending confirmation'
                          : 'Swap pending confirmation'}
                  </strong>
                  {allowance.swapStatus === 'failed' && allowance.failureReason && (
                    <span>{allowance.failureReason}</span>
                  )}
                  <span>
                    <a
                      href={`https://celoscan.io/tx/${allowance.transactionHash}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      View transaction
                    </a>
                  </span>
                </div>
              </div>
            )}

            {approval && (
              <>
                <div className="swap-approval-preview">
                  <ShieldCheck size={18} />
                  <div>
                    <strong>
                      {approval.approvalStage === 'reset'
                        ? 'Zero-reset approval prepared'
                        : 'Exact approval prepared'}
                    </strong>
                    <span>
                      Approval amount: {formatRawAmount(
                        approval.approvalAmountRaw,
                        inputAsset.decimals,
                        inputAsset.decimals,
                      )} {tokenIn}
                    </span>
                    {approval.approvalRequired && (
                      <span>
                        Estimated fee: {approval.estimatedFeeCELO} CELO
                      </span>
                    )}
                  </div>
                </div>
                {approval.approvalRequired && !approval.transactionHash && (
                  <AgentPasswordPrompt
                    kind="swap-approval"
                    resourceId={quote.swap.id || quote.swap._id}
                    stage={approval.approvalStage}
                    actionLabel={approval.approvalStage === 'reset' ? 'Verify password and reset' : 'Verify password and approve'}
                    disabled={approvalLoading || quoteExpired}
                    onAuthorized={executeApproval}
                  />
                )}
              </>
            )}

            {error && (
              <div className="dashboard-error swap-error" role="alert">
                {error}
              </div>
            )}

            <div className="swap-review-actions">
              <button type="button" onClick={() => setReviewOpen(false)}>
                <ArrowLeft size={17} /> Back
              </button>
              {!allowance && (
                <button
                  type="button"
                  className="confirm"
                  disabled={allowanceLoading || quoteExpired}
                  onClick={checkAllowance}
                >
                  {allowanceLoading ? (
                    <><LoaderCircle size={17} /> Checking…</>
                  ) : (
                    'Check allowance'
                  )}
                </button>
              )}
              {allowance?.approvalRequired && !approval && (
                <button
                  type="button"
                  className="confirm"
                  disabled={approvalLoading || quoteExpired}
                  onClick={prepareApproval}
                >
                  {approvalLoading ? (
                    <><LoaderCircle size={17} /> Preparing…</>
                  ) : (
                    'Prepare approval'
                  )}
                </button>
              )}
              {allowance?.allowanceSufficient &&
                !allowance?.transactionHash &&
                !['executing', 'pending', 'approval_pending'].includes(allowance?.swapStatus) &&
                !quoteExpired && (
                  <span className="swap-review-ready">Swap ready for password verification below.</span>
                )}
            </div>
            {allowance?.allowanceSufficient &&
              !allowance?.transactionHash &&
              !['executing', 'pending', 'approval_pending'].includes(allowance?.swapStatus) &&
              !quoteExpired && (
                <AgentPasswordPrompt
                  kind="swap-execute"
                  resourceId={quote.swap.id || quote.swap._id}
                  actionLabel="Verify password and swap"
                  disabled={executionLoading}
                  onAuthorized={executeSwap}
                />
              )}
          </section>
        </div>
      )}
    </DashboardShell>
  )
}
