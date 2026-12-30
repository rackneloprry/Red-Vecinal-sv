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

/** Una pupusa en su plato, con las manchitas del comal, para espacios pequeños. */
export const Pupusa = (p) => (
  <Icono {...p}>
    <path d="M9.500 3.500c-1.100 1.400 1.100 2.300 0 3.700M14.500 3.500c-1.100 1.400 1.100 2.300 0 3.700" />
    <ellipse cx="12" cy="12" rx="7.500" ry="2.600" />
    <path d="M4.500 12v2.400c0 1.500 3.400 2.700 7.500 2.700s7.500-1.200 7.500-2.700V12" />
    <path d="M1.500 15.500c0 3.400 4.700 6 10.500 6s10.500-2.600 10.500-6" />
  </Icono>
)
/** La pupusa servida en un plato de barro, con salsa escurrida, su tazoncito de curtido y el frasco de salsa atrás: más ancho que alto, para cuadros grandes. */
export const PupusasServidas = (p) => (
  <Icono {...p} viewBox="-.7 2.300 40.400 28" strokeWidth={1.8}>
    {/* Frasco de salsa, atrás: se corta donde lo tapan la pupusa y el curtido */}
    <path fill="#dc2626" stroke="none" d="M21.400 9.500h6v5.200l-3.300 2.400-1.300-1.600-1.400-1.100Z" />
    <path d="M21.100 3.700h6.600M21.900 3.700v1.500c-1.200.6-1.800 1.500-1.800 2.700v6.100M26.900 3.700v1.500c1.200.6 1.800 1.500 1.800 2.700v6.100" />
    <path d="M10.800 7.400c-1.200 1.500 1.200 2.500 0 4M16.200 7.400c-1.200 1.500 1.200 2.500 0 4" />
    <ellipse cx="13.500" cy="17" rx="9" ry="3.100" />
    <path d="M4.500 17v2.900c0 1.700 4 3.100 9 3.100s9-1.400 9-3.100V17" />
    <path d="M17.300 17.600h1.300M18 15.900h.01" strokeWidth={1.5} />
    <path fill="#dba400" stroke="none" d="M26.100 17.500c0-2 1.800-2.700 2.700-1.800.8-1.600 2.600-1.600 3.100 0 1-.8 2 0 1.400 1.800Z" />
    <path d="M25.300 18.100h8.900c0 2.900-1.800 4.600-4.450 4.600s-4.450-1.700-4.450-4.600Z" />
    <path className="plato-barro" d="M2.700 17.600C1.100 18.800.2 20.200.2 21.700c0 3.900 8.600 7 19.300 7s19.300-3.100 19.300-7c0-1.500-.9-2.900-2.500-4.100" />
    <path fill="#dc2626" stroke="none" d="M15.300 16.500c0-.8-1.700-1.200-3.600-1.100-2.300.1-4.700.6-4.800 1.500 0 .5.300.8.700 1v4.900c0 .9-2.300 1-2.300 1.900 0 .7 1.500 1 3.700 1s3.900-.3 3.900-1c0-.9-2.500-1-2.500-1.900v-3.300c0-.7 1.200-.7 1.200 0v.9a1.050 1.050 0 0 0 2.100 0v-2.300c0-.5.300-.6.700-.7.600-.200.900-.5.900-.9Z" />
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
