interface GristLogoProps {
  readonly className?: string;
}

/**
 * Authentic Grist relational-grid logo mark adapted from upstream static/icons/grist.svg.
 */
export function GristLogo({ className = 'h-7 w-7' }: GristLogoProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="64" height="64" rx="14" fill="#2F373A" />
      {/* Top header row — Grist teal */}
      <path d="M12 16C12 13.79 13.79 12 16 12H29V23H12V16Z" fill="#2CB0AF" />
      <path d="M35 12H48C50.21 12 52 13.79 52 16V23H35V12Z" fill="#2CB0AF" />
      {/* Left column — Grist amber */}
      <rect x="12" y="27" width="17" height="10" rx="2.5" fill="#F9AE41" />
      <path d="M12 41H29V52H16C13.79 52 12 50.21 12 48V41Z" fill="#F9AE41" />
      {/* Data cells — Grist light slate & emerald accent */}
      <rect x="35" y="27" width="17" height="10" rx="2.5" fill="#E2E8F0" />
      <path d="M35 41H52V48C52 50.21 50.21 52 48 52H35V41Z" fill="#16B378" />
    </svg>
  );
}
