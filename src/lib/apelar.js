/** Motivos para apelar una reseña (migración 052). "ofensiva" solo si el negocio puede leer el comentario. */
export const MOTIVOS_APELAR = { falsa: 'No pasó lo que dice', ofensiva: 'Es ofensiva', competencia: 'Es de la competencia', otro_negocio: 'Es de otro negocio', otro: 'Otro motivo' }
export const ESTADO_APELACION = { pendiente: 'Apelada. Te avisamos cuando se revise', corregida: 'La persona la corrigió. Se está revisando', se_queda: 'Se revisó y se queda', se_quita: 'Se quitó. Ya no cuenta' }
