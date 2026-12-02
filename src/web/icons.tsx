import type { IconKey } from '../shared/catalog';

/**
 * Category icons in the same line style as the size drawings: 48-unit grid, 1.8 stroke,
 * tape-yellow only where something is measured.
 */
const paths: Record<IconKey, preact.ComponentChildren> = {
  carpet: (
    <>
      <rect x="9" y="9" width="30" height="22" rx="1.5" />
      <rect x="12.5" y="12.5" width="23" height="15" rx="1" opacity="0.5" stroke-width="1.3" />
      <path d="M24 15.5l5 4.5-5 4.5-5-4.5z" stroke-width="1.5" />
      <path d="M9 11.5H6M9 14.5H6M9 17.5H6M9 20.5H6M9 23.5H6M9 26.5H6M9 29H6M39 11.5h3M39 14.5h3M39 17.5h3M39 20.5h3M39 23.5h3M39 26.5h3M39 29h3" stroke-width="1.2" />
      <path d="M9 38.5h30M9 36v5M39 36v5" stroke="var(--tape)" stroke-width="2.4" />
    </>
  ),
  sofa: (
    <>
      <path d="M10 22v-6.5A3.5 3.5 0 0 1 13.5 12h21a3.5 3.5 0 0 1 3.5 3.5V22" />
      <rect x="5" y="20" width="7" height="14" rx="3" />
      <rect x="36" y="20" width="7" height="14" rx="3" />
      <path d="M12 25h24v9H12zM24 25v9M9 34v4M39 34v4" />
    </>
  ),
  corner_sofa: (
    <>
      <path d="M8 12h22v8H16v18H8z" />
      <path d="M16 20h14v8H16M30 12h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M8 38v3M16 38v3" />
      <path d="M23 20v8" />
    </>
  ),
  armchair: (
    <>
      <path d="M15 22v-7a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v7" />
      <rect x="10" y="20" width="7" height="14" rx="3" />
      <rect x="31" y="20" width="7" height="14" rx="3" />
      <path d="M17 25h14v9H17zM13 34v4M35 34v4" />
    </>
  ),
  chair: (
    <>
      <path d="M17 8v18M31 8v18M17 11h14" />
      <rect x="13" y="25" width="22" height="6" rx="2.5" />
      <path d="M16 31v10M32 31v10M16 37h16" />
    </>
  ),
  mattress: (
    <>
      <rect x="5" y="15" width="38" height="18" rx="5" />
      <rect x="9" y="19" width="30" height="10" rx="2.5" stroke-dasharray="2.2 2.6" stroke-width="1.3" />
      <path d="M17 24h.01M24 24h.01M31 24h.01" stroke-width="2.6" />
      <path d="M9 33v3M39 33v3" />
    </>
  ),
  pillow: (
    <>
      <path d="M9 13c5 2 25 2 30 0-2 5-2 17 0 22-5-2-25-2-30 0 2-5 2-17 0-22z" />
      <path d="M16 20c4 1.2 12 1.2 16 0" opacity="0.55" />
    </>
  ),
  curtain: (
    <>
      <path d="M6 9h36M10 9v30c3-1.5 6-1.5 9 0V9M38 9v30c-3-1.5-6-1.5-9 0V9" />
      <path d="M14 9v28M34 9v28" opacity="0.55" />
    </>
  ),
  car: (
    <>
      <path d="M17 8h7a3 3 0 0 1 3 3l-2 17h-9l-2-17a3 3 0 0 1 3-3z" />
      <path d="M14 28h17a4 4 0 0 1 4 4v3H12v-3a2 2 0 0 1 2-2" />
      <path d="M14 35v4M33 35v4" />
    </>
  ),
  stroller: (
    <>
      <path d="M8 12h4l3 14h20" />
      <path d="M17 12c0 0 4-4 11-4a10 10 0 0 1 10 10H15.5" />
      <circle cx="18" cy="36" r="3.5" />
      <circle cx="33" cy="36" r="3.5" />
      <path d="M18 26l-1 6.5M33 26l1 6.5" />
    </>
  ),
  other: (
    <>
      <rect x="9" y="14" width="30" height="22" rx="3" />
      <path d="M9 21h30M20 14v-4h8v4" />
    </>
  ),
};

export function CategoryIcon({ icon, class: className }: { icon: IconKey; class?: string }) {
  return (
    <svg
      class={className}
      viewBox="0 0 48 48"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {paths[icon] ?? paths.other}
    </svg>
  );
}

/** WhatsApp-style bubble with a handset, drawn in line style. */
export function ChatPhoneIcon({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M4.5 20.5l1.1-3.9A8.5 8.5 0 1 1 8.7 19.6z" />
      <path d="M9.2 8.6c.3-.6.6-.6.9-.6h.6c.2 0 .4.1.5.4l.7 1.7c.1.2 0 .5-.1.6l-.6.7c.6 1.1 1.5 2 2.6 2.6l.7-.6c.2-.1.4-.2.6-.1l1.7.7c.3.1.4.3.4.5v.6c0 .3 0 .6-.6.9-.6.4-1.6.6-2.9 0-1.7-.8-3.3-2.4-4.1-4.1-.6-1.3-.4-2.3 0-2.9z" />
    </svg>
  );
}
