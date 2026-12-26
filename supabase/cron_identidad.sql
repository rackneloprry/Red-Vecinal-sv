-- Ejecutar una vez, después de desplegar: supabase functions deploy limpiar-identidad --no-verify-jwt
-- Cambiar la dirección si el proyecto es otro.
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule('limpiar-identidad', '15 9 * * *',
  $$select net.http_post(url := 'https://siuglottopdgvkscmoqf.supabase.co/functions/v1/limpiar-identidad')$$);
