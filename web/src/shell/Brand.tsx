import { useSite } from '@/lib/site'

/** The site's own logo if there is one, otherwise the small envelope in its colors. */
export function Mark({ size = 30 }: { size?: number }) {
  const { logoUrl, folds } = useSite((s) => s.brand)
  if (logoUrl) return <img src={logoUrl} alt="" style={{ height: size, maxWidth: size * 3.2, objectFit: 'contain' }} />
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <defs><clipPath id="mark"><rect x="4" y="11" width="56" height="42" rx="8" /></clipPath></defs>
      <rect x="4" y="11" width="56" height="42" rx="8" fill="#000" />
      <g clipPath="url(#mark)" fill="none" strokeWidth="9">
        <path d="M64 6 34 33" stroke={folds[1]} />
        <path d="M64 60 34 33" stroke={folds[2]} />
        <path d="m0 60 34-27" stroke={folds[3]} />
        <path d="m0 6 34 27" stroke={folds[0]} />
      </g>
      <rect x="5.500" y="12.500" width="53" height="39" rx="6.500" fill="none" stroke="#fff" strokeWidth="3" />
    </svg>
  )
}

export function Brand({ size }: { size?: number }) {
  const name = useSite((s) => s.brand.name)
  return (
    <span className="brand">
      <Mark size={size} />
      <span className="cut">{name}</span>
    </span>
  )
}
