import { useEffect, useState } from 'react'
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, ShieldCheck } from 'lucide-react'
import { Link, Navigate, useParams } from 'react-router-dom'
import DashboardShell from '../components/DashboardShell.jsx'
import RecentTransactions from '../components/RecentTransactions.jsx'
import { getApiErrorMessage, portfolioApi } from '../services/api.js'

const ASSETS = {
  usdt: {
    key: 'usdt',
    symbol: 'USDT',
    name: 'Tether USD',
    icon: '$',
    iconClass: 'usdt',
    contractAddress: '0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e',
  },
  celo: {
    key: 'celo',
    symbol: 'CELO',
    name: 'Celo',
    icon: 'C',
    iconClass: 'celo',
  },
  ngn: {
    key: 'ngn',
    symbol: 'NGN',
    name: 'Nigerian Naira',
    icon: '₦',
    iconClass: 'ngn',
  },
}

const usdFormatter = new Intl.NumberFormat(undefined, {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

function formatUSD(value) {
  return typeof value === 'number' && Number.isFinite(value)
    ? usdFormatter.format(value)
    : 'Unavailable'
}

function getAssetAmount(asset, symbol) {
  if (asset?.available === false) return 'Not available'
  return typeof asset?.balance === 'string'
    ? `${asset.balance} ${symbol}`
    : 'Balance unavailable'
}

export default function AssetDetailPage() {
  const { asset: assetKey } = useParams()
  const [result, setResult] = useState({ key: '', portfolio: null, error: '' })
  const assetInfo = ASSETS[assetKey]
  const loading = result.key !== assetKey
  const portfolioData = loading ? null : result.portfolio
  const error = loading ? '' : result.error
  const asset = portfolioData?.assets?.[assetKey]

  useEffect(() => {
    const controller = new AbortController()
    portfolioApi
      .getSummary({ signal: controller.signal })
      .then((response) => {
        const portfolio = response?.data
        if (!portfolio?.assets?.[assetKey]) {
          throw new Error('The server did not return this asset in the portfolio summary.')
        }
        if (!controller.signal.aborted) {
          setResult({ key: assetKey, portfolio, error: '' })
        }
      })
      .catch((requestError) => {
        if (controller.signal.aborted) return
        const message = requestError?.response
          ? getApiErrorMessage(requestError)
          : requestError?.message || getApiErrorMessage(requestError)
        setResult({ key: assetKey, portfolio: null, error: message })
      })

    return () => controller.abort()
  }, [assetKey])

  if (!assetInfo) {
    return <Navigate to="/dashboard" replace />
  }

  const unavailable = asset?.available === false
  const estimatedValue = unavailable ? 'Not available' : formatUSD(asset?.usdValue)
  const balance = getAssetAmount(asset, assetInfo.symbol)

  return (
    <DashboardShell
      title={`${assetInfo.symbol} asset`}
      subtitle={`${assetInfo.name} wallet details and activity.`}
    >
      {error && <div className="dashboard-error" role="alert">{error}</div>}

      <div className="asset-detail-layout">
        <section className="dashboard-card asset-detail-card" aria-label={`${assetInfo.symbol} details`}>
          <header className="asset-detail-header">
            <div className={`asset-token asset-detail-token ${assetInfo.iconClass}`}>{assetInfo.icon}</div>
            <div className="asset-detail-name">
              <h2>{assetInfo.symbol}</h2>
              <span>{assetInfo.name}</span>
            </div>
            <span className={`asset-availability${unavailable ? ' unavailable' : ''}`}>
              {loading ? 'Loading' : unavailable ? 'Not available' : 'Available'}
            </span>
          </header>

          <div className="asset-detail-values">
            <div>
              <span>Actual balance</span>
              {loading ? (
                <span className="balance-skeleton asset-detail-skeleton" aria-label="Loading balance" />
              ) : (
                <strong>{balance}</strong>
              )}
            </div>
            <div>
              <span>Estimated USD value</span>
              {loading ? (
                <span className="balance-skeleton asset-detail-skeleton" aria-label="Loading estimated value" />
              ) : (
                <strong>{estimatedValue}</strong>
              )}
            </div>
            {assetKey === 'celo' && (
              <div>
                <span>Current CELO / USD price</span>
                {loading ? (
                  <span className="balance-skeleton asset-detail-skeleton" aria-label="Loading CELO price" />
                ) : (
                  <strong>{formatUSD(asset?.usdPrice)}</strong>
                )}
              </div>
            )}
          </div>

          {assetKey !== 'ngn' ? (
            <div className="asset-detail-actions">
              <Link className="quick-action primary" to="/send">
                <ArrowUpFromLine size={17} />
                <span>Send</span>
              </Link>
              <Link className="quick-action" to={`/receive?asset=${assetInfo.symbol}`}>
                <ArrowDownToLine size={17} />
                <span>Receive</span>
              </Link>
              <Link className="quick-action" to="/send?coming-soon=swap">
                <ArrowLeftRight size={17} />
                <span>Swap</span>
              </Link>
            </div>
          ) : (
            <div className="asset-detail-actions">
              <button className="quick-action" type="button" disabled>Send · Coming soon</button>
              <button className="quick-action" type="button" disabled>Receive · Coming soon</button>
              <button className="quick-action" type="button" disabled>Swap · Coming soon</button>
            </div>
          )}
        </section>

        <section className="dashboard-card asset-network-card">
          <div className="card-heading">
            <h2>Network and details</h2>
          </div>
          <div className="asset-network-detail">
            <ShieldCheck size={18} />
            <div><span>Network</span><strong>{assetKey === 'ngn' ? 'Not available' : 'Celo'}</strong></div>
          </div>
          {assetInfo.contractAddress ? (
            <div className="asset-contract">
              <span>Token contract address</span>
              <code>{assetInfo.contractAddress}</code>
            </div>
          ) : assetKey === 'celo' ? (
            <div className="asset-info-note">
              CELO is the native Celo asset and is also used to pay network gas fees.
            </div>
          ) : (
            <div className="asset-info-note">
              NGN wallet and receiving functionality are not implemented yet. Nigerian Naira deposits will be supported when the fiat integration is available.
            </div>
          )}
        </section>
      </div>

      {assetKey !== 'ngn' && (
        <RecentTransactions asset={assetInfo.symbol} title={`Recent ${assetInfo.symbol} transactions`} />
      )}
    </DashboardShell>
  )
}
