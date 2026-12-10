/** Compositions of the illustrations in art.tsx. Text (captions, labels) is always supplied by the app (i18n), never stored here. */
import type { ReactNode } from 'react';
import { BaseRig, Bauble, ChristmasTree, Handheld, Holly, Microphone, MobileRig, Mistletoe, StringLights, Wreath, Yagi, CandyCane, Star } from './art';

export function HeroScene({ label, className = '' }: { label?: string; className?: string }) {
  return (
    <svg className={`theme-hero-scene ${className}`} viewBox="0 0 560 410" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} focusable="false">
      <circle cx="280" cy="190" r="178" className="f-halo" opacity="0.05" />
      <circle cx="280" cy="190" r="128" className="f-halo" opacity="0.05" />
      <Star x="400" y="14" width="46" height="46" />
      <Star x="34" y="40" width="26" height="26" />
      <StringLights x="0" y="0" width="560" height="42" count={9} />
      <path d="M0 372 Q130 332 280 356 T560 346 V410 H0Z" className="f-snow" />
      <path d="M0 392 Q150 366 300 384 T560 376 V410 H0Z" className="f-snow2" />
      <ChristmasTree x="14" y="96" width="190" height="253" />
      <g className="s-metal"><path d="M470 150 V372" strokeWidth="5" strokeLinecap="round" /></g>
      <Yagi x="368" y="66" width="200" height="153" />
      <Wreath x="438" y="212" width="64" height="70" />
      <rect x="196" y="378" width="300" height="9" rx="3" className="f-wood" />
      <Handheld x="182" y="262" width="58" height="116" />
      <BaseRig x="248" y="292" width="212" height="88" />
      <Microphone x="470" y="296" width="36" height="82" />
      <Bauble tone="red" x="160" y="330" width="26" height="35" />
      <Holly x="130" y="336" width="66" height="50" />
    </svg>
  );
}

export interface GearCaptions { handheld: string; base: string; mobile: string; mic: string; antenna: string }
/** Bento tiles with the radio gear. Captions come from the app. */
export function GearShowcase({ captions, className = '' }: { captions: GearCaptions; className?: string }) {
  const tile = (cls: string, art: ReactNode, cap: string) => (
    <figure className={`gear-tile ${cls}`}>
      <div className="gear-art">{art}</div>
      <figcaption>{cap}</figcaption>
    </figure>
  );
  return (
    <div className={`gear-bento ${className}`}>
      {tile('t-hh', <Handheld />, captions.handheld)}
      {tile('t-base', <BaseRig />, captions.base)}
      {tile('t-mobile', <MobileRig />, captions.mobile)}
      {tile('t-mic', <Microphone />, captions.mic)}
      {tile('t-yagi', <Yagi />, captions.antenna)}
    </div>
  );
}

/** Footer decoration: string lights above a small row of festive + radio art. */
export function FooterArt() {
  return (
    <div className="theme-footer-art" aria-hidden="true">
      <StringLights count={14} />
      <div className="footer-row">
        <Holly /><Handheld /><Bauble tone="blue" /><MobileRig /><Mistletoe /><Microphone /><Bauble tone="gold" /><Wreath />
      </div>
    </div>
  );
}

/** Side art for login/register/verify pages. */
export function AuthArt() {
  return (
    <div className="theme-auth-art" aria-hidden="true">
      <ChristmasTree className="a-tree" />
      <Handheld className="a-hh" />
      <Holly className="a-holly" />
    </div>
  );
}

/** Empty-state illustration. */
export function EmptyArt({ kind = 'slots' }: { kind?: 'slots' | 'calendar' | 'gallery' }) {
  return (
    <div className="theme-empty-art" aria-hidden="true">
      {kind === 'gallery' ? (
        <><ChristmasTree className="e-wreath" /><Microphone className="e-hh" /><Wreath className="e-wreath" /></>
      ) : kind === 'slots' ? (
        <><Wreath className="e-wreath" /><Handheld className="e-hh" /><CandyCane className="e-cane" /></>
      ) : (
        <><Mistletoe className="e-wreath" /><Microphone className="e-hh" /></>
      )}
    </div>
  );
}

/** Candy-cane stripe divider (pure CSS, see theme.css). */
export function CandyDivider({ className = '' }: { className?: string }) {
  return <div className={`theme-candy ${className}`} role="presentation" aria-hidden="true" />;
}
