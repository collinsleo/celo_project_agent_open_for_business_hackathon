import {
  Activity,
  Bot,
  LayoutDashboard,
  LogOut,
  ReceiptText,
  Send,
  Settings,
  WalletCards,
  ArrowLeftRight,
} from 'lucide-react'
import { NavLink, useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.js'
import BrandLogo from './BrandLogo.jsx'

const navigation = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/send', label: 'Send', icon: Send },
  { to: '/receive', label: 'Receive', icon: WalletCards },
  { to: '/swap', label: 'Swap', icon: ArrowLeftRight },
  { to: '/transactions', label: 'Transactions', icon: ReceiptText },
  { to: '/settings', label: 'Settings', icon: Settings },
]

export default function DashboardShell({ children, title, subtitle }) {
  const { signOut } = useAuth()
  const navigate = useNavigate()

  return (
    <div className="dashboard-app">
      <aside className="dashboard-sidebar">
        <BrandLogo variant="light" />
        <nav className="sidebar-nav" aria-label="Main navigation">
          {navigation.slice(0, 5).map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) => `sidebar-link${isActive ? ' active' : ''}`}
            >
              <Icon size={19} aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          ))}
          <NavLink
            to="/agent"
            className={({ isActive }) => `sidebar-link${isActive ? ' active' : ''}`}
          >
            <Bot size={19} aria-hidden="true" />
            <span>AI Agent</span>
            <small>Beta</small>
          </NavLink>
          <NavLink
            to="/settings"
            className={({ isActive }) => `sidebar-link${isActive ? ' active' : ''}`}
          >
            <Settings size={19} aria-hidden="true" />
            <span>Settings</span>
          </NavLink>
        </nav>
        <button className="sidebar-agent-card" type="button" onClick={() => navigate('/agent')}>
          <strong>Need help with payments?</strong>
          <span>Ask ZeekPay Agent</span>
          <b>Try it now <span aria-hidden="true">-&gt;</span></b>
        </button>
        <button className="sidebar-logout" type="button" onClick={signOut}>
          <LogOut size={18} aria-hidden="true" />
          Logout
        </button>
      </aside>

      <main className="dashboard-main">
        <header className="dashboard-mobile-header">
          <BrandLogo variant="navy" />
          <div className="mobile-avatar">C</div>
        </header>
        {(title || subtitle) && (
          <header className="dashboard-header">
            {title && <h1>{title}</h1>}
            {subtitle && <p>{subtitle}</p>}
          </header>
        )}
        {children}
      </main>

      <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
        <NavLink to="/dashboard" className={({ isActive }) => (isActive ? 'active' : '')}>
          <LayoutDashboard size={20} />
          <span>Home</span>
        </NavLink>
        <NavLink to="/swap" className={({ isActive }) => (isActive ? 'active' : '')}>
          <ArrowLeftRight size={20} />
          <span>Swap</span>
        </NavLink>
        <NavLink to="/transactions" className={({ isActive }) => (isActive ? 'active' : '')}>
          <Activity size={20} />
          <span>Activity</span>
        </NavLink>
        <NavLink to="/agent" className={({ isActive }) => (isActive ? 'active' : '')}>
          <Bot size={20} />
          <span>Agent</span>
        </NavLink>
        <NavLink to="/settings" className={({ isActive }) => (isActive ? 'active' : '')}>
          <Settings size={20} />
          <span>Settings</span>
        </NavLink>
      </nav>

      <button
        className="agent-fab"
        type="button"
        aria-label="Ask ZeekPay Agent"
        onClick={() => navigate('/agent')}
      >
        <Bot size={23} aria-hidden="true" />
        <span>Ask ZeekPay Agent</span>
      </button>
    </div>
  )
}
