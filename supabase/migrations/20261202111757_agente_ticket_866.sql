-- Cambios de estructura aplicados por el Agente IA (ticket #866, neura-erp-esqueleto). Ya están en la base.

-- Tabla de contratos (clientes, contratistas, terceros)
create table if not exists esqueletoerp.contratos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null,
  tipo text not null check (tipo in ('cliente','contratista','tercero')),
  titulo text not null,
  proyecto_id uuid null,
  cliente_id uuid null,
  contratista_id uuid null,
  tercero_nombre text null,
  partes text null,
  fecha_contrato date not null,
  descripcion text null,
  observaciones text null,
  confidencial boolean not null default false,
  created_by uuid null,
  created_by_nombre text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
grant INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER on "esqueletoerp".contratos to anon;
grant INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER on "esqueletoerp".contratos to authenticated;
grant INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER on "esqueletoerp".contratos to service_role;

-- Historial de documentos y versiones de cada contrato
create table if not exists esqueletoerp.contrato_documentos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null,
  contrato_id uuid not null references esqueletoerp.contratos(id),
  version integer not null default 1,
  nombre text not null,
  storage_path text not null,
  mime text null,
  tamano bigint null,
  nota text null,
  vigente boolean not null default true,
  created_by uuid null,
  created_by_nombre text null,
  created_at timestamptz not null default now()
);
grant INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER on "esqueletoerp".contrato_documentos to anon;
grant INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER on "esqueletoerp".contrato_documentos to authenticated;
grant INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER on "esqueletoerp".contrato_documentos to service_role;

-- Índice de listado
create index if not exists contratos_empresa_idx on esqueletoerp.contratos (empresa_id, fecha_contrato desc);
