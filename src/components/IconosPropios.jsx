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

const pila = (
  <>
    <ellipse cx="12" cy="12" rx="9.500" ry="2.800" />
    <path d="M2.500 16c0 1.600 4.300 2.800 9.500 2.800s9.500-1.200 9.500-2.800" />
    <path d="M2.500 19.800c0 1.600 4.300 2.700 9.500 2.700s9.500-1.100 9.500-2.700" />
    <path fill="#dc2626" stroke="none" d="M4.200 12c0-1.500 3.500-2.400 7.800-2.400s7.800.9 7.800 2.400c0 .7-.6 1.200-1.500 1.500v1.700a1.200 1.200 0 0 1-2.400 0c0-.8-1.500-.8-1.500 0v4.100a1.400 1.400 0 0 1-2.800 0v-3.300c0-.9-1.600-.9-1.600 0a1.300 1.300 0 0 1-2.600 0v-1.800c-1.900-.3-3.200-1.100-3.200-2.200Z" />
  </>
)
const vapor = <path d="M9 2.500c-1.200 1.500 1.200 2.500 0 4M15 2.500c-1.200 1.500 1.200 2.500 0 4" />

/** Pupusas con salsa escurrida (para espacios pequeños). */
export const Pupusa = (p) => <Icono {...p}>{vapor}{pila}</Icono>
/** Las mismas servidas en bandeja, con su tazoncito de curtido: más ancho que alto, para cuadros grandes. */
export const PupusasServidas = (p) => (
  <Icono {...p} viewBox="-.2 -1.500 38.400 30" strokeWidth={1.8}>
    <g transform="translate(1.500 -1.300)">{vapor}{pila}</g>
    <path fill="#dba400" stroke="none" d="M26.900 15.600c0-2.100 1.900-2.900 2.900-1.900.8-1.700 2.700-1.700 3.200 0 1.100-.8 2.100 0 1.500 1.900Z" />
    <path d="M26 16.200h9.500c0 3.100-1.900 4.900-4.750 4.900S26 19.300 26 16.200Z" />
    <path d="M.9 23.800l1.700 2.600c.4.500.9.800 1.500.800h29.800c.6 0 1.100-.3 1.500-.800l1.700-2.600" />
  </Icono>
)

const senora = (
  <>
    <path d="M3.500 5h17l-1.400 3.200a1.500 1.500 0 0 1-1.400.900H6.300a1.500 1.500 0 0 1-1.400-.900Z" />
    <path d="M6 5a2 2 0 0 1 4-.3 2.200 2.200 0 0 1 4 0A2 2 0 0 1 18 5" />
    <path d="M10 9.300v1.200a2 2 0 0 0 4 0V9.300" />
    <path d="M12 13.700c-1.800 0-2.500.8-2.900 2.300L8 20h8l-1.100-4c-.4-1.500-1.100-2.300-2.900-2.300Z" />
    <path d="M10.500 20v2.200M13.500 20v2.200M14.500 14.600l3.300-1.300.7-4" />
  </>
)
const senor = (
  <>
    <path d="M.9 5h8.200" />
    <path fill="currentColor" d="M2.800 5l.4-2.300c.1-.6.500-.9 1-.9h1.600c.5 0 .9.300 1 .9L7.200 5" />
    <path d="M3 5.300v1.200a2 2 0 0 0 4 0V5.300" />
    <path d="M5 10.300V15l-2.300 6.800M5 15l2.500 3v3.800M5 11l3.500 2h2" />
    <path d="M10.500 11.500h11.500v5a1.500 1.500 0 0 1-1.500 1.500h-8.500a1.500 1.500 0 0 1-1.500-1.500Z" />
    <circle cx="16.250" cy="20" r="1.900" />
  </>
)

/** Los que pasan: la señora con el canasto en la cabeza (para espacios pequeños). */
export const Canasto = (p) => <Icono {...p}>{senora}</Icono>
/** El señor con sombrero y carretón. */
export const Carreton = (p) => <Icono {...p}>{senor}</Icono>
/** Los dos juntos: más ancho que alto, para el cuadro del inicio. */
export const LosQuePasan = (p) => <Icono {...p} viewBox="-.5 0 43 24" strokeWidth={1.7}>{senor}<g transform="translate(21 0)">{senora}</g></Icono>
