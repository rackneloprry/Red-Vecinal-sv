/** Íconos propios de comida de aquí, que la colección (lucide) no trae. Mismo tamaño y trazo que los demás. */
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

/** Pupusas apiladas, disparejas y con salsa, en un plato. */
export const Pupusa = (p) => (
  <Icono {...p}>
    <ellipse cx="12.700" cy="6.200" rx="8.400" ry="3.600" transform="rotate(-4 12.700 6.200)" />
    <path d="M3 9.900c.2 2.200 3.900 3.800 8.500 3.800 4.500 0 8.100-1.500 8.500-3.600" transform="rotate(2 12 12)" />
    <path d="M4.500 13.900c.9 1.900 4.200 3.200 8.200 3.200s7.300-1.300 8.100-3.200" transform="rotate(-2 12 15)" />
    <path d="M1 17.300h1.700c1.200 2.300 4.900 3.900 9.300 3.900s8.100-1.600 9.300-3.900H23" />
    <path fill="#dc2626" stroke="none" d="M7.300 6.700c.1-1.600 2.100-1.200 3.300-2 1.300-.9 2.700-.9 3.800-.3 1.100.6 3.300 0 3.700 1.100.5 1.200-1.200 1.700-2.400 2-1.200.3-1.700 1.300-3.100 1.300-1.300 0-1.700-.8-2.900-.8-1.300 0-2.500-.1-2.400-1.300Z" />
  </Icono>
)
