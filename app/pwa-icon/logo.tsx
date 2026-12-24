/** The app icon: the same mark as in the app (components/Mark.tsx), on a full square so phones can round it. */
export function Logo({ size }: { size: number }) {
  const blades = [0, 60, 120, 180, 240, 300]
    .map(a => `<path d="M20 11.4 25 20" transform="rotate(${a} 20 20)"/>`).join('');
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#d2233a"/>` +
    `<g fill="none" stroke="#fff" stroke-width="2.1" stroke-linecap="round"><circle cx="20" cy="20" r="9"/>${blades}</g></svg>`;
  return <img width={size} height={size} alt="" src={`data:image/svg+xml;base64,${btoa(svg)}`} />;
}
