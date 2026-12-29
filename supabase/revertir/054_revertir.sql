-- Deshace la 054: sin filtro de palabras. Lo que el coordinador ya quitó sigue sin verse.
do $$ declare r record; begin
  for r in select t.tgrelid::regclass as tabla from pg_trigger t where t.tgname = 'ab_revisar_texto' loop
    execute format('drop trigger if exists ab_revisar_texto on %s', r.tabla);
  end loop;
end $$;
drop policy if exists "imagenes_red_admin_ver" on storage.objects;
drop policy if exists "imagenes_red_admin_borrar" on storage.objects;
drop function if exists public.revisar_texto();
drop function if exists public.palabra_vigilada(text);
drop function if exists public.texto_llano(text);
drop function if exists public.foto_sin_revisar(text);
drop function if exists public.admin_contenido();
drop function if exists public.admin_resolver_contenido(uuid, boolean);
drop function if exists public.admin_palabras();
drop function if exists public.admin_palabra(text, text);
drop table if exists public.contenido_por_revisar;
drop table if exists public.palabras_vigiladas;
