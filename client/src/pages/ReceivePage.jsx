import { useEffect, useState } from 'react'
import { Copy, Share2, ShieldCheck, TriangleAlert } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { useSearchParams } from 'react-router-dom'
import DashboardShell from '../components/DashboardShell.jsx'
import RecentTransactions from '../components/RecentTransactions.jsx'
import { getApiErrorMessage, portfolioApi, walletApi } from '../services/api.js'

const RECEIVABLE_ASSETS = ['USDT', 'CELO', 'NGN']

function getSelectedAsset(searchParams) {
  const asset = searchParams.get('asset')?.toUpperCase()
  return RECEIVABLE_ASSETS.includes(asset) ? asset : 'USDT'
}

export default function ReceivePage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const selectedAsset = getSelectedAsset(searchParams)
  const [walletResult, setWalletResult] = useState({
    asset: '',
    address: '',
    error: '',
  })
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState('')
  const [shareError, setShareError] = useState('')
  const [portfolio, setPortfolio] = useState(null)
  const [priceLoading, setPriceLoading] = useState(true)
  const walletLoading = selectedAsset !== 'NGN' && walletResult.asset !== selectedAsset
  const activeWallet = walletResult.asset === selectedAsset ? walletResult : null
  const address = selectedAsset === 'NGN' ? '' : activeWallet?.address || ''
  const walletError = activeWallet?.error || ''
  const shareSupported =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  useEffect(() => {
    if (selectedAsset === 'NGN') return undefined

    const controller = new AbortController()
    walletApi
      .getMine({ signal: controller.signal })
      .then((response) => {
        const walletAddress = response?.data?.wallet?.address
        if (typeof walletAddress !== 'string' || !walletAddress) {
          throw new Error('No Celo wallet address is available for this account.')
        }
        if (!controller.signal.aborted) {
          setWalletResult({
            asset: selectedAsset,
            address: walletAddress,
            error: '',
          })
        }
      })
      .catch((requestError) => {
        if (controller.signal.aborted) return
        const message = requestError?.response
          ? getApiErrorMessage(requestError)
          : requestError?.message || getApiErrorMessage(requestError)
        setWalletResult({ asset: selectedAsset, address: '', error: message })
      })

    return () => controller.abort()
  }, [selectedAsset])

  useEffect(() => {
    if (selectedAsset === 'NGN') return undefined

    const controller = new AbortController()
    portfolioApi
      .getSummary({ signal: controller.signal })
      .then((response) => {
        if (!controller.signal.aborted) setPortfolio(response?.data || null)
      })
      .catch(() => {
        if (!controller.signal.aborted) setPortfolio(null)
      })
      .finally(() => {
        if (!controller.signal.aborted) setPriceLoading(false)
      })

    return () => controller.abort()
  }, [selectedAsset])

  async function copyAddress() {
    if (!address) return
    setCopyError('')
    try {
      await navigator.clipboard.writeText(address)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
      setCopyError('Could not copy the address. Please select and copy it manually.')
    }
  }

  async function shareAddress() {
    if (!address || !shareSupported) return
    setShareError('')
    try {
      await navigator.share({
        title: `Receive ${selectedAsset} on Celo`,
        text: `Send ${selectedAsset} using the Celo network to this address: ${address}`,
      })
    } catch (error) {
      if (error?.name !== 'AbortError') {
        setShareError('Could not share the address. You can copy it instead.')
      }
    }
  }

  function selectAsset(asset) {
    setCopied(false)
    setCopyError('')
    setShareError('')
    setSearchParams({ asset })
  }

  return (
    <DashboardShell
      title="Receive"
      subtitle="Choose an asset and share the right destination details."
    >
      <section className="receive-asset-selector" aria-label="Select asset to receive">
        {RECEIVABLE_ASSETS.map((asset) => (
          <button
            className={selectedAsset === asset ? 'active' : ''}
            key={asset}
            type="button"
            aria-pressed={selectedAsset === asset}
            onClick={() => selectAsset(asset)}
          >
            {asset}
          </button>
        ))}
      </section>

      {selectedAsset === 'NGN' ? (
        <section className="dashboard-card ngn-receive-state">
          <div className="asset-token ngn ngn-receive-icon">₦</div>
          <span className="asset-availability unavailable">Coming soon</span>
          <h2>NGN receiving is not available yet</h2>
          <p>
            Nigerian Naira deposits will be supported when the fiat integration
            is available. No NGN wallet address is available yet.
          </p>
        </section>
      ) : (
        <>
          <section className="dashboard-card receive-card receive-wallet-card">
            <div className="receive-selected-asset">
              <span className={`asset-token ${selectedAsset.toLowerCase()}`}>
                {selectedAsset === 'USDT' ? '$' : 'C'}
              </span>
              <div>
                <strong>Receive {selectedAsset}</strong>
                <span>{selectedAsset === 'USDT' ? 'Tether USD' : 'Celo'}</span>
                  <span className="receive-market-price">
                    {priceLoading
                      ? 'Loading market price…'
                      : typeof portfolio?.assets?.[selectedAsset.toLowerCase()]?.usdPrice === 'number'
                        ? `$${portfolio.assets[selectedAsset.toLowerCase()].usdPrice.toFixed(6)} USD`
                        : '—'}
                    {portfolio?.portfolio?.pricesStale ? ' · stale' : ''}
                  </span>
              </div>
            </div>
            {walletError && <div className="dashboard-error" role="alert">{walletError}</div>}
            {walletLoading ? (
              <div className="receive-loading">
                <span className="balance-skeleton receive-address-skeleton" />
                <span className="balance-skeleton receive-qr-skeleton" />
              </div>
            ) : address ? (
              <>
                <div className="receive-qr" aria-label={`${selectedAsset} wallet address QR code`}>
                  <QRCodeSVG value={address} size={180} level="M" includeMargin />
                </div>
                <span className="receive-label">Your Celo wallet address</span>
                <code className="receive-full-address">{address}</code>
                <div className="receive-button-row">
                  <button className="receive-copy" type="button" onClick={copyAddress}>
                    <Copy size={17} />
                    {copied ? 'Copied' : 'Copy address'}
                  </button>
                  {shareSupported && (
                    <button className="receive-share" type="button" onClick={shareAddress}>
                      <Share2 size={17} />
                      Share
                    </button>
                  )}
                </div>
                {copyError && <p className="receive-action-error" role="alert">{copyError}</p>}
                {shareError && <p className="receive-action-error" role="alert">{shareError}</p>}
                <div className="receive-network-confirmation">
                  <ShieldCheck size={18} />
                  <span>Celo network</span>
                </div>
              </>
            ) : (
              !walletError && (
                <div className="empty-state compact">
                  <strong>Wallet address unavailable</strong>
                  <span>Please try again later.</span>
                </div>
              )
            )}
          </section>

          {address && (
            <div className="receive-network-warning" role="note">
              <TriangleAlert size={18} />
              <p>
                Only send {selectedAsset} using the Celo network. Sending through
                another network may result in permanent loss of funds.
              </p>
            </div>
          )}

          <RecentTransactions
            asset={selectedAsset}
            incomingOnly
            title={`Recent incoming ${selectedAsset} transactions`}
          />
        </>
      )}
    </DashboardShell>
  )
}
