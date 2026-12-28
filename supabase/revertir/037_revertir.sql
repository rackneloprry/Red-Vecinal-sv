-- Deshace la 037. No borra fotos: el espacio "comprobantes" queda privado y guardado.
-- Antes, volver la página a la versión anterior: la nueva necesita este espacio.
drop trigger if exists comprobante_propio on public.pedidos;
drop function if exists public.comprobante_propio();
drop policy if exists "comprobantes_subir" on storage.objects;
-- "comprobantes_leer" se conserva para poder abrir los comprobantes que ya se subieron.
