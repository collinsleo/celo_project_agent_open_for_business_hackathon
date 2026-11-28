import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowDownLeft,
  ArrowUpRight,
  Bell,
  Copy,
  RefreshCw,
  Eye,
  EyeOff,
  Grid3X3,
  Download,
  Send,
  ArrowLeftRight,
  ShieldCheck,
  ChevronDown,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import DashboardShell from '../components/DashboardShell.jsx'
import { useAuth } from '../hooks/useAuth.js'
import {
  getApiErrorMessage,
  portfolioApi,
  transactionApi,
  userApi,
} from '../services/api.js'

const PORTFOLIO_ASSETS = [
  { key: 'usdt', symbol: 'USDT', name: 'Tether USD', icon: '$', iconClass: 'usdt' },
  { key: 'celo', symbol: 'CELO', name: 'Celo', icon: 'C', iconClass: 'celo' },
  { key: 'ngn', symbol: 'NGN', name: 'Nigerian Naira', icon: '₦', iconClass: 'ngn' },
]

const usdFormatter = new Intl.NumberFormat(undefined, {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

function formatUSD(value) {
  return typeof value === 'number' && Number.isFinite(value)
    ? usdFormatter.format(value)
    : 'USD value unavailable'
}

function formatAddress(address) {
  if (!address || address.length < 12) return address || 'Unavailable'
  return `${address.slice(0, 7)}...${address.slice(-5)}`
}

function formatTransactionDate(value) {
  if (!value) return 'Date unavailable'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Date unavailable'
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
}

export default function DashboardPage() {
  const { user, wallet } = useAuth()
  const [profile, setProfile] = useState(user)
  const [transactions, setTransactions] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [portfolioData, setPortfolioData] = useState(null)
  const [portfolioLoading, setPortfolioLoading] = useState(true)
  const [portfolioRefreshing, setPortfolioRefreshing] = useState(false)
  const [portfolioError, setPortfolioError] = useState('')
  const [balanceVisible, setBalanceVisible] = useState(true)
  const [copied, setCopied] = useState(false)
  const portfolioRequestRef = useRef(null)
  const hasPortfolioRef = useRef(false)

  const refreshPortfolio = useCallback(() => {
    if (portfolioRequestRef.current) {
      return portfolioRequestRef.current.promise
    }

    const controller = new AbortController()
    const isInitialRequest = !hasPortfolioRef.current
    setPortfolioLoading(isInitialRequest)
    setPortfolioRefreshing(!isInitialRequest)
    setPortfolioError('')

    const request = portfolioApi
      .getSummary({ signal: controller.signal })
      .then((response) => {
        const nextPortfolio = response?.data
        const { portfolio, assets } = nextPortfolio || {}
        if (
          !portfolio ||
          typeof portfolio.totalValue !== 'number' ||
          !Number.isFinite(portfolio.totalValue) ||
          !assets?.usdt ||
          typeof assets.usdt.available !== 'boolean' ||
          !assets?.celo ||
          typeof assets.celo.available !== 'boolean' ||
          !assets?.ngn ||
          typeof assets.ngn.available !== 'boolean'
        ) {
          throw new Error('The server returned incomplete portfolio information.')
        }

        if (!controller.signal.aborted) {
          setPortfolioData(nextPortfolio)
          hasPortfolioRef.current = true
        }
        return nextPortfolio
      })
      .catch((requestError) => {
        if (!controller.signal.aborted) {
          const message = requestError?.response
            ? getApiErrorMessage(requestError)
            : requestError?.message || getApiErrorMessage(requestError)
          setPortfolioError(message)
        }
        return null
      })
      .finally(() => {
        if (portfolioRequestRef.current?.promise === request) {
          portfolioRequestRef.current = null
          setPortfolioLoading(false)
          setPortfolioRefreshing(false)
        }
      })

    portfolioRequestRef.current = { promise: request, controller }
    return request
  }, [])

  useEffect(() => {
    refreshPortfolio()
    const intervalId = window.setInterval(refreshPortfolio, 60000)

    return () => {
      window.clearInterval(intervalId)
      const activeRequest = portfolioRequestRef.current
      if (activeRequest) {
        portfolioRequestRef.current = null
        activeRequest.controller.abort()
      }
    }
  }, [refreshPortfolio])

  useEffect(() => {
    const controller = new AbortController()
    Promise.all([
      userApi.getMe({ signal: controller.signal }),
      transactionApi.getAll({ page: 1, limit: 5 }, { signal: controller.signal }),
    ])
      .then(([profileResponse, transactionResponse]) => {
        if (controller.signal.aborted) return
        setProfile(profileResponse?.data?.user || user)
        setTransactions(transactionResponse?.data?.transactions || [])
        setError('')
      })
      .catch((requestError) => {
        if (!controller.signal.aborted) setError(getApiErrorMessage(requestError))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })

    return () => controller.abort()
  }, [user])

  async function copyAddress() {
    const address = wallet?.address
    if (!address) return
    try {
      await navigator.clipboard.writeText(address)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
    }
  }

  const displayName = profile?.fullName?.trim().split(/\s+/)[0] || 'there'
  const avatarInitial = profile?.fullName?.trim()?.charAt(0)?.toUpperCase() || 'Z'

  return (
    <DashboardShell
      title={`Welcome back, ${displayName}`}
      subtitle="Your wallet is ready. Send, receive and manage your assets."
    >
      <div className="dashboard-header-actions" aria-label="Account actions">
        <button className="header-icon-button" type="button" aria-label="Notifications">
          <Bell size={19} />
          <span className="notification-dot" />
        </button>
        <div className="header-avatar" aria-label={profile?.fullName || 'User'}>
          {avatarInitial}
        </div>
      </div>

      {error && (
        <div className="dashboard-error" role="alert">
          {error}
        </div>
      )}
      {portfolioError && (
        <div className="dashboard-error balance-error" role="alert">
          <span>
            {portfolioData
              ? `Could not refresh portfolio. Showing the last loaded values. ${portfolioError}`
              : `Could not load your portfolio. ${portfolioError}`}
          </span>
          <button type="button" onClick={refreshPortfolio} disabled={portfolioRefreshing}>
            Try again
          </button>
        </div>
      )}

      <section className="balance-card" aria-label="Wallet balance">
        <div className="balance-copy">
          <div className="balance-label">
            <span>Estimated Portfolio Value</span>
            <button
              type="button"
              aria-label={balanceVisible ? 'Hide balance' : 'Show balance'}
              onClick={() => setBalanceVisible((visible) => !visible)}
            >
              {balanceVisible ? <Eye size={16} /> : <EyeOff size={16} />}
            </button>
            <button
              className="balance-refresh-button"
              type="button"
              aria-label="Refresh portfolio value"
              title="Refresh portfolio value"
              onClick={refreshPortfolio}
              disabled={portfolioLoading || portfolioRefreshing}
            >
              <RefreshCw className={portfolioRefreshing ? 'refresh-spinning' : ''} size={15} />
            </button>
          </div>
          {portfolioLoading ? (
            <span className="balance-skeleton balance-main-skeleton" aria-label="Loading portfolio value" />
          ) : (
            <>
              <strong>
                {balanceVisible
                  ? formatUSD(portfolioData?.portfolio.totalValue)
                  : '********'}
              </strong>
              <small>USD · Combined value of your available assets.</small>
            </>
          )}
          {portfolioRefreshing && <small className="balance-refreshing-label">Refreshing…</small>}
          {portfolioData?.portfolio.pricesStale && (
            <small className="portfolio-stale-label">Market prices may be outdated.</small>
          )}
        </div>
        <div className="balance-chart" aria-hidden="true">
          <svg viewBox="0 0 390 95" preserveAspectRatio="none">
            <path className="chart-area" d="M0 74 C35 64, 46 55, 72 61 C102 69, 112 48, 142 48 C169 48, 171 28, 201 35 C222 39, 232 59, 263 52 C292 45, 302 58, 326 47 C351 35, 365 29, 390 20 L390 95 L0 95 Z" />
            <path className="chart-line" d="M0 74 C35 64, 46 55, 72 61 C102 69, 112 48, 142 48 C169 48, 171 28, 201 35 C222 39, 232 59, 263 52 C292 45, 302 58, 326 47 C351 35, 365 29, 390 20" />
          </svg>
        </div>
        <div className="network-select">
          <span>Network</span>
          <button type="button" aria-label="Celo network">
            <i>C</i>
            Celo
            <ChevronDown size={14} />
          </button>
        </div>
      </section>

      <section className="quick-actions" aria-label="Quick actions">
        <Link className="quick-action primary" to="/send">
          <Send size={19} />
          <span>Send</span>
        </Link>
        <Link className="quick-action" to="/receive">
          <Download size={19} />
          <span>Receive</span>
        </Link>
        <Link className="quick-action" to="/send?coming-soon=swap">
          <ArrowLeftRight size={19} />
          <span>Swap</span>
        </Link>
        <button
          className="quick-action"
          type="button"
          onClick={() => window.alert('More wallet actions are coming soon.')}
        >
          <Grid3X3 size={19} />
          <span>More</span>
        </button>
      </section>

      <div className="dashboard-grid">
        <section className="dashboard-card assets-card">
          <div className="card-heading">
            <h2>Your Assets</h2>
            {portfolioRefreshing && (
              <span className="balance-refreshing-inline" role="status">
                <RefreshCw className="refresh-spinning" size={13} />
                Refreshing
              </span>
            )}
          </div>
          {PORTFOLIO_ASSETS.map((assetInfo) => {
            const asset = portfolioData?.assets[assetInfo.key]
            const unavailable = asset?.available === false
            const amount = unavailable
              ? 'Not available'
              : typeof asset?.balance === 'string'
                ? `${asset.balance} ${assetInfo.symbol}`
                : 'Balance unavailable'
            const usdValue = unavailable
              ? 'Coming soon'
              : typeof asset?.usdValue === 'number' && Number.isFinite(asset.usdValue)
                ? `Est. ${formatUSD(asset.usdValue)}`
                : 'USD value unavailable'

            return (
              <Link
                className="asset-row asset-row-link"
                key={assetInfo.key}
                to={`/assets/${assetInfo.key}`}
              >
                <div className={`asset-token ${assetInfo.iconClass}`}>{assetInfo.icon}</div>
                <div className="asset-name">
                  <strong>{assetInfo.symbol}</strong>
                  <span>{assetInfo.name}</span>
                </div>
                <div className={`asset-value${unavailable ? ' asset-unavailable' : ''}`}>
                  {portfolioLoading ? (
                    <span
                      className="balance-skeleton asset-balance-skeleton"
                      aria-label={`Loading ${assetInfo.symbol} balance`}
                    />
                  ) : (
                    <>
                      <strong>
                        {balanceVisible || unavailable
                          ? amount
                          : '********'}
                      </strong>
                      <span>
                        {unavailable
                          ? 'Not available'
                          : balanceVisible
                            ? `${usdValue} · Live balance`
                            : 'Hidden'}
                      </span>
                    </>
                  )}
                </div>
              </Link>
            )
          })}
        </section>

        <section className="dashboard-card address-card">
          <div className="card-heading">
            <h2>Wallet Address</h2>
            <button
              className="copy-icon-button"
              type="button"
              aria-label="Copy wallet address"
              onClick={copyAddress}
            >
              <Copy size={17} />
            </button>
          </div>
          <div className="address-row">
            <code>{formatAddress(wallet?.address)}</code>
            <button type="button" onClick={copyAddress}>
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <div className="secure-network">
            <ShieldCheck size={17} />
            <span>Secured on Celo</span>
          </div>
        </section>

        <section className="dashboard-card transactions-card">
          <div className="card-heading">
            <h2>Recent Transactions</h2>
            <Link className="text-link" to="/transactions">View all</Link>
          </div>
          {loading ? (
            <div className="transaction-skeletons" aria-label="Loading transactions">
              <span /><span /><span />
            </div>
          ) : transactions.length === 0 ? (
            <div className="empty-state compact">
              <ReceiptEmptyIcon />
              <strong>No transactions yet</strong>
              <span>Your wallet activity will appear here.</span>
            </div>
          ) : (
            <div className="transaction-list">
              {transactions.map((transaction) => {
                const incoming = transaction.direction === 'incoming'
                return (
                  <div className="transaction-row" key={transaction._id || transaction.eventId || transaction.transactionHash}>
                    <div className={`transaction-direction ${incoming ? 'incoming' : 'outgoing'}`}>
                      {incoming ? <ArrowDownLeft size={18} /> : <ArrowUpRight size={18} />}
                    </div>
                    <div className="transaction-party">
                      <strong>{incoming ? `Received ${transaction.asset}` : `Sent ${transaction.asset}`}</strong>
                      <span>{incoming ? 'From' : 'To'} {formatAddress(incoming ? transaction.from : transaction.to)}</span>
                    </div>
                    <div className="transaction-amount">
                      <strong>{incoming ? '+' : '-'}{transaction.amount} {transaction.asset}</strong>
                      <span>{formatTransactionDate(transaction.blockTimestamp || transaction.createdAt)}</span>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>

        <aside className="agent-help-card">
          <div className="agent-orbit">AI</div>
          <strong>Need help with payments?</strong>
          <span>Ask ZeekPay Agent</span>
          <Link to="/agent">Chat Now <ArrowUpRight size={15} /></Link>
        </aside>
      </div>
    </DashboardShell>
  )
}

function ReceiptEmptyIcon() {
  return (
    <div className="empty-icon" aria-hidden="true">
      <ReceiptTextIcon />
    </div>
  )
}

function ReceiptTextIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3Z" />
      <path d="M9 8h6M9 12h6" />
    </svg>
  )
}
