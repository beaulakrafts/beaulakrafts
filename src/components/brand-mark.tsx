// The BK mark from brand/mark-colour.svg. Its colours come from --mark-main and --mark-flame.
export function BrandMark() {
  return (
    <svg aria-hidden="true" className="brand-mark" viewBox="30 30 345 340">
      <path d="M30 30H115A80 80 0 0 1 115 190H30ZM30 210H115A80 80 0 0 1 115 370H30ZM215 210A160 160 0 0 1 375 370A160 160 0 0 1 215 210Z" fill="var(--mark-main)" />
      <path d="M215 190A160 160 0 0 1 375 30A160 160 0 0 1 215 190Z" fill="var(--mark-flame)" />
    </svg>
  );
}
