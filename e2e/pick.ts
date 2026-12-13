/** Helpers for the band and mode check chips in the booking dialogs. */
import type { Locator } from '@playwright/test';

async function setGroup(group: Locator, want: string[]) {
  for (const cb of await group.getByRole('checkbox').all()) {
    const name = ((await cb.evaluate((el) => (el.closest('label')?.querySelector('span:not(.mode-swatch):not(.band-swatch):not(.pick-hint)')?.textContent ?? ''))) as string).trim();
    const key = name.split(' (')[0]; // "20m (14 MHz)" -> "20m"
    const should = want.includes(key);
    if ((await cb.isChecked()) !== should && (await cb.isEnabled())) await cb.setChecked(should);
  }
}
/** Tick exactly these bands in the dialog (names without the frequency, e.g. "20m"). */
export const pickBands = (dlg: Locator, want: string[]) => setGroup(dlg.locator('fieldset.band-picker'), want);
/** Tick exactly these modes in the dialog. */
export const pickModesIn = (dlg: Locator, want: string[]) => setGroup(dlg.locator('fieldset.mode-picker:not(.band-picker)'), want);
