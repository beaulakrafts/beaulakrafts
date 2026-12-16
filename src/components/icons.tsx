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

export function WhatsAppIcon({ className }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.6"
      viewBox="0 0 24 24"
    >
      <path d="M4 20l1.2-4.1A8.3 8.3 0 1 1 8.3 19L4 20Z" />
      <path d="M9.2 8.2c-.9.6-.8 2 .5 3.7 1.5 2 3.6 3.3 5 3 .9-.2 1.3-.9 1.2-1.6l-1.9-.9-.9.9c-1.2-.5-2.1-1.4-2.6-2.5l.8-.9-.8-1.9c-.5-.1-1 0-1.3.2Z" />
    </svg>
  );
}
