/**
 * Storage de documentos de contratos. Bucket privado `contratos-archivos`.
 * Path: `{empresa_id}/{contrato_id}/{uuid}.{ext}`. Nunca se borran archivos.
 */
import type { AppSupabaseClient } from "@/lib/supabase/schema";

export const CONTRATOS_BUCKET = "contratos-archivos";
export const MAX_CONTRATO_BYTES = 20 * 1024 * 1024;

const EXT_BY_MIME: Record<string, string> = {
  "application/pdf": "pdf",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
};
export const ALLOWED_CONTRATO_MIME = new Set(Object.keys(EXT_BY_MIME));

let bucketEnsured = false;

export async function ensureContratosBucket(supabase: AppSupabaseClient): Promise<void> {
  if (bucketEnsured) return;
  try {
    const { data: existing } = await supabase.storage.getBucket(CONTRATOS_BUCKET);
    if (existing) { bucketEnsured = true; return; }
  } catch { /* fallthrough */ }
  const { error } = await supabase.storage.createBucket(CONTRATOS_BUCKET, {
    public: false, fileSizeLimit: MAX_CONTRATO_BYTES, allowedMimeTypes: [...ALLOWED_CONTRATO_MIME],
  });
  if (error && !/already exists|duplicate/i.test(error.message)) throw new Error(`No se pudo crear el bucket: ${error.message}`);
  bucketEnsured = true;
}

export function buildContratoPath(empresaId: string, contratoId: string, uuid: string, mime: string): string {
  return `${empresaId}/${contratoId}/${uuid}.${EXT_BY_MIME[mime] ?? "bin"}`;
}

export async function signContrato(supabase: AppSupabaseClient, path: string, downloadName?: string, ttl = 600): Promise<string | null> {
  try {
    const { data, error } = await supabase.storage.from(CONTRATOS_BUCKET).createSignedUrl(path, ttl, downloadName ? { download: downloadName } : undefined);
    if (error || !data?.signedUrl) return null;
    return data.signedUrl;
  } catch { return null; }
}

/** Sube un archivo como nueva versión vigente del contrato. */
export async function subirVersionContrato(
  sb: AppSupabaseClient,
  p: { empresaId: string; contratoId: string; file: File; nota: string | null; userId: string | null; userNombre: string | null },
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const { file } = p;
  if (!ALLOWED_CONTRATO_MIME.has(file.type)) return { ok: false, status: 400, error: "Formato no permitido. Usá PDF, Word o imagen (JPG, PNG, WebP)." };
  if (file.size > MAX_CONTRATO_BYTES) return { ok: false, status: 413, error: `El archivo es muy grande (máx. ${MAX_CONTRATO_BYTES / 1024 / 1024} MB).` };
  try { await ensureContratosBucket(sb); } catch (e) { console.error("[contratos] ensureBucket", e instanceof Error ? e.message : e); }

  const last = await sb.from("contrato_documentos").select("version").eq("empresa_id", p.empresaId).eq("contrato_id", p.contratoId).order("version", { ascending: false }).limit(1);
  const version = ((last.data?.[0] as { version: number } | undefined)?.version ?? 0) + 1;

  const path = buildContratoPath(p.empresaId, p.contratoId, crypto.randomUUID(), file.type);
  const up = await sb.storage.from(CONTRATOS_BUCKET).upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type, upsert: false });
  if (up.error) return { ok: false, status: 500, error: `No se pudo subir el archivo: ${up.error.message}` };

  const ins = await sb.from("contrato_documentos").insert({
    empresa_id: p.empresaId, contrato_id: p.contratoId, version, nombre: file.name, storage_path: path,
    mime: file.type, tamano: file.size, nota: p.nota, vigente: true, created_by: p.userId, created_by_nombre: p.userNombre,
  });
  if (ins.error) {
    try { await sb.storage.from(CONTRATOS_BUCKET).remove([path]); } catch { /* best-effort */ }
    return { ok: false, status: 400, error: ins.error.message };
  }
  // Las versiones anteriores se conservan (historial), solo dejan de ser la vigente.
  await sb.from("contrato_documentos").update({ vigente: false }).eq("empresa_id", p.empresaId).eq("contrato_id", p.contratoId).neq("version", version);
  await sb.from("contratos").update({ updated_at: new Date().toISOString() }).eq("empresa_id", p.empresaId).eq("id", p.contratoId);
  return { ok: true };
}
