/**
 * Original, hand-drawn SVG illustrations (Christmas + amateur radio gear). Generic stylised shapes only:
 * no manufacturer logos, trademarks or product photos. Colours come from the theme tokens through the
 * f-* / s-* classes in theme.css, so a different theme can restyle everything.
 * Every component renders a root <svg>, so it can also be nested inside another <svg> via x/y/width/height.
 */
import type { ReactNode, SVGProps } from 'react';

export interface ArtProps extends Omit<SVGProps<SVGSVGElement>, 'children'> {
  /** Accessible name. Without it the drawing is decorative (aria-hidden). */
  label?: string;
}

function Svg({ viewBox, label, className = '', children, ...rest }: ArtProps & { viewBox: string; children: ReactNode }) {
  return (
    <svg
      viewBox={viewBox}
      className={`theme-art ${className}`}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

const STAR = 'M0 -10 L2.9 -3.4 10 -3.1 4.5 1.6 6.2 8.5 0 4.7 -6.2 8.5 -4.5 1.6 -10 -3.1 -2.9 -3.4Z';

export function Star({ label, ...p }: ArtProps) {
  return (
    <Svg viewBox="-24 -24 48 48" label={label} {...p}>
      <circle r="21" className="f-gold" opacity="0.18" />
      <path d={STAR} transform="scale(2)" className="f-gold s-gold-dark" strokeWidth="0.6" strokeLinejoin="round" />
      <path d="M-22 0h6M16 0h6M0 -22v6M0 16v6" className="s-gold" strokeWidth="1.5" strokeLinecap="round" />
    </Svg>
  );
}

export function ChristmasTree({ label, ...p }: ArtProps) {
  return (
    <Svg viewBox="0 0 120 160" label={label} {...p}>
      <rect x="52" y="130" width="16" height="24" rx="2" className="f-wood" />
      <path d="M60 16 L94 60 H78 L104 98 H84 L112 134 H8 L36 98 H16 L42 60 H26 Z" className="f-green" />
      <path d="M60 16 L94 60 H78 L104 98 H84 L112 134 H60 Z" className="f-green2" opacity="0.55" />
      <path d="M28 66 Q60 84 92 66 M20 104 Q60 126 100 104" className="s-gold" strokeWidth="2.4" fill="none" strokeDasharray="1 5" strokeLinecap="round" />
      <circle cx="48" cy="84" r="5" className="f-red" /><circle cx="76" cy="76" r="4.5" className="f-gold" />
      <circle cx="60" cy="52" r="4" className="f-red" /><circle cx="36" cy="120" r="5" className="f-gold" />
      <circle cx="68" cy="112" r="5.5" className="f-red" /><circle cx="90" cy="122" r="4.5" className="f-white" />
      <circle cx="24" cy="100" r="3.6" className="f-white" /><circle cx="92" cy="96" r="3.6" className="f-gold" />
      <path d={STAR} transform="translate(60 12) scale(1.35)" className="f-gold" />
      <g className="f-snow"><ellipse cx="60" cy="24" rx="7" ry="3" /><ellipse cx="38" cy="62" rx="9" ry="3" /><ellipse cx="82" cy="62" rx="9" ry="3" /><ellipse cx="22" cy="100" rx="8" ry="2.6" /><ellipse cx="98" cy="100" rx="8" ry="2.6" /></g>
    </Svg>
  );
}

export function Wreath({ label, ...p }: ArtProps) {
  const leaves = Array.from({ length: 16 }, (_, i) => {
    const a = (i / 16) * 360;
    return <ellipse key={i} cx="60" cy="18" rx="5.5" ry="15" transform={`rotate(${a} 60 60) rotate(${i % 2 ? 24 : -24} 60 18)`} className={i % 2 ? 'f-green' : 'f-green2'} />;
  });
  const berries = [[30, 36], [88, 34], [96, 74], [26, 80], [60, 14], [46, 98]];
  return (
    <Svg viewBox="0 0 120 130" label={label} {...p}>
      {leaves}
      {berries.map(([x, y], i) => <g key={i}><circle cx={x} cy={y} r="4.2" className="f-red" /><circle cx={x - 1.2} cy={y - 1.2} r="1.2" className="f-white" opacity="0.8" /></g>)}
      <path d="M60 100 L38 126 L50 116 L60 122 L70 116 L82 126 Z" className="f-red2" />
      <path d="M60 104 C40 88 34 108 44 112 C52 114 58 108 60 104 C62 108 68 114 76 112 C86 108 80 88 60 104Z" className="f-red" />
      <circle cx="60" cy="106" r="5" className="f-red2" />
    </Svg>
  );
}

export function Holly({ label, ...p }: ArtProps) {
  const leaf = 'M0 0 C10 -22 22 -26 30 -18 C34 -26 46 -28 50 -18 C60 -22 66 -10 60 -2 C68 4 62 16 52 14 C52 24 40 28 34 20 C26 28 12 24 12 14 C2 16 -4 8 0 0Z';
  return (
    <Svg viewBox="0 0 120 90" label={label} {...p}>
      <g transform="translate(58 52) rotate(-24)"><path d={leaf} className="f-green" /><path d="M2 2 H48" className="s-green-dark" strokeWidth="1.5" fill="none" /></g>
      <g transform="translate(62 52) scale(-1 1) rotate(-24)"><path d={leaf} className="f-green2" /><path d="M2 2 H48" className="s-green-dark" strokeWidth="1.5" fill="none" /></g>
      <circle cx="54" cy="56" r="8" className="f-red" /><circle cx="68" cy="60" r="8" className="f-red" /><circle cx="60" cy="68" r="8" className="f-red2" />
      <circle cx="51" cy="53" r="2.2" className="f-white" opacity="0.8" /><circle cx="65" cy="57" r="2.2" className="f-white" opacity="0.8" />
    </Svg>
  );
}

export function Mistletoe({ label, ...p }: ArtProps) {
  const leaf = (x: number, y: number, r: number, k: string) => <ellipse key={k} cx={x} cy={y} rx="7" ry="17" transform={`rotate(${r} ${x} ${y})`} className={Number(r) > 0 ? 'f-green' : 'f-green2'} />;
  return (
    <Svg viewBox="0 0 120 110" label={label} {...p}>
      <path d="M60 20 C60 50 58 70 60 96" className="s-wood" strokeWidth="3" fill="none" strokeLinecap="round" />
      <path d="M60 60 C40 52 30 44 24 36 M60 60 C80 52 90 44 96 36 M60 80 C46 76 38 74 30 70 M60 80 C74 76 82 74 90 70" className="s-wood" strokeWidth="2.4" fill="none" strokeLinecap="round" />
      {leaf(22, 30, -40, 'a')}{leaf(98, 30, 40, 'b')}{leaf(26, 66, -70, 'c')}{leaf(94, 66, 70, 'd')}
      <circle cx="54" cy="60" r="5.5" className="f-white s-green-dark" strokeWidth="0.8" /><circle cx="66" cy="60" r="5.5" className="f-white s-green-dark" strokeWidth="0.8" /><circle cx="60" cy="70" r="5.5" className="f-white s-green-dark" strokeWidth="0.8" />
      <path d="M60 94 C44 80 38 100 48 104 C54 106 58 100 60 94 C62 100 66 106 72 104 C82 100 76 80 60 94Z" className="f-red" />
      <circle cx="60" cy="95" r="3.4" className="f-red2" />
    </Svg>
  );
}

export function Bauble({ tone = 'red', label, ...p }: ArtProps & { tone?: 'red' | 'blue' | 'gold' }) {
  return (
    <Svg viewBox="0 0 60 80" label={label} {...p}>
      <path d="M30 2 V12" className="s-gold" strokeWidth="2" fill="none" />
      <rect x="23" y="10" width="14" height="9" rx="2" className="f-gold" />
      <circle cx="30" cy="48" r="26" className={`f-${tone}`} />
      <path d="M8 40 Q30 56 52 36 M6 54 Q30 70 54 50" className="s-white" strokeWidth="5" fill="none" opacity="0.85" />
      <ellipse cx="21" cy="36" rx="6" ry="9" transform="rotate(25 21 36)" className="f-white" opacity="0.35" />
    </Svg>
  );
}

export function CandyCane({ label, ...p }: ArtProps) {
  const d = 'M16 96 V34 C16 8 56 8 56 36';
  return (
    <Svg viewBox="0 0 72 104" label={label} {...p}>
      <path d={d} className="s-white" strokeWidth="13" fill="none" strokeLinecap="round" />
      <path d={d} className="s-red" strokeWidth="13" fill="none" strokeDasharray="7 9.5" />
      <path d={d} className="s-outline" strokeWidth="13" fill="none" strokeLinecap="round" />
    </Svg>
  );
}

const BULB_COLORS = ['red', 'gold', 'green', 'blue', 'white'];
export function StringLights({ label, count = 12, ...p }: ArtProps & { count?: number }) {
  const w = 1200;
  const pts = Array.from({ length: count }, (_, i) => {
    const x = (i + 0.5) * (w / count);
    return { x, y: 14 + Math.sin((i / count) * Math.PI * 2 * 2) * 6 + 10 };
  });
  return (
    <Svg viewBox={`0 0 ${w} 64`} preserveAspectRatio="xMidYMin slice" label={label} {...p}>
      <path d={`M0 12 ${pts.map((q, i) => `Q ${q.x - w / count / 2 + 8} ${q.y - 6} ${q.x} ${q.y - 4}`).join(' ')} T ${w} 12`} className="s-wire" strokeWidth="2" fill="none" />
      {pts.map((q, i) => (
        <g key={i} className={`bulb bulb-${BULB_COLORS[i % 5]}`} style={{ animationDelay: `${(i % 5) * 0.45}s` }}>
          <rect x={q.x - 4} y={q.y - 6} width="8" height="8" rx="1.5" className="f-metal" />
          <path d={`M${q.x - 6} ${q.y + 2} Q${q.x - 8} ${q.y + 26} ${q.x} ${q.y + 30} Q${q.x + 8} ${q.y + 26} ${q.x + 6} ${q.y + 2}Z`} className={`f-${BULB_COLORS[i % 5]}`} />
          <ellipse cx={q.x - 2} cy={q.y + 12} rx="1.8" ry="4" className="f-white" opacity="0.5" />
        </g>
      ))}
    </Svg>
  );
}

/* ------------------------------ amateur radio gear ------------------------------ */

/** Handheld transceiver (generic "HT" shape: rubber antenna, small display, keypad, side PTT). */
export function Handheld({ label, ...p }: ArtProps) {
  const keys = Array.from({ length: 12 }, (_, i) => ({ x: 27 + (i % 3) * 11, y: 102 + Math.floor(i / 3) * 10 }));
  return (
    <Svg viewBox="0 0 80 160" label={label} {...p}>
      <rect x="27" y="2" width="8" height="40" rx="4" className="f-dark" />
      <path d="M27 34 H35 M27 26 H35 M27 18 H35 M27 10 H35" className="s-panel" strokeWidth="1" />
      <rect x="40" y="22" width="9" height="16" rx="2" className="f-metal" /><rect x="52" y="26" width="6" height="12" rx="2" className="f-knob" />
      <rect x="18" y="38" width="44" height="116" rx="9" className="f-body" />
      <rect x="15" y="62" width="5" height="26" rx="2.5" className="f-knob" /><rect x="15" y="94" width="5" height="12" rx="2.5" className="f-panel" />
      <rect x="25" y="46" width="30" height="24" rx="3" className="f-panel" /><rect x="27.5" y="48.5" width="25" height="19" rx="1.5" className="f-screen" />
      <path d="M30 56 h12 M30 62 h18" className="s-screen-text" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="49" cy="53" r="1.6" className="f-red" />
      <path d="M27 76 h26 M27 80 h26 M27 84 h26 M27 88 h26" className="s-panel" strokeWidth="1.4" strokeLinecap="round" />
      {keys.map((k, i) => <rect key={i} x={k.x} y={k.y} width="9" height="7" rx="2" className="f-panel" />)}
      <path d="M24 148 h32" className="s-panel" strokeWidth="2" strokeLinecap="round" />
    </Svg>
  );
}

/** Desktop HF/VHF transceiver: big display, large VFO knob, row of buttons and smaller knobs. */
export function BaseRig({ label, ...p }: ArtProps) {
  return (
    <Svg viewBox="0 0 200 96" label={label} {...p}>
      <rect x="10" y="84" width="22" height="8" rx="2" className="f-dark" /><rect x="168" y="84" width="22" height="8" rx="2" className="f-dark" />
      <rect x="2" y="8" width="196" height="78" rx="9" className="f-body" />
      <rect x="2" y="8" width="196" height="12" rx="9" className="f-panel" opacity="0.5" />
      <rect x="12" y="24" width="96" height="38" rx="4" className="f-panel" /><rect x="15" y="27" width="90" height="32" rx="2.5" className="f-screen" />
      <text x="20" y="48" className="f-screen-text" fontSize="15.5" fontFamily="ui-monospace, Consolas, monospace" fontWeight="700">14.205.00</text>
      <path d="M20 54 h60" className="s-screen-text" strokeWidth="1.6" strokeDasharray="3 2.5" />
      <g className="f-knob"><circle cx="150" cy="52" r="26" /></g>
      <circle cx="150" cy="52" r="21" className="f-panel" /><circle cx="150" cy="52" r="20" className="s-metal" fill="none" strokeWidth="1" strokeDasharray="2 3" />
      <circle cx="158" cy="44" r="3.4" className="f-metal" />
      <g className="f-knob"><circle cx="120" cy="30" r="7" /><circle cx="120" cy="52" r="7" /><circle cx="182" cy="26" r="6" /><circle cx="182" cy="74" r="6" /></g>
      {[14, 32, 50, 68, 86].map((x) => <rect key={x} x={x} y="68" width="15" height="9" rx="2.4" className="f-panel" />)}
      <circle cx="106" cy="73" r="4" className="f-dark" /><circle cx="134" cy="22" r="1.8" className="f-red" /><circle cx="140" cy="22" r="1.8" className="f-green" />
    </Svg>
  );
}

/** Compact mobile (car/shack) transceiver with mic connector and mounting bracket. */
export function MobileRig({ label, ...p }: ArtProps) {
  return (
    <Svg viewBox="0 0 170 90" label={label} {...p}>
      <path d="M26 62 H144 L156 80 H14 Z" className="f-metal" />
      <rect x="10" y="14" width="150" height="50" rx="7" className="f-body" />
      <rect x="18" y="20" width="62" height="24" rx="3" className="f-panel" /><rect x="20.5" y="22.5" width="57" height="19" rx="2" className="f-screen" />
      <text x="25" y="38" className="f-screen-text" fontSize="14" fontFamily="ui-monospace, Consolas, monospace" fontWeight="700">145.500</text>
      <circle cx="104" cy="32" r="14" className="f-knob" /><circle cx="104" cy="32" r="10" className="f-panel" /><circle cx="108" cy="28" r="2.4" className="f-metal" />
      <circle cx="140" cy="26" r="6" className="f-knob" /><circle cx="140" cy="46" r="6" className="f-knob" />
      {[18, 32, 46, 60].map((x) => <rect key={x} x={x} y="49" width="11" height="7" rx="2" className="f-panel" />)}
      <circle cx="82" cy="53" r="6" className="f-dark" />
      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => <circle key={i} cx={82 + Math.cos((i / 8) * 6.283) * 3.6} cy={53 + Math.sin((i / 8) * 6.283) * 3.6} r="0.8" className="f-metal" />)}
    </Svg>
  );
}

