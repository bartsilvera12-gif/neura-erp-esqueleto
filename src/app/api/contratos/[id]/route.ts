import { NextRequest, NextResponse } from "next/server";
import { getTenantSupabaseFromAuthWithRol } from "@/lib/supabase/tenant-api";
import { isAdmin } from "@/lib/middleware/auth";
import { successResponse, errorResponse } from "@/lib/api/response";
import { API_ERRORS } from "@/lib/api/errors";
import type { AppSupabaseClient } from "@/lib/supabase/schema";
import { signContrato } from "@/lib/contratos/storage";

type Params = { params: Promise<{ id: string }> };
type Row = Record<string, unknown>;

async function cargar(request: NextRequest, id: string) {
  const ctx = await getTenantSupabaseFromAuthWithRol(request);
  if (!ctx) return { error: NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 }) } as const;
  const sb = ctx.supabase as unknown as AppSupabaseClient;
  const c = await sb.from("contratos").select("*").eq("empresa_id", ctx.auth.empresa_id).eq("id", id).maybeSingle();
  const row = c.data as Row | null;
  // Los contratos confidenciales no se revelan a usuarios no autorizados.
  if (c.error || !row || (row.confidencial === true && !isAdmin(ctx.auth))) return { error: NextResponse.json(errorResponse(API_ERRORS.NOT_FOUND), { status: 404 }) } as const;
  return { ctx, sb, row } as const;
}

/** GET — detalle del contrato con historial de documentos (links de descarga temporales). */
export async function GET(request: NextRequest, p: Params) {
  try {
    const { id } = await p.params;
    const r = await cargar(request, id);
    if ("error" in r) return r.error;
    const d = await r.sb.from("contrato_documentos").select("id, version, nombre, mime, tamano, nota, vigente, created_by_nombre, created_at, storage_path")
      .eq("empresa_id", r.ctx.auth.empresa_id).eq("contrato_id", id).order("version", { ascending: false });
    const documentos = await Promise.all(((d.data ?? []) as Row[]).map(async (x) => {
      const { storage_path, ...resto } = x;
      return { ...resto, url: await signContrato(r.sb, String(storage_path), String(x.nombre)) };
    }));
    return NextResponse.json(successResponse({ contrato: r.row, documentos }));
  } catch (err) {
    return NextResponse.json(errorResponse(err instanceof Error ? err.message : "Error"), { status: 500 });
  }
}

/** PUT — edita los datos del contrato (no hay borrado). */
export async function PUT(request: NextRequest, p: Params) {
  try {
    const { id } = await p.params;
    const r = await cargar(request, id);
    if ("error" in r) return r.error;
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const s = (k: string) => String(b[k] ?? "").trim();
    const titulo = s("titulo");
    if (!titulo) return NextResponse.json(errorResponse("El título es obligatorio."), { status: 400 });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s("fecha_contrato"))) return NextResponse.json(errorResponse("La fecha del contrato es obligatoria."), { status: 400 });
    const upd: Row = {
      titulo, proyecto_id: s("proyecto_id") || null, partes: s("partes") || null, fecha_contrato: s("fecha_contrato"),
      descripcion: s("descripcion") || null, observaciones: s("observaciones") || null, updated_at: new Date().toISOString(),
    };
    if (r.row.tipo === "tercero") upd.tercero_nombre = s("tercero_nombre") || null;
    if (isAdmin(r.ctx.auth)) upd.confidencial = b.confidencial === true;
    const u = await r.sb.from("contratos").update(upd).eq("empresa_id", r.ctx.auth.empresa_id).eq("id", id);
    if (u.error) return NextResponse.json(errorResponse(u.error.message), { status: 400 });
    return NextResponse.json(successResponse({ id }));
  } catch (err) {
    return NextResponse.json(errorResponse(err instanceof Error ? err.message : "Error"), { status: 500 });
  }
}
