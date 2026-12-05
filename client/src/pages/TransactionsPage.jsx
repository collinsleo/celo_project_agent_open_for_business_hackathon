import { useEffect, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, Filter } from 'lucide-react'
import DashboardShell from '../components/DashboardShell.jsx'
import { getApiErrorMessage, transactionApi } from '../services/api.js'

function formatAddress(address) {
  if (!address || address.length < 12) return address || '—'
  return `${address.slice(0, 7)}...${address.slice(-5)}`
}

function getDisplayStatus(status) {
  if (status === 'confirmed') return 'COMPLETED'
  if (status === 'failed' || status === 'reorged') return 'FAILED'
  if (status === 'cancelled' || status === 'expired') return 'FAILED'
  if (status === 'executing' || status === 'pending' || status === 'prepared') return 'PENDING'
  return String(status || 'PENDING').toUpperCase()
}

export default function TransactionsPage() {
  const [transactions, setTransactions] = useState([])
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1 })
  const [direction, setDirection] = useState('')
  const [asset, setAsset] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selectedTransaction, setSelectedTransaction] = useState(null)

  useEffect(() => {
    let controller = new AbortController()
    let intervalId

    function loadTransactions(activeController = controller) {
      const params = { page: pagination.page, limit: 20 }
      if (direction) params.direction = direction
      if (asset) params.asset = asset

      return transactionApi
        .getAll(params, { signal: activeController.signal })
        .then((response) => {
          if (activeController.signal.aborted) return
          setTransactions(response?.data?.transactions || [])
          setPagination(response?.data?.pagination || { page: 1, totalPages: 1 })
          setError('')
        })
        .catch((requestError) => {
          if (!activeController.signal.aborted) setError(getApiErrorMessage(requestError))
        })
        .finally(() => {
          if (!activeController.signal.aborted) setLoading(false)
        })
    }

    loadTransactions()
    intervalId = window.setInterval(() => {
      const pollingController = new AbortController()
      loadTransactions(pollingController)
    }, 15000)

    return () => {
      window.clearInterval(intervalId)
      controller.abort()
    }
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
              <option value="cNGN">cNGN</option>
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
              const displayStatus = getDisplayStatus(transaction.status)
              return (
                <button
                  className="transaction-row transaction-row-button"
                  type="button"
                  key={transaction._id || transaction.eventId || transaction.transactionHash}
                  onClick={() => setSelectedTransaction(transaction)}
                >
                  <div className={`transaction-direction ${incoming ? 'incoming' : 'outgoing'}`}>
                    {incoming ? <ArrowDownLeft size={18} /> : <ArrowUpRight size={18} />}
                  </div>
                  <div className="transaction-party">
                    <strong>{incoming ? 'Received' : 'Sent'} {transaction.asset}</strong>
                    <span>{incoming ? 'From' : 'To'} {formatAddress(incoming ? transaction.from : transaction.to)}</span>
                  </div>
                  <div className="transaction-status">
                    <strong className={`status-${displayStatus.toLowerCase()}`}>{displayStatus}</strong>
                  </div>
                  <div className="transaction-amount">
                    <strong>{incoming ? '+' : '-'}{transaction.amount} {transaction.asset}</strong>
                    <span>{transaction.blockTimestamp ? new Date(transaction.blockTimestamp).toLocaleString() : transaction.createdAt ? new Date(transaction.createdAt).toLocaleString() : '—'}</span>
                  </div>
                </button>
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

        {selectedTransaction && (
          <aside className="transaction-detail-panel" aria-label="Transaction details">
            <div className="card-heading">
              <h2>Transaction details</h2>
              <button type="button" onClick={() => setSelectedTransaction(null)}>Close</button>
            </div>
            <dl>
              <div><dt>Type</dt><dd>{selectedTransaction.direction === 'incoming' ? 'Incoming' : 'Outgoing'}</dd></div>
              <div><dt>Asset</dt><dd>{selectedTransaction.asset || '—'}</dd></div>
              <div><dt>Amount</dt><dd>{selectedTransaction.amount ? `${selectedTransaction.amount} ${selectedTransaction.asset}` : '—'}</dd></div>
              <div><dt>Status</dt><dd>{getDisplayStatus(selectedTransaction.status)}</dd></div>
              <div><dt>Hash</dt><dd><code>{selectedTransaction.transactionHash || '—'}</code></dd></div>
            </dl>
            {selectedTransaction.transactionHash && (
              <a
                href={`https://celoscan.io/tx/${selectedTransaction.transactionHash}`}
                target="_blank"
                rel="noreferrer"
              >
                View on Celo explorer
              </a>
            )}
          </aside>
        )}
      </section>
    </DashboardShell>
  )
}
