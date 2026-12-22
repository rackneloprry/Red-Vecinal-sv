/**
 * Palabras con las que la gente describe su negocio, para encontrar la subcategoría
 * aunque no use el nombre oficial ("peluches" → Peluches y juguetes, "chapoda" → Jardinería).
 * Se buscan sin tildes y en minúscula; basta con que la palabra empiece igual.
 */
import { normalizar } from './formato.js'

export const PALABRAS_RUBRO = {
  'tortilleria-molino': 'tortillas tortilleria molino nixtamal masa maiz',
  pupuseria: 'pupusas pupuseria curtido',
  'comida-casera': 'comida almuerzos almuerzo cena desayunos desayuno comedor sopas gallina casamiento platos',
  antojitos: 'antojitos yuca pasteles empanadas tamales nuegados elotes atol riguas enchiladas panes con pollo',
  tamales: 'tamales tamal pisques',
  reposteria: 'pasteles pastel queques cake reposteria postres galletas cupcakes',
  'pan-de-la-tarde': 'pan panaderia pan dulce frances semitas quesadilla',
  'refrescos-hielo': 'frescos minutas charamuscas hielo jugos licuados sorbetes helados paletas granizadas',
  tienda: 'tienda abarrotes granos basicos arroz frijoles azucar aceite chucherias golosinas dulces snacks',
  'frutas-verduras': 'frutas verduras legumbres mercado',
  'pollo-huevos-carnes': 'pollo huevos carne carnes embutidos chorizo queso lacteos cremeria',
  'agua-purificada': 'agua garrafones purificada',
  'gas-propano': 'gas cilindros propano chimbos',
  'limpieza-granel': 'limpieza detergente jabon lejia cloro desinfectante granel',
  'recargas-pagos': 'recargas saldo pagos colectores remesas',
  'libreria-escolar': 'libreria utiles cuadernos lapices papeleria',
  impresiones: 'impresiones fotocopias copias imprimir',
  'tramites-digitales': 'tramites citas formularios internet',
  'diseno-eventos': 'diseno invitaciones tarjetas banners lonas',
  'ropa-americana': 'ropa americana paca usada segunda',
  'ropa-nueva-catalogo': 'ropa nueva catalogo vestidos blusas camisas pantalones lenceria pijamas ropa de bebe',
  uniformes: 'uniformes escolares',
  calzado: 'zapatos calzado tenis sandalias',
  accesorios: 'accesorios bisuteria aretes collares pulseras bolsos carteras relojes lentes gorras',
  cosmeticos: 'cosmeticos perfumes maquillaje cremas avon esika natura belleza productos',
  albanileria: 'albanil albanileria construccion repellos pisos ceramica',
  fontaneria: 'fontanero fontaneria tuberias chorros agua potable',
  electricidad: 'electricista electricidad instalaciones electricas luz',
  pintura: 'pintor pintura casas paredes',
  jardineria: 'jardinero jardineria chapoda grama arboles poda',
  'reparacion-electrodomesticos': 'arreglo reparo reparacion electrodomesticos refrigeradoras lavadoras cocinas microondas aire acondicionado',
  'reparacion-celulares': 'arreglo reparo celulares telefonos computadoras laptops reparacion pantallas tecnico',
  manitas: 'todero instalaciones arreglos varios cerrajero soldadura',
  'limpieza-casas': 'limpieza casas domestica',
  'lavado-planchado': 'lavado planchado ropa lavanderia',
  'lavado-muebles': 'lavado muebles colchones sofas alfombras',
  'cuido-ninos': 'ninera cuido ninos guarderia',
  'cuido-adultos': 'cuido adultos mayores ancianos enfermeria',
  'arreglos-ropa': 'arreglos ropa costurera ruedos',
  confeccion: 'confeccion costura modista sastre vestidos medida',
  'bordado-sublimado': 'bordado sublimado tazas camisetas estampado serigrafia',
  'refuerzo-escolar': 'refuerzo escolar tareas',
  'clases-particulares': 'clases particulares matematicas ingles tutorias',
  'clases-habilidades': 'musica computacion manualidades guitarra piano',
  barberia: 'barberia barbero cortes pelo hombre',
  'salon-casero': 'salon belleza tintes cabello peinados alisados',
  'cortes-domicilio': 'cortes domicilio',
  unas: 'unas manicure pedicure acrilicas',
  'pestanas-cejas': 'pestanas cejas',
  'maquillaje-peinado': 'maquillaje peinado eventos novias quinceaneras',
  masajes: 'masajes terapia spa',
  'carwash-local': 'carwash lavado carros autos',
  'carwash-domicilio': 'detallado carros domicilio polarizado',
  'paseo-cuido': 'paseo perros mascotas cuido',
  'bano-corte': 'bano corte perros grooming veterinaria',
  'concentrado-accesorios': 'concentrado comida perros gatos mascotas accesorios veterinaria',
  'alquiler-mobiliario': 'alquiler sillas mesas toldos canopy',
  pinatas: 'pinatas dulceros cumpleanos',
  decoracion: 'decoracion globos eventos fiestas',
  'animacion-sonido': 'sonido inflables payasos animacion dj brincolines',
  'fletes-mudanzas': 'fletes mudanzas pickup pick acarreo',
  mandaditos: 'mandados mandaditos moto delivery motorista',
  'transporte-escolar': 'transporte escolar microbus',
  'peluches-juguetes': 'peluches peluche juguetes munecas munecos carritos ositos juegos',
  'regalos-detalles': 'regalos detalles arreglos flores rosas floristeria globos cajas sorpresa desayunos sorpresa',
  'manualidades-artesanias': 'manualidades artesanias tejidos crochet hecho a mano bisuteria artesanal velas jabones',
  'variedades-bazar': 'variedades bazar todo a dolar cosas del hogar plasticos trastes miscelanea',
  'alquiler-casas': 'alquiler alquilo renta rento casa casas apartamento apartamentos vivienda',
  'alquiler-cuartos': 'alquiler alquilo renta rento cuarto cuartos mesones meson habitacion habitaciones pieza',
  'alquiler-locales': 'alquiler alquilo renta rento local locales bodega bodegas oficina negocio',
  'alquiler-cocheras': 'alquiler renta cochera cocheras parqueo garaje estacionamiento',
  'alquiler-vehiculos': 'alquiler renta rento camion camiones pickup pick microbus carro vehiculo viajes',
  'alquiler-herramientas': 'alquiler renta herramientas maquinaria andamios mezcladora hidrolavadora escaleras taladro',
  'alquiler-trajes': 'alquiler renta trajes vestidos disfraces smoking quinceanera graduacion boda',
  'viajes-excursiones': 'viajes excursiones paseos microbus turismo playa',
  'compras-mercado': 'compras mercado encargos mandados central de abastos',
  'tortas-licuados': 'tortas licuados batidos sorbete sorbeteria helados leche frozen frozen granizadas jugos',
}

