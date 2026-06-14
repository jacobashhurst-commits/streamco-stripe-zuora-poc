/**
 * Lightweight SVG illustration of a TV / laptop / tablet stack.
 * Used in the "Stream anytime, anywhere" marketing strip.
 */
export function DevicesGraphic({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 320 200"
      className={className}
      role="img"
      aria-label="Stream on TV, laptop, tablet and mobile"
    >
      <defs>
        <linearGradient id="screen" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#1a78ff" stopOpacity="0.85" />
          <stop offset="100%" stopColor="#0050cc" stopOpacity="0.95" />
        </linearGradient>
        <linearGradient id="bezel" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#22222a" />
          <stop offset="100%" stopColor="#0a0a10" />
        </linearGradient>
        <linearGradient id="poster" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#6b2d8a" />
          <stop offset="100%" stopColor="#1a0a04" />
        </linearGradient>
      </defs>

      {/* TV */}
      <rect x="50" y="20" width="220" height="130" rx="8" fill="url(#bezel)" stroke="#2a2a35" />
      <rect x="58" y="28" width="204" height="114" rx="4" fill="url(#screen)" />
      <rect x="58" y="28" width="204" height="114" rx="4" fill="url(#poster)" opacity="0.55" />
      <text x="160" y="92" textAnchor="middle" fontSize="22" fontWeight="900" fill="#ffffff" letterSpacing="-1">
        STREAMCO.
      </text>
      <rect x="140" y="150" width="40" height="6" rx="2" fill="#22222a" />
      <rect x="120" y="156" width="80" height="4" rx="2" fill="#1a1a22" />

      {/* Laptop */}
      <rect x="190" y="105" width="110" height="65" rx="4" fill="url(#bezel)" stroke="#2a2a35" />
      <rect x="195" y="110" width="100" height="55" rx="2" fill="url(#screen)" />
      <text x="245" y="142" textAnchor="middle" fontSize="11" fontWeight="900" fill="#ffffff">
        STREAMCO.
      </text>
      <rect x="186" y="170" width="118" height="4" rx="2" fill="#1a1a22" />

      {/* Tablet */}
      <rect x="20" y="100" width="60" height="80" rx="6" fill="url(#bezel)" stroke="#2a2a35" />
      <rect x="24" y="108" width="52" height="64" rx="3" fill="url(#screen)" />
      <text x="50" y="146" textAnchor="middle" fontSize="9" fontWeight="900" fill="#ffffff">
        STREAMCO.
      </text>
    </svg>
  );
}
