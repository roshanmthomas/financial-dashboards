/**
 * Kosh monogram (v29.22): a "K" in Source Serif on a forest tile with a
 * champagne arc, the brand's "wealth horizon". Pure SVG, theme-aware.
 */
export function KoshLogo({ size = 34, className = "" }: { size?: number; className?: string }) {
  return (
    <svg className={`kosh-logo ${className}`} width={size} height={size} viewBox="0 0 48 48" role="img" aria-label="Kosh">
      <defs>
        <linearGradient id="kosh-tile" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--logo-tile-1, #1f4a3e)" />
          <stop offset="1" stopColor="var(--logo-tile-2, #0e241f)" />
        </linearGradient>
        <linearGradient id="kosh-gold" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#e6d3a1" />
          <stop offset="1" stopColor="#b9a16a" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="46" height="46" rx="12" fill="url(#kosh-tile)" stroke="rgba(230,211,161,0.45)" strokeWidth="1" />
      <path d="M9 35 Q24 25 39 35" fill="none" stroke="url(#kosh-gold)" strokeWidth="1.6" strokeLinecap="round" opacity="0.9" />
      <text x="24" y="31" textAnchor="middle" fontFamily="var(--font-serif)" fontWeight="700" fontSize="24" fill="url(#kosh-gold)">K</text>
    </svg>
  );
}
