import { NextRequest, NextResponse } from "next/server";
import { getTenantSupabaseFromAuthWithRol } from "@/lib/supabase/tenant-api";
import { isAdmin } from "@/lib/middleware/auth";
import { successResponse, errorResponse } from "@/lib/api/response";
import { API_ERRORS } from "@/lib/api/errors";
import type { AppSupabaseClient } from "@/lib/supabase/schema";
import { subirVersionContrato } from "@/lib/contratos/storage";

type Params = { params: Promise<{ id: string }> };

/** POST multipart (file, nota) — agrega una nueva versión del documento; las anteriores quedan en el historial. */
export async function POST(request: NextRequest, p: Params) {
  try {
    const { id } = await p.params;
    const ctx = await getTenantSupabaseFromAuthWithRol(request);
    if (!ctx) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const emp = ctx.auth.empresa_id;
    const sb = ctx.supabase as unknown as AppSupabaseClient;
    const c = await sb.from("contratos").select("id, confidencial").eq("empresa_id", emp).eq("id", id).maybeSingle();
    const row = c.data as { confidencial: boolean } | null;
    if (c.error || !row || (row.confidencial && !isAdmin(ctx.auth))) return NextResponse.json(errorResponse(API_ERRORS.NOT_FOUND), { status: 404 });

    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) return NextResponse.json(errorResponse("Elegí un archivo."), { status: 400 });
    const up = await subirVersionContrato(sb, {
      empresaId: emp, contratoId: id, file, nota: String(form.get("nota") ?? "").trim() || null,
      userId: (ctx.auth as { usuarioCatalogId?: string | null }).usuarioCatalogId ?? null,
      userNombre: ctx.auth.nombre ?? ctx.auth.user?.email ?? null,
    });
    if (!up.ok) return NextResponse.json(errorResponse(up.error), { status: up.status });
    return NextResponse.json(successResponse({ id }), { status: 201 });
  } catch (err) {
    return NextResponse.json(errorResponse(err instanceof Error ? err.message : "Error"), { status: 500 });
  }
}