const sinTildes = (t) => normalizar(t).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
const VACIAS = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'y', 'o', 'en', 'a', 'con', 'por', 'para', 'un', 'una', 'vendo', 'venta', 'ventas', 'hago', 'ofrezco', 'servicio', 'servicios', 'negocio', 'mi', 'tengo'])

/** Subcategorías que coinciden con lo que la persona escribió, las mejores primero. */
export function sugerirRubros(texto, subcategorias, pestanas, limite = 5) {
  const palabras = sinTildes(texto).split(' ').filter((p) => p.length >= 3 && !VACIAS.has(p))
  if (!palabras.length) return []
  const raiz = (p) => p.replace(/(es|s)$/, '') // "peluches" ≈ "peluche"
  return subcategorias
    .filter((s) => s.activa !== false && pestanas.includes(s.categoria?.pestana_app) && !s.slug.startsWith('otros-'))
    .map((s) => {
      const nombre = sinTildes(`${s.nombre} ${s.categoria?.nombre ?? ''}`).split(' ')
      const extra = sinTildes(PALABRAS_RUBRO[s.slug] ?? '').split(' ')
      // Cuantas más palabras coinciden, mejor; a igual número, pesa más el nombre oficial
      let puntos = 0
      for (const p of palabras) {
        const r = raiz(p)
        if (nombre.some((w) => w.startsWith(r) || (w.length >= 4 && r.startsWith(raiz(w))))) puntos += 12
        else if (extra.some((w) => w.startsWith(r) || (w.length >= 4 && r.startsWith(raiz(w))))) puntos += 10
      }
      return { s, puntos }
    })
    .filter((x) => x.puntos > 0)
    .sort((a, b) => b.puntos - a.puntos || a.s.nombre.length - b.s.nombre.length)
    .slice(0, limite)
    .map((x) => x.s)
}

/** "peluches y juguetes" → "Peluches y juguetes" */
export const capitalizar = (t) => { const x = String(t ?? '').trim(); return x ? x[0].toUpperCase() + x.slice(1) : x }
