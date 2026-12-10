/**
 * CSS-only snowfall (transform animation on a fixed layer behind all content, pointer-events none).
 * theme.css shows fewer flakes on small screens and hides them all under prefers-reduced-motion.
 */
const rand = (i: number, n: number) => {
  const x = Math.sin(i * 127.1 + n * 311.7) * 43758.5453; // deterministic pseudo-random in [0,1)
  return x - Math.floor(x);
};

const FLAKES = Array.from({ length: 120 }, (_, i) => {
  const depth = rand(i, 2); // 0 = far (small, slow, faint) .. 1 = near
  const size = 1.5 + depth * depth * 6;
  return {
    '--x': `${(rand(i, 1) * 100).toFixed(1)}%`,
    '--s': `${size.toFixed(1)}px`,
    // the largest flakes stay faint so they never compete with text
    '--o': (size > 5 ? 0.22 + rand(i, 3) * 0.2 : 0.3 + rand(i, 3) * 0.45).toFixed(2),
    '--d': `${(30 - depth * 19 + rand(i, 4) * 6).toFixed(1)}s`,
    '--delay': `-${(rand(i, 5) * 36).toFixed(1)}s`,
    '--drift': `${((rand(i, 6) - 0.5) * 130).toFixed(0)}px`,
    '--drift2': `${((rand(i, 7) - 0.5) * 90).toFixed(0)}px`,
  } as Record<string, string>;
});

export function Snow() {
  return (
    <div className="theme-snow" aria-hidden="true">
      {FLAKES.map((style, i) => <span key={i} className="flake" style={style} />)}
    </div>
  );
}
