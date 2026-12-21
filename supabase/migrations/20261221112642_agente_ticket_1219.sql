-- Cambios de estructura aplicados por el Agente IA (ticket #1219, neura-erp-esqueleto). Ya están en la base.

-- Vincular cada nota de remisión con su factura de origen
alter table esqueletoerp.notas_remision add column if not exists factura_id uuid;

-- Buscar rápido las remisiones de una factura
create index if not exists notas_remision_factura_id_idx on esqueletoerp.notas_remision (factura_id);
