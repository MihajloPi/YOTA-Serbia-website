export function BrandMark({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <rect width="64" height="64" rx="14" fill="var(--color-surface-2)" />
      <g fill="none" stroke="var(--color-accent)" strokeWidth="3.5" strokeLinecap="round">
        <path d="M32 52V20M20 28h24M24 36h16M27 44h10" />
        <path d="M22 14a14 14 0 0 1 20 0M16 8a22 22 0 0 1 32 0" stroke="var(--color-secondary)" />
      </g>
    </svg>
  );
}
