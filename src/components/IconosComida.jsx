/** Íconos propios de comida de aquí, que la colección (lucide) no trae. Mismo tamaño y trazo que los demás. */
const Icono = ({ className = 'h-5 w-5', strokeWidth = 2, children, ...props }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true" {...props}>{children}</svg>
)

export const Tortillas = (p) => (
  <Icono {...p}>
    <path d="M9 2.500c-1.200 1.500 1.200 2.500 0 4M15 2.500c-1.200 1.500 1.200 2.500 0 4" />
    <ellipse cx="12" cy="12" rx="9.500" ry="2.800" />
    <path d="M2.500 16c0 1.600 4.300 2.800 9.500 2.800s9.500-1.200 9.500-2.800" />
    <path d="M2.500 19.800c0 1.600 4.300 2.700 9.500 2.700s9.500-1.100 9.500-2.700" />
  </Icono>
)

/** Pupusa con curtido encima. */
export const Pupusa = (p) => (
  <Icono {...p}>
    <path d="M2.500 15c0-2.300 4.200-3.800 9.500-3.800s9.500 1.500 9.500 3.800v2.200c0 2.300-4.200 3.800-9.500 3.800s-9.500-1.500-9.500-3.800Z" />
    <path d="M6 11.800C5 8.500 7.500 7 9 8.200 8.800 4.500 13 3.500 14 6.500c2.300-1.200 4.800 1.500 4 5.300" />
    <path d="M10.500 11.200c0-1.300.5-2 1.500-2.500" />
  </Icono>
)
