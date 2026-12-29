/**
 * Fotos de muestra para los negocios de EJEMPLO, para ver cómo queda un perfil con fotos.
 * Son de Pexels: uso libre, también comercial, sin obligación de dar crédito (pexels.com/license).
 * No se guardan en la base: si el negocio sube una foto suya, se ve la suya.
 * El número es el de la foto en Pexels; vercel.json la sirve desde nuestra dirección, así el teléfono
 * del vecino no se conecta a otro sitio. Se dejan sin foto los productos que no tienen una que corresponda.
 */
const F = {
  '0583b38d-80e9-431a-afae-95afaf2f3560': [19781592, { 'Almuerzo de pollo': 27846446, 'Almuerzo de carne': 28292008, Sopa: 34822475, 'Tamales de gallina': 14179987, 'Tamales pisques': 29465179 }],
  '3995b7b3-a1f1-4764-b312-7f48daad5dd8': [3082785, { 'Pan francés': 28826563, 'Pan dulce': 12097596 }],
  'cdb8ba6b-4330-4067-a78e-7b82e5fb533b': [14714031, { 'Pastel tres': 5859948, Cupcakes: 4981623, Porción: 37748387 }],
  '7db4a191-3c85-48a4-ab6d-920b5582a4a9': [30005123, { 'Pupusa revuelta': 9216207, 'Pupusa de queso': 30005123, Horchata: 34477395, Combo: 33490827 }],
  'ecd3d887-ae89-4ba3-8a13-08ade718e92d': [37321079, { Tomate: 36094858, Cebolla: 33256563, Guineos: 30893278, Huevos: 2889375 }],
  '9c8275a1-b221-4772-ada2-912165ac2be6': [21558698, { Huevos: 4110225, Arroz: 36346840 }],
  '7cd6b03b-5e1c-4747-8375-c4dc0585ae42': [16625037, { 'Tortillas (': 12031516, 'Tortillas grandes': 33539389, Masa: 12334113, 'Tamal de elote': 10949543 }],
  'e8e9b33f-36e4-43a7-8296-a3ce375fdaa9': [4717526, { 'Toldo grande': 33995724 }],
  'cdc79d4d-8e8b-4251-a37e-bf20c580115b': [1319459, { 'Corte de cabello': 32329615, 'Corte y barba': 10024234, Diseño: 33448216 }],
  '4f54380d-fa68-46ed-8a29-bee8b4a0deec': [28995189, { 'Lavado sencillo': 4870724, 'Lavado completo': 32667420 }],
  'dd603d86-6548-4fb0-95b6-9a098a3ef213': [12276522, { Repellar: 38561969, Afinar: 5691637, Levantar: 19688828, Pegar: 11806476, 'Cambiar lámina': 10443918, 'Remodelar baño': 6835174 }],
  'cc18a8e8-a735-48b7-89ff-4bf15996e41f': [19145879, { 'Baño de perro': 6131161, 'Baño y corte': 6816850 }],
  'cef2eb9e-f62c-467a-b7de-03e91a6b5a72': [18655878, { 'Flete dentro': 7873720, 'Flete a San': 27689900, 'Mudanza pequeña': 4554242, 'Mudanza de casa': 7203775 }],
  'a7ca5108-206d-4e3d-8d0e-a738265c5e44': [6419128, { Revisión: 16509869, 'Reparar fuga': 36215888, 'Cambiar grifo': 861414, 'Instalar lavamanos': 15591111, 'Instalar inodoro': 7031719, 'Cambiar tomacorriente': 5691588, 'Instalar lámpara': 33792074, 'Cambiar breaker': 33694019 }],
  '62e14607-ab26-46f2-b7bc-10fd1daa6c27': [30663291, { 'Impresión blanco': 11833899, 'Impresión a color': 7014409, Cuaderno: 627530 }],
  '7a59b6bc-aa72-496e-9a0e-4c4eef6bed42': [30021734, { Camisa: 6068961, Pantalón: 2129970, Tenis: 11545378 }],
  'cba6e433-4427-44f5-9789-8831aa80005b': [3997384, { Manicure: 4677846, 'Uñas acrílicas': 10632142, Pedicure: 17056222, Pestañas: 7755523 }],
}
// Trabajos hechos de los oficios de ejemplo
const T = {
  'dd603d86-6548-4fb0-95b6-9a098a3ef213': [12276522, 6835174, 11806476, 19688828, 38561969, 10443918],
  'a7ca5108-206d-4e3d-8d0e-a738265c5e44': [15591111, 7031719, 33792074, 5691588, 6419128],
  'cef2eb9e-f62c-467a-b7de-03e91a6b5a72': [18655878, 7203775, 7873720, 27689900],
  'e8e9b33f-36e4-43a7-8296-a3ce375fdaa9': [4717526, 33995724, 15621210],
}
const url = (n) => (n ? `/fotos-demo/${n}` : null)

/** Pone las fotos de muestra en el catálogo ya cargado (solo en los de ejemplo y donde no haya foto propia). */
export function conFotosDemo({ comercios, porComercio }) {
  const productos = { ...porComercio }
  return {
    comercios: comercios.map((c) => {
      const f = c.es_demo && F[c.id]
      if (!f) return c
      productos[c.id] = (porComercio[c.id] ?? []).map((p) => (p.imagen_url ? p : { ...p, imagen_url: url(Object.entries(f[1]).find(([k]) => p.nombre.startsWith(k))?.[1]) }))
      return { ...c, logo_url: c.logo_url ?? url(f[0]), fotos_trabajos: c.fotos_trabajos?.length ? c.fotos_trabajos : (T[c.id] ?? []).map(url) }
    }),
    porComercio: productos,
  }
}
