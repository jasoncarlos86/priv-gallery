'use client';

import { Moon, Sun, SunMoon } from 'lucide-react';
import { pointOf, useTheme } from './theme';

/** One press flips light and dark. */
export default function ThemeSwitch({ label = false }: { label?: boolean }) {
  const { dark, set } = useTheme();
  const text = dark ? 'Switch to light' : 'Switch to dark';
  return (
    <button type="button" className={label ? 'btn' : 'icon-btn'} data-tour="theme" onClick={e => set(dark ? 'light' : 'dark', pointOf(e))} title={text} aria-label={text}>
      {dark ? <Sun size={22} /> : <Moon size={22} />}{label && (dark ? 'Light' : 'Dark')}
    </button>
  );
}

/** Light, dark, or follow the device. */
export function ThemePicker() {
  const { choice, set } = useTheme();
  return (
    <div className="seg" role="group" aria-label="Theme">
      <button type="button" aria-pressed={choice === 'light'} onClick={e => set('light', pointOf(e))}><Sun size={16} /> Light</button>
      <button type="button" aria-pressed={choice === 'dark'} onClick={e => set('dark', pointOf(e))}><Moon size={16} /> Dark</button>
      <button type="button" aria-pressed={choice === 'auto'} onClick={e => set('auto', pointOf(e))}><SunMoon size={16} /> Auto</button>
    </div>
  );
}
