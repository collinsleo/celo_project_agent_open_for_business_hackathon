import { Bot, Send } from 'lucide-react'
import DashboardShell from '../components/DashboardShell.jsx'

export default function AgentPage() {
  return (
    <DashboardShell title="ZeekPay AI Agent" subtitle="Natural-language payment assistance, coming soon.">
      <section className="agent-chat-shell">
        <div className="agent-chat-header">
          <div className="agent-avatar"><Bot size={21} /></div>
          <div>
            <strong>ZeekPay Agent</strong>
            <span><i /> Online preview</span>
          </div>
          <b>Coming Soon</b>
        </div>
        <div className="agent-chat-body">
          <div className="agent-preview-message">
            <div className="agent-avatar small"><Bot size={16} /></div>
            <p>
              I’ll help you manage payments and payments for your business through
              natural-language instructions.
            </p>
          </div>
        </div>
        <div className="agent-chat-input" aria-disabled="true">
          <input type="text" placeholder="Ask ZeekPay Agent..." disabled />
          <button type="button" aria-label="Send message" disabled>
            <Send size={17} />
          </button>
        </div>
      </section>
    </DashboardShell>
  )
}
