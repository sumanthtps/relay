// A compact landscape for the two editions. Keep all text in the DOM.
export function DiaSky({ night }: { night: boolean }) {
  const id = night ? 'evening' : 'dawn'
  const palette = night
    ? ['#191d44', '#605795', '#e7a59c', '#524783', '#38375f', '#262844']
    : ['#70475e', '#e68865', '#ffce81', '#bf6558', '#884354', '#452c45']
  return (
    <svg className="dia-sky" viewBox="0 0 600 190" preserveAspectRatio="xMaxYMid slice" aria-hidden>
      <defs>
        <linearGradient id={id + '-sky'} x2="0" y2="1">
          {palette.slice(0, 3).map((c, i) => (
            <stop key={c} offset={i / 2} stopColor={c} />
          ))}
        </linearGradient>
        <radialGradient id={id + '-glow'}>
          <stop stopColor={night ? '#e6e2ff' : '#ffda83'} stopOpacity=".65" />
          <stop offset="1" stopColor="#ffc07b" stopOpacity="0" />
        </radialGradient>
        <filter id={id + '-grain'}>
          <feTurbulence type="fractalNoise" baseFrequency=".67" numOctaves="3" stitchTiles="stitch" />
        </filter>
      </defs>
      <path fill={'url(#' + id + '-sky)'} d="M0 0h600v190H0z" />
      <circle cx="428" cy="87" r="142" fill={'url(#' + id + '-glow)'} />
      {night ? (
        <>
          <path fill="#fff5dc" d="M439 32a31 31 0 1 0 26 43 33 33 0 0 1-26-43Z" />
          {Array.from({ length: 51 }, (_, i) => (
            <circle
              key={i}
              cx={180 + ((i * 127) % 420)}
              cy={7 + ((i * i * 79) % 109)}
              r={i % 7 === 0 ? 1.1 : 0.6}
              fill="#fff"
              opacity={i % 3 === 0 ? 1 : 0.58}
            />
          ))}
          <path d="M345 33l2 6 6 2-6 2-2 6-2-6-6-2 6-2zm170 26 1 4 4 1-4 1-1 4-1-4-4-1 4-1z" fill="#fff5d8" />
        </>
      ) : (
        <>
          <circle cx="428" cy="92" r="39" fill="#fff1bc" />
          <path
            fill="none"
            stroke="#522d3a"
            strokeWidth="1.6"
            strokeLinecap="round"
            d="M500 51q6 -1 10 4 2-6 9-7m-51-15q4 0 7 3 2-4 6-5m43 37q4-1 7 3 2-4 6-5"
          />
        </>
      )}
      <path fill={palette[3]} d="M0 70L149 112 236 79 265 87 291 83 358 106 395 101 443 114 482 97 496 99 546 76 556 79 600 60V190H0Z" />
      <path fill={palette[4]} d="M0 102Q80 64 218 109T428 133C503 123 539 90 600 84V190H0Z" />
      <path fill={palette[5]} d="M0 96C120 70 206 118 269 124S357 167 426 159 534 115 600 127V190H0Z" />
      <path fill="#191827" opacity=".78" d="M0 100C176 93 236 133 328 161S493 178 600 137V190H0Z" />
      <path filter={'url(#' + id + '-grain)'} opacity=".13" d="M0 0h600v190H0z" />
    </svg>
  )
}
