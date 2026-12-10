/** Own-drawn line art: a Yagi on a mast with string lights. No third-party imagery. */
export function Antenna({ className = '', label }: { className?: string; label?: string }) {
  const lights = [[70, 190], [96, 176], [124, 168], [196, 168], [224, 176], [250, 190]];
  const colors = ['var(--color-secondary)', 'var(--color-accent)', 'var(--color-success)'];
  return (
    <svg className={`theme-antenna ${className}`} viewBox="0 0 320 300" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M160 296V62" />
        <path d="M130 296l30-80 30 80M140 270h40M148 244h24" strokeWidth="2" />
        <path d="M60 62h200" />
        <path d="M84 40v44M112 30v64M140 36v52M196 44v36M224 34v56M252 46v32" />
        <path d="M70 190q90 -50 180 0" strokeWidth="1.5" strokeDasharray="2 5" opacity="0.7" />
      </g>
      <g fill="none" stroke="var(--color-secondary)" strokeWidth="2">
        <circle className="ring" cx="160" cy="62" r="40" />
        <circle className="ring" cx="160" cy="62" r="40" />
        <circle className="ring" cx="160" cy="62" r="40" />
      </g>
      {lights.map(([x, y], i) => (
        <circle key={i} className="light" cx={x} cy={y} r="5" fill={colors[i % colors.length]} />
      ))}
      <path d="M160 6l4 10 10 1-8 7 3 10-9-6-9 6 3-10-8-7 10-1z" fill="var(--color-accent)" />
    </svg>
  );
}
