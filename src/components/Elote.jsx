/** Elote: aquí las tortillas son de maíz, y la colección de íconos solo trae trigo. Mismo trazo que lucide. */
export default function Elote({ className = 'h-5 w-5', strokeWidth = 2, ...props }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true" {...props}>
      <path d="M12 2c-2.5 0-4 3-4 7v3.5M12 2c2.5 0 4 3 4 7v3.5" />
      <path d="M12 22c-5 0-8-4-8-11 4 .5 8 4 8 11Z" />
      <path d="M12 22c5 0 8-4 8-11-4 .5-8 4-8 11Z" />
      <path d="M12 6v.01M10.6 9.2v.01M13.4 9.2v.01M12 12.2v.01" />
    </svg>
  )
}
