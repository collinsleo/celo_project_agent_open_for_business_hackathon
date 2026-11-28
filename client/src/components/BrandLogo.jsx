export default function BrandLogo({ variant = 'light' }) {
  return (
    <div className={`brand-logo brand-logo--${variant}`} aria-label="ZeekPay">
      <svg className="brand-logo-mark" viewBox="0 0 44 44" fill="none" aria-hidden="true">
        <path
          d="M7 7h30v8L18 29h19v8H7v-8l19-14H7V7Z"
          fill="currentColor"
        />
      </svg>
      <span className="brand-wordmark">
        <span>Zeek</span>
        <strong>Pay</strong>
      </span>
    </div>
  )
}
