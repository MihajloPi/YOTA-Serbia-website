/**
 * THEME CONTRACT (see .claude/agents/architect.md, "Theme contract").
 * The app imports this module only through web/src/lib/themeSlots.tsx, which tolerates any missing export,
 * so an alternate theme may omit any decoration. The only thing a theme MUST provide is the CSS token set in theme.css.
 */
import './theme.css';
export const THEME_NAME = 'midwinter-ham-xmas';
export { ThemeBackdrop } from './ThemeBackdrop';
export { Snow } from './Snow';
export { RadioWaves } from './RadioWaves';
export { Antenna } from './Antenna';
export { BrandMark } from './BrandMark';
export { MorseDivider } from './MorseDivider';
export {
  Star, ChristmasTree, Wreath, Holly, Mistletoe, Bauble, CandyCane, StringLights,
  Handheld, BaseRig, MobileRig, Microphone, Yagi,
} from './art';
export { HeroScene, GearShowcase, FooterArt, AuthArt, EmptyArt, CandyDivider } from './scenes';