/** Hand microphone with PTT bar and coiled cable. */
export function Microphone({ label, ...p }: ArtProps) {
  const coil = Array.from({ length: 6 }, (_, i) => `Q ${i % 2 ? 22 : 48} ${130 + i * 10 + 5} 35 ${130 + (i + 1) * 10}`).join(' ');
  return (
    <Svg viewBox="0 0 70 190" label={label} {...p}>
      <rect x="17" y="6" width="36" height="42" rx="16" className="f-metal" />
      <path d="M22 18 h26 M22 25 h26 M22 32 h26 M23 39 h24" className="s-dark" strokeWidth="1.6" strokeLinecap="round" />
      <rect x="18" y="44" width="34" height="86" rx="12" className="f-body" />
      <rect x="10" y="60" width="9" height="40" rx="4.5" className="f-knob" />
      <rect x="27" y="62" width="16" height="22" rx="3" className="f-panel" /><circle cx="35" cy="96" r="3" className="f-red" />
      <path d={`M35 130 ${coil} V186`} className="s-dark" strokeWidth="3" fill="none" strokeLinecap="round" />
    </Svg>
  );
}

/** Small static Yagi (side view): boom, reflector, driven element, directors and mast. */
export function Yagi({ label, ...p }: ArtProps) {
  const els = [[26, 78], [46, 66], [70, 56], [94, 52], [118, 48], [142, 44]];
  return (
    <Svg viewBox="0 0 170 130" label={label} {...p}>
      <path d="M10 56 H162" className="s-metal" strokeWidth="4" strokeLinecap="round" />
      {els.map(([x, h]) => <path key={x} d={`M${x} ${56 - h / 2} V${56 + h / 2}`} className="s-metal" strokeWidth="3" strokeLinecap="round" />)}
      <rect x="44" y="52" width="6" height="8" rx="1.5" className="f-dark" />
      <path d="M62 60 V124 M50 124 H74" className="s-metal" strokeWidth="4" strokeLinecap="round" fill="none" />
      <path d="M47 60 Q44 80 62 88" className="s-dark" strokeWidth="1.6" fill="none" />
      <path d="M0 0" /><path d={STAR} transform="translate(160 14) scale(0.9)" className="f-gold" />
    </Svg>
  );
}
