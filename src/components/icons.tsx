type IconProps = {
  className?: string;
};

export function SearchIcon({ className }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      viewBox="0 0 24 24"
    >
      <circle cx="10.8" cy="10.8" r="6.8" stroke="currentColor" />
      <path d="m16 16 4 4" stroke="currentColor" />
    </svg>
  );
}

export function AccountIcon({ className }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      viewBox="0 0 24 24"
    >
      <circle cx="12" cy="8" r="3.25" stroke="currentColor" />
      <path
        d="M5.5 20c.55-3.45 2.8-5.25 6.5-5.25s5.95 1.8 6.5 5.25"
        stroke="currentColor"
        strokeLinecap="round"
      />
    </svg>
  );
}

// Filled when the item is saved.
export function HeartIcon({ className, filled = false }: IconProps & { filled?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill={filled ? "currentColor" : "none"}
      viewBox="0 0 24 24"
    >
      <path
        d="M12 20s-7.5-4.6-7.5-10.1A4.15 4.15 0 0 1 12 7.4a4.15 4.15 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20Z"
        stroke="currentColor"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function BagIcon({ className }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      viewBox="0 0 24 24"
    >
      <path
        d="M5 8.5h14l1 12H4l1-12Z"
        stroke="currentColor"
        strokeLinejoin="round"
      />
      <path
        d="M9 9V6a3 3 0 0 1 6 0v3"
        stroke="currentColor"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function MenuIcon({ className }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      viewBox="0 0 24 24"
    >
      <path
        d="M4 7h16M4 12h16M4 17h16"
        stroke="currentColor"
        strokeLinecap="round"
      />
    </svg>
  );
}

// Line drawings for the footer's social links.
export function InstagramIcon({ className }: IconProps) {
  return (
    <svg aria-hidden="true" className={className} fill="none" viewBox="0 0 24 24">
      <rect height="16" rx="4.5" stroke="currentColor" width="16" x="4" y="4" />
      <circle cx="12" cy="12" r="3.6" stroke="currentColor" />
      <circle cx="16.9" cy="7.1" fill="currentColor" r="0.9" />
    </svg>
  );
}

export function FacebookIcon({ className }: IconProps) {
  return (
    <svg aria-hidden="true" className={className} fill="none" viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="8.5" stroke="currentColor" />
      <path d="M13 20.5V12h2.6M13 12V9.6c0-1 .6-1.6 1.6-1.6h1.2M10.4 12H13" stroke="currentColor" strokeLinecap="round" />
    </svg>
  );
}

export function WhatsAppIcon({ className }: IconProps) {
  return (
    <svg aria-hidden="true" className={className} fill="none" viewBox="0 0 24 24">
      <path d="M4.5 19.5l1.1-3.9A8 8 0 1 1 8.6 18.6z" stroke="currentColor" strokeLinejoin="round" />
      <path d="M9.4 8.6c.2 2.9 2.8 5.6 5.9 6l.9-1.3-1.7-.9-.8.7c-.9-.4-1.9-1.3-2.4-2.3l.7-.8-.8-1.8z" fill="currentColor" />
    </svg>
  );
}
