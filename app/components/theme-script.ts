/* Shared with theme.ts: the storage key and the two background colours must match. */
const KEY = 'g.theme';
const COLORS = { light: '#f2f4f7', dark: '#140e0f' };

/** Runs before the page paints (see layout.tsx), so the wrong theme never flashes. Keep it tiny. */
export const THEME_SCRIPT = `(function(){var c='auto';try{c=localStorage.getItem('${KEY}')||'auto'}catch(e){}var d=c==='dark'||(c!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches);var r=document.documentElement;r.dataset.theme=d?'dark':'light';var m=document.querySelector('meta[name=theme-color]');if(m)m.content=d?'${COLORS.dark}':'${COLORS.light}'})()`;
