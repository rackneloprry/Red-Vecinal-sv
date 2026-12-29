/** El script de index.html (modo oscuro) solo corre si su huella está en la política de vercel.json: si cambia, hay que actualizarla. */
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const leer = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
for (const [, js] of leer('index.html').matchAll(/<script>([\s\S]*?)<\/script>/g)) {
  const huella = `'sha256-${createHash('sha256').update(js).digest('base64')}'`
  if (!leer('vercel.json').includes(huella)) { console.error(`Falta ${huella} en Content-Security-Policy (vercel.json)`); process.exit(1) }
}
