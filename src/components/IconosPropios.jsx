/** Íconos propios de cosas de aquí, que la colección (lucide) no trae. Mismo tamaño y trazo que los demás. */
const Icono = ({ className = 'h-5 w-5', strokeWidth = 1.8, children, ...props }) => (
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

/** Pupusas apiladas con salsa, en un plato cuadrado. */
export const Pupusa = (p) => (
  <Icono {...p}>
    <ellipse cx="12" cy="4.600" rx="7.300" ry="2.900" />
    <path d="M4.700 8.300c0 1.600 3.300 2.900 7.300 2.900s7.300-1.300 7.300-2.900" />
    <path d="M4.700 12c0 1.600 3.300 2.900 7.300 2.900s7.300-1.300 7.300-2.900" />
    <path d="M3 15.300 1.100 20.200c-.4 1 .2 1.900 1.300 1.900h19.200c1.100 0 1.700-.9 1.300-1.900L21 15.300" />
    <path fill="#dc2626" stroke="none" transform="translate(12 4.600) scale(.8) translate(-12.700 -6.300)" d="M7.300 6.700c.1-1.600 2.100-1.200 3.300-2 1.300-.9 2.700-.9 3.800-.3 1.100.6 3.300 0 3.700 1.100.5 1.200-1.200 1.700-2.400 2-1.200.3-1.700 1.300-3.100 1.300-1.300 0-1.700-.8-2.900-.8-1.300 0-2.500-.1-2.400-1.300Z" />
  </Icono>
)

/** Vendedor ambulante: carretón con sombrilla. */
export const Carreton = (p) => (
  <Icono {...p}>
    <path d="M3.500 8.500C4 4.800 7.500 2 12 2s8 2.800 8.500 6.500Z" />
    <path d="M12 8.500V13" />
    <path d="M3 13h18v3.500a1.500 1.500 0 0 1-1.500 1.500h-15A1.500 1.500 0 0 1 3 16.500Z" />
    <circle cx="7.500" cy="20" r="2" />
    <circle cx="16.500" cy="20" r="2" />
  </Icono>
)
