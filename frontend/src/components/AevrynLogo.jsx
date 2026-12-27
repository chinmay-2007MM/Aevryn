import { useId } from 'react';

export function AevrynMark({ className = 'h-7 w-7' }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const gradId = `aevryn-grad-${uid}`;
  const swooshId = `aevryn-swoosh-${uid}`;

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="12" y1="8" x2="54" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#C084FC" />
          <stop offset="48%" stopColor="#7C3AED" />
          <stop offset="100%" stopColor="#3B82F6" />
        </linearGradient>
        <linearGradient id={swooshId} x1="6" y1="46" x2="58" y2="16" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#A78BFA" />
          <stop offset="65%" stopColor="#F5F3FF" />
          <stop offset="100%" stopColor="#7DD3FC" />
        </linearGradient>
      </defs>
      {/* Stylized A pillar */}
      <path
        d="M27.4 10.6C29.4 6.5 34.6 6.5 36.6 10.6L53.8 49.4C55.1 52.3 53 55.6 49.8 55.6H44.6C42.5 55.6 40.6 54.4 39.8 52.4L32 33.4L24.2 52.4C23.4 54.4 21.5 55.6 19.4 55.6H14.2C11 55.6 8.9 52.3 10.2 49.4L27.4 10.6Z"
        fill={`url(#${gradId})`}
      />
      {/* Orbital swoosh */}
      <path
        d="M11 41.5C6.5 47.2 14.2 46.8 29.8 37.8C40.8 31.4 49.6 23.6 55.2 16.5"
        stroke={`url(#${swooshId})`}
        strokeWidth="2.8"
        strokeLinecap="round"
      />
      {/* Orbit star spark */}
      <path
        d="M55.5 11.2L56.9 14.8L60.5 16.2L56.9 17.6L55.5 21.2L54.1 17.6L50.5 16.2L54.1 14.8L55.5 11.2Z"
        fill="#F5F3FF"
      />
    </svg>
  );
}

export default function AevrynLogo({
  dark = false,
  showTagline = false,
  size = 'md',
}) {
  const sizes = {
    sm: { mark: 'h-6 w-6', text: 'text-lg', tag: 'text-[8px]' },
    md: { mark: 'h-7 w-7', text: 'text-xl', tag: 'text-[9px]' },
    lg: { mark: 'h-9 w-9', text: 'text-2xl', tag: 'text-[10px]' },
  };
  const s = sizes[size] || sizes.md;

  return (
    <span className="inline-flex items-center gap-2.5">
      <AevrynMark className={`${s.mark} shrink-0 drop-shadow-[0_0_12px_rgba(139,92,246,0.45)]`} />
      <span className="flex flex-col leading-none">
        <span
          className={`font-display ${s.text} font-extrabold tracking-tight ${
            dark ? 'text-zinc-950' : 'text-white'
          }`}
        >
          Aevryn
        </span>
        {showTagline && (
          <span
            className={`mt-1 font-mono ${s.tag} font-medium tracking-[0.22em] uppercase ${
              dark ? 'text-indigo-600' : 'text-violet-300/80'
            }`}
          >
            Know • Explore • Master
          </span>
        )}
      </span>
    </span>
  );
}
