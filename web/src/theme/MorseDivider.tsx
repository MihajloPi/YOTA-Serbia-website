/** "73" in Morse (--... ...--) as a divider. 7 = --... , 3 = ...-- */
const DOTS: { x: number; w: number }[] = [];
(() => {
  const seq = '--... ...--';
  let x = 0;
  for (const ch of seq) {
    if (ch === ' ') { x += 12; continue; }
    const w = ch === '-' ? 14 : 4;
    DOTS.push({ x, w });
    x += w + 5;
  }
})();

export function MorseDivider({ label = '73 and Happy New Year' }: { label?: string }) {
  const total = DOTS[DOTS.length - 1].x + DOTS[DOTS.length - 1].w;
  return (
    <div className="theme-morse" role="separator" aria-label={label}>
      <span className="rule" />
      <svg width={total} height="6" viewBox={`0 0 ${total} 6`} aria-hidden="true" focusable="false">
        {DOTS.map((d, i) => <rect key={i} x={d.x} y="1" width={d.w} height="4" rx="2" fill="currentColor" />)}
      </svg>
      <span>{label}</span>
      <span className="rule" />
    </div>
  );
}
