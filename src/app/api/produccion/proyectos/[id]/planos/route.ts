import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { getTenantSupabaseFromAuth } from "@/lib/supabase/tenant-api";
import { successResponse, errorResponse } from "@/lib/api/response";
import { API_ERRORS } from "@/lib/api/errors";
import type { AppSupabaseClient } from "@/lib/supabase/schema";

type Params = { params: Promise<{ id: string }> };

const BUCKET = "produccion-planos";
const MAX_BYTES = 25 * 1024 * 1024;
export const CATEGORIAS_PLANOS = ["corte", "armado", "despiece", "herrajes", "piezas_materiales", "otro"] as const;

let bucketOk = false;
async function ensureBucket(sb: AppSupabaseClient) {
  if (bucketOk) return;
  try { const { data } = await sb.storage.getBucket(BUCKET); if (data) { bucketOk = true; return; } } catch { /* sigue */ }
  const { error } = await sb.storage.createBucket(BUCKET, { public: false, fileSizeLimit: MAX_BYTES });
  if (error && !/already exists|duplicate/i.test(error.message)) throw new Error(`No se pudo crear el bucket: ${error.message}`);
  bucketOk = true;
}

type Fila = {
  id: string; nombre: string; storage_path: string; categoria: string; version: number; grupo_id: string | null;
  observaciones: string | null; tamano_bytes: number | null; created_by_nombre: string | null; created_at: string;
};

/** GET — lista los documentos del proyecto (todas las versiones) con enlace de descarga. */
export async function GET(request: NextRequest, p: Params) {
  try {
    const { id } = await p.params;
    const ctx = await getTenantSupabaseFromAuth(request);
    if (!ctx) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const emp = ctx.auth.empresa_id;
    const sb = ctx.supabase as unknown as AppSupabaseClient;
    const q = await sb.from("prod_proyecto_archivos")
      .select("id, nombre, storage_path, categoria, version, grupo_id, observaciones, tamano_bytes, created_by_nombre, created_at")
      .eq("empresa_id", emp).eq("proyecto_id", id).order("created_at", { ascending: false });
    if (q.error) return NextResponse.json(errorResponse(q.error.message), { status: 400 });
    const filas = (q.data ?? []) as unknown as Fila[];
    const out = await Promise.all(filas.map(async (f) => {
      let url: string | null = null;
      try {
        const s = await sb.storage.from(BUCKET).createSignedUrl(f.storage_path, 3600, { download: f.nombre });
        url = s.data?.signedUrl ?? null;
      } catch { /* sin url */ }
      return { ...f, grupo_id: f.grupo_id ?? f.id, url };
    }));
    return NextResponse.json(successResponse({ archivos: out }));
  } catch (err) {
    return NextResponse.json(errorResponse(err instanceof Error ? err.message : "Error"), { status: 500 });
  }
}

/** POST — sube un archivo (multipart: file, categoria, observaciones, grupo_id opcional = nueva versión). */
export async function POST(request: NextRequest, p: Params) {
  try {
    const { id } = await p.params;
    const ctx = await getTenantSupabaseFromAuth(request);
    if (!ctx) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const emp = ctx.auth.empresa_id;
    const sb = ctx.supabase as unknown as AppSupabaseClient;

    const pq = await sb.from("prod_proyectos").select("id").eq("empresa_id", emp).eq("id", id).maybeSingle();
    if (pq.error || !pq.data) return NextResponse.json(errorResponse(API_ERRORS.NOT_FOUND), { status: 404 });

    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) return NextResponse.json(errorResponse("Elegí un archivo."), { status: 400 });
    if (file.size > MAX_BYTES) return NextResponse.json(errorResponse("El archivo es muy grande (máx. 25 MB)."), { status: 413 });
    const catRaw = String(form.get("categoria") ?? "otro");
    let categoria = (CATEGORIAS_PLANOS as readonly string[]).includes(catRaw) ? catRaw : "otro";
    const observaciones = String(form.get("observaciones") ?? "").trim() || null;
    const grupoIn = String(form.get("grupo_id") ?? "").trim();

    let grupoId: string = randomUUID();
    let version = 1;
    const nuevoId = randomUUID();
    if (grupoIn) {
      const prev = await sb.from("prod_proyecto_archivos").select("id, grupo_id, version, categoria")
        .eq("empresa_id", emp).eq("proyecto_id", id).or(`grupo_id.eq.${grupoIn},id.eq.${grupoIn}`);
      const rows = (prev.data ?? []) as unknown as { id: string; grupo_id: string | null; version: number; categoria: string }[];
      if (rows.length === 0) return NextResponse.json(errorResponse("No se encontró el documento a versionar."), { status: 404 });
      grupoId = rows[0].grupo_id ?? rows[0].id;
      version = Math.max(...rows.map((r) => Number(r.version) || 1)) + 1;
      categoria = rows[0].categoria;
    } else {
      grupoId = nuevoId;
    }

    try { await ensureBucket(sb); } catch (e) { console.error("[planos] ensureBucket", e instanceof Error ? e.message : e); }
    const ext = (file.name.match(/\.([A-Za-z0-9]{1,8})$/)?.[1] ?? "bin").toLowerCase();
    const path = `${emp}/${id}/${categoria}/${nuevoId}.${ext}`;
    const up = await sb.storage.from(BUCKET).upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type || "application/octet-stream", upsert: false });
    if (up.error) return NextResponse.json(errorResponse(`No se pudo subir el archivo: ${up.error.message}`), { status: 500 });

    const ins = await sb.from("prod_proyecto_archivos").insert({
      id: nuevoId, empresa_id: emp, proyecto_id: id, nombre: file.name, storage_path: path, tipo: categoria, categoria,
      version, grupo_id: grupoId, observaciones, mime: file.type || null, tamano_bytes: file.size,
      created_by: ctx.auth.usuarioCatalogId ?? null, created_by_nombre: ctx.auth.user?.email ?? null,
    }).select("id").single();
    if (ins.error) {
      try { await sb.storage.from(BUCKET).remove([path]); } catch { /* best-effort */ }
      return NextResponse.json(errorResponse(ins.error.message), { status: 400 });
    }
    return NextResponse.json(successResponse({ id: nuevoId, version }), { status: 201 });
  } catch (err) {
    return NextResponse.json(errorResponse(err instanceof Error ? err.message : "Error"), { status: 500 });
  }
}
