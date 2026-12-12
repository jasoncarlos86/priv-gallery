/** The app icon, drawn with plain shapes so it renders anywhere ImageResponse runs. */
export function Logo({ size }: { size: number }) {
  const s = (f: number) => Math.round(size * f);
  return (
    <div
      style={{
        width: size,
        height: size,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'linear-gradient(135deg, #1f6feb 0%, #a371f7 100%)'
      }}
    >
      {/* picture frame */}
      <div
        style={{
          width: s(0.56),
          height: s(0.44),
          border: `${Math.max(3, s(0.035))}px solid #ffffff`,
          borderRadius: s(0.07),
          display: 'flex',
          position: 'relative',
          overflow: 'hidden'
        }}
      >
        {/* sun */}
        <div
          style={{
            position: 'absolute',
            top: s(0.06),
            right: s(0.08),
            width: s(0.09),
            height: s(0.09),
            borderRadius: '50%',
            background: '#ffffff',
            display: 'flex'
          }}
        />
        {/* hills */}
        <div
          style={{
            position: 'absolute',
            bottom: -s(0.14),
            left: -s(0.04),
            width: s(0.36),
            height: s(0.3),
            borderRadius: '50%',
            background: '#ffffff',
            display: 'flex'
          }}
        />
        <div
          style={{
            position: 'absolute',
            bottom: -s(0.18),
            right: -s(0.08),
            width: s(0.36),
            height: s(0.3),
            borderRadius: '50%',
            background: '#ffffffcc',
            display: 'flex'
          }}
        />
      </div>
    </div>
  );
}