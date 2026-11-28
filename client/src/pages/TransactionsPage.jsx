import { useEffect, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, Filter } from 'lucide-react'
import DashboardShell from '../components/DashboardShell.jsx'
import { getApiErrorMessage, transactionApi } from '../services/api.js'

function formatAddress(address) {
  if (!address || address.length < 12) return address || 'Unavailable'
  return `${address.slice(0, 7)}...${address.slice(-5)}`
}

export default function TransactionsPage() {
  const [transactions, setTransactions] = useState([])
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1 })
  const [direction, setDirection] = useState('')
  const [asset, setAsset] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    const params = { page: pagination.page, limit: 20 }
    if (direction) params.direction = direction
    if (asset) params.asset = asset

    transactionApi
      .getAll(params, { signal: controller.signal })
      .then((response) => {
        if (controller.signal.aborted) return
        setTransactions(response?.data?.transactions || [])
        setPagination(response?.data?.pagination || { page: 1, totalPages: 1 })
        setError('')
      })
      .catch((requestError) => {
        if (!controller.signal.aborted) setError(getApiErrorMessage(requestError))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })

    return () => controller.abort()
  }, [pagination.page, direction, asset])

  function changeFilter(setter, value) {
    setter(value)
    setLoading(true)
    setPagination((current) => ({ ...current, page: 1 }))
  }

  return (
    <DashboardShell title="Transactions" subtitle="View and filter your wallet activity.">
      <section className="dashboard-card full-page-card">
        <div className="transaction-toolbar">
          <label>
            <Filter size={16} />
            <select value={asset} onChange={(event) => changeFilter(setAsset, event.target.value)}>
              <option value="">All assets</option>
              <option value="USDT">USDT</option>
              <option value="CELO">CELO</option>
            </select>
          </label>
          <label>
            <select value={direction} onChange={(event) => changeFilter(setDirection, event.target.value)}>
              <option value="">All directions</option>
              <option value="incoming">Incoming</option>
              <option value="outgoing">Outgoing</option>
            </select>
          </label>
        </div>

        {error && <div className="dashboard-error" role="alert">{error}</div>}
        {loading ? (
          <div className="transaction-skeletons" aria-label="Loading transactions">
            <span /><span /><span /><span />
          </div>
        ) : transactions.length === 0 ? (
          <div className="empty-state">
            <strong>No transactions found</strong>
            <span>There is no wallet activity matching these filters.</span>
          </div>
        ) : (
          <div className="transaction-list transaction-list-full">
            {transactions.map((transaction) => {
              const incoming = transaction.direction === 'incoming'
              return (
                <div className="transaction-row" key={transaction._id || transaction.eventId || transaction.transactionHash}>
                  <div className={`transaction-direction ${incoming ? 'incoming' : 'outgoing'}`}>
                    {incoming ? <ArrowDownLeft size={18} /> : <ArrowUpRight size={18} />}
                  </div>
                  <div className="transaction-party">
                    <strong>{incoming ? 'Received' : 'Sent'} {transaction.asset}</strong>
                    <span>{incoming ? 'From' : 'To'} {formatAddress(incoming ? transaction.from : transaction.to)}</span>
                  </div>
                  <div className="transaction-status">
                    <strong>{transaction.status || 'pending'}</strong>
                  </div>
                  <div className="transaction-amount">
                    <strong>{incoming ? '+' : '-'}{transaction.amount} {transaction.asset}</strong>
                    <span>{transaction.blockTimestamp ? new Date(transaction.blockTimestamp).toLocaleString() : 'Date unavailable'}</span>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {pagination.totalPages > 1 && (
          <div className="pagination">
            <button
              type="button"
              disabled={pagination.page <= 1}
              onClick={() => {
                setLoading(true)
                setPagination((current) => ({ ...current, page: current.page - 1 }))
              }}
            >
              Previous
            </button>
            <span>Page {pagination.page} of {pagination.totalPages}</span>
            <button
              type="button"
              disabled={pagination.page >= pagination.totalPages}
              onClick={() => {
                setLoading(true)
                setPagination((current) => ({ ...current, page: current.page + 1 }))
              }}
            >
              Next
            </button>
          </div>
        )}
      </section>
    </DashboardShell>
  )
}
