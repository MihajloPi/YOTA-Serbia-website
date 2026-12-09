/** Drifting sine waves. width 1200 viewBox repeated twice so the -50% shift loops seamlessly. */
const wave = (amp: number, cycles: number, y: number) => {
  let d = `M0 ${y}`;
  const w = 1200;
  for (let c = 0; c < cycles * 2; c++) {
    const x0 = (c * w) / cycles;
    d += ` q ${w / cycles / 4} ${-amp} ${w / cycles / 2} 0 t ${w / cycles / 2} 0`;
    void x0;
  }
  return d;
};

export function RadioWaves({ className = '', height = 160 }: { className?: string; height?: number }) {
  return (
    <svg className={`theme-waves ${className}`} viewBox="0 0 1200 160" preserveAspectRatio="none" height={height} aria-hidden="true" focusable="false">
      <g style={{ width: '200%' }}>
        <path className="w1" d={wave(40, 3, 80)} strokeWidth="2" />
        <path className="w2" d={wave(26, 5, 90)} strokeWidth="1.5" />
        <path className="w3" d={wave(18, 8, 70)} strokeWidth="1.2" />
      </g>
    </svg>
  );
}
