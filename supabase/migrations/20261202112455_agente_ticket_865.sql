-- Cambios de estructura aplicados por el Agente IA (ticket #865, neura-erp-esqueleto). Ya están en la base.

-- Categoría, versión, observaciones y datos del archivo para Planos y documentos del proyecto
alter table esqueletoerp.prod_proyecto_archivos add column if not exists categoria text not null default 'otro', add column if not exists version integer not null default 1, add column if not exists observaciones text, add column if not exists mime text, add column if not exists tamano_bytes bigint, add column if not exists created_by uuid, add column if not exists grupo_id uuid;
