import { useId } from 'react';

/** Logo hexagonal de l'application (même dessin que le favicon). */
export function LogoMark({ className = 'h-9 w-9' }: { className?: string }) {
  const gradientId = `logo-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  return (
    <svg viewBox="0 0 64 64" className={className} role="img" aria-label="Logo de l’application">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7F1D1D" />
          <stop offset="0.5" stopColor="#E11D48" />
          <stop offset="1" stopColor="#FF1744" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill="#0D0D12" />
      <path d="M32 6 55 19v26L32 58 9 45V19L32 6Z" fill="none" stroke={`url(#${gradientId})`} strokeWidth="2.5" />
      <path d="M32 14 48 23v18L32 50 16 41V23L32 14Z" fill={`url(#${gradientId})`} fillOpacity="0.2" />
      <path
        d="M37 18v21c0 6-3.5 9.5-9.5 9.5-2.4 0-4.5-.6-6.2-1.8l2.3-5c1 .7 2.1 1 3.4 1 2.7 0 4-1.5 4-4.4V18h6Z"
        fill="#F8FAFC"
      />
      <circle cx="44" cy="21" r="3" fill="#FF1744" />
    </svg>
  );
}
