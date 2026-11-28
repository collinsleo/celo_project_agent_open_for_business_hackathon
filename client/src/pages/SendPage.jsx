import { Send, ArrowLeftRight } from 'lucide-react'
import DashboardShell from '../components/DashboardShell.jsx'

export default function SendPage() {
  return (
    <DashboardShell title="Send" subtitle="Payment execution is not available yet.">
      <section className="dashboard-card coming-soon-card">
        <div className="coming-soon-icon"><Send size={27} /></div>
        <span className="coming-soon-label">Coming Soon</span>
        <h2>Send payments securely</h2>
        <p>Payment execution is being integrated. You can currently view and copy your wallet address and activity.</p>
        <button type="button" disabled>
          <ArrowLeftRight size={17} />
          Payment form unavailable
        </button>
      </section>
    </DashboardShell>
  )
}
