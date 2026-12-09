/** Gentle CSS-only snowfall. Hidden under prefers-reduced-motion (see theme.css). */
const FLAKES = Array.from({ length: 34 }, (_, i) => {
  const r = (n: number) => ((i * 9301 + n * 49297) % 233280) / 233280; // deterministic pseudo-random
  return {
    x: `${(r(1) * 100).toFixed(1)}%`,
    s: `${(2 + r(2) * 4).toFixed(1)}px`,
    o: (0.25 + r(3) * 0.5).toFixed(2),
    d: `${(12 + r(4) * 16).toFixed(1)}s`,
    delay: `-${(r(5) * 24).toFixed(1)}s`,
    drift: `${((r(6) - 0.5) * 80).toFixed(0)}px`,
  };
});

export function Snow() {
  return (
    <div className="theme-snow" aria-hidden="true">
      {FLAKES.map((f, i) => (
        <span key={i} className="flake" style={{ ['--x' as string]: f.x, ['--s' as string]: f.s, ['--o' as string]: f.o, ['--d' as string]: f.d, ['--delay' as string]: f.delay, ['--drift' as string]: f.drift }} />
      ))}
    </div>
  );
}
