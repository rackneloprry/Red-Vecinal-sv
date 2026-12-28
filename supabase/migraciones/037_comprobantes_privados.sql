-- =============================================================================
-- Migración 037 · Comprobantes de transferencia privados. Re-ejecutable.
--   · Van al espacio privado "comprobantes", en la carpeta de quien los sube.
--   · Los abren: quien lo subió, quien atiende el negocio de ESE pedido y el coordinador.
--   · pedidos.comprobante_url guarda la ruta interna; las direcciones públicas de antes siguen sirviendo.
-- =============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('comprobantes', 'comprobantes', false, 2097152, array['image/webp','image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 2097152, allowed_mime_types = array['image/webp','image/jpeg'];

-- La carpeta tiene que ser la del cliente del pedido: apuntar a la foto de otro no abre nada
create or replace function public.puede_ver_comprobante(p_ruta text) returns boolean
language sql stable security definer set search_path = public as $$
  select split_part(p_ruta, '/', 1) = auth.uid()::text or es_admin()
      or exists (select 1 from pedidos p where p.comprobante_url = p_ruta and p.cliente_id::text = split_part(p_ruta, '/', 1) and puede_atender(p.comercio_id))
$$;
create index if not exists pedidos_comprobante_idx on public.pedidos (comprobante_url) where comprobante_url is not null;
revoke execute on function public.puede_ver_comprobante(text) from public, anon;
grant execute on function public.puede_ver_comprobante(text) to authenticated;

drop policy if exists "comprobantes_subir" on storage.objects;
drop policy if exists "comprobantes_leer" on storage.objects;
create policy "comprobantes_subir" on storage.objects for insert to authenticated
  with check (bucket_id = 'comprobantes' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "comprobantes_leer" on storage.objects for select to authenticated
  using (bucket_id = 'comprobantes' and public.puede_ver_comprobante(name));

-- Un pedido nuevo solo puede llevar un comprobante de quien lo hace
create or replace function public.comprobante_propio() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.comprobante_url is not null and new.comprobante_url not like 'http%' and split_part(new.comprobante_url, '/', 1) is distinct from new.cliente_id::text then
    raise exception 'El comprobante no es tuyo. Subilo de nuevo';
  end if;
  return new;
end $$;
revoke execute on function public.comprobante_propio() from public, anon, authenticated;
drop trigger if exists comprobante_propio on public.pedidos;
create trigger comprobante_propio before insert or update of comprobante_url on public.pedidos for each row execute function public.comprobante_propio();
