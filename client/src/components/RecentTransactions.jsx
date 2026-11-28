import { useEffect, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react'
import { getApiErrorMessage, transactionApi } from '../services/api.js'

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

export default function RecentTransactions({
  asset,
  incomingOnly = false,
  limit = 5,
  title = `Recent ${asset} transactions`,
}) {
  const [result, setResult] = useState({
    key: '',
    transactions: [],
    error: '',
  })
  const queryKey = `${asset}:${incomingOnly}:${limit}`
  const loading = result.key !== queryKey
  const transactions = loading ? [] : result.transactions
  const error = loading ? '' : result.error

  useEffect(() => {
    const controller = new AbortController()
    const params = { asset, page: 1, limit }
    if (incomingOnly) params.direction = 'incoming'

    transactionApi
      .getAll(params, { signal: controller.signal })
      .then((response) => {
        if (controller.signal.aborted) return
        setResult({
          key: queryKey,
          transactions: response?.data?.transactions || [],
          error: '',
        })
      })
      .catch((requestError) => {
        if (controller.signal.aborted) return
        const message = requestError?.response
          ? getApiErrorMessage(requestError)
          : requestError?.message || getApiErrorMessage(requestError)
        setResult({ key: queryKey, transactions: [], error: message })
      })

    return () => controller.abort()
  }, [asset, incomingOnly, limit, queryKey])

  return (
    <section className="dashboard-card recent-asset-transactions">
      <div className="card-heading">
        <h2>{title}</h2>
      </div>
      {error && <div className="dashboard-error" role="alert">{error}</div>}
      {loading ? (
        <div className="transaction-skeletons" aria-label={`Loading ${asset} transactions`}>
          <span /><span /><span />
        </div>
      ) : transactions.length === 0 ? (
        <div className="empty-state compact">
          <strong>{incomingOnly ? 'No incoming transactions yet' : `No ${asset} transactions yet`}</strong>
          <span>Wallet activity will appear here when available.</span>
        </div>
      ) : (
        <div className="transaction-list">
          {transactions.map((transaction) => {
            const incoming = transaction.direction === 'incoming'
            const counterparty = incoming ? transaction.from : transaction.to
            return (
              <div
                className="transaction-row"
                key={transaction._id || transaction.eventId || transaction.transactionHash}
              >
                <div className={`transaction-direction ${incoming ? 'incoming' : 'outgoing'}`}>
                  {incoming ? <ArrowDownLeft size={18} /> : <ArrowUpRight size={18} />}
                </div>
                <div className="transaction-party">
                  <strong>{incoming ? `Received ${asset}` : `Sent ${asset}`}</strong>
                  <span>{incoming ? 'From' : 'To'} {formatAddress(counterparty)}</span>
                </div>
                <div className="transaction-amount">
                  <strong>{incoming ? '+' : '-'}{transaction.amount} {asset}</strong>
                  <span>{formatTransactionDate(transaction.blockTimestamp || transaction.createdAt)}</span>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
