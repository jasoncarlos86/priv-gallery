/** The mark: a pin's round head seen from above, casting an aperture's shadow. */
export default function Mark({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden focusable="false">
      <circle cx="20" cy="20" r="20" fill="var(--primary)" />
      <g fill="none" stroke="var(--primary-foreground)" strokeWidth="2.6" strokeLinecap="round">
        <circle cx="20" cy="20" r="11.4" />
        {[0, 60, 120, 180, 240, 300].map(a => <path key={a} d="M20 8.6 26.4 19.6" transform={`rotate(${a} 20 20)`} />)}
      </g>
    </svg>
  );
}
