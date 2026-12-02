import { NextRequest, NextResponse } from "next/server";
import { getTenantSupabaseFromAuth } from "@/lib/supabase/tenant-api";
import { successResponse, errorResponse } from "@/lib/api/response";
import { API_ERRORS } from "@/lib/api/errors";

/** Listas para los selectores de Contratos: proyectos, clientes y contratistas. */
export async function GET(request: NextRequest) {
  try {
    const ctx = await getTenantSupabaseFromAuth(request);
    if (!ctx) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const emp = ctx.auth.empresa_id;
    const [p, c, k] = await Promise.all([
      ctx.supabase.from("prod_proyectos").select("id, codigo, nombre").eq("empresa_id", emp).order("created_at", { ascending: false }).limit(1000),
      ctx.supabase.from("clientes").select("id, nombre").eq("empresa_id", emp).is("deleted_at", null).order("nombre").limit(2000),
      ctx.supabase.from("prod_contratistas").select("id, nombre").eq("empresa_id", emp).order("nombre"),
    ]);
    return NextResponse.json(successResponse({
      proyectos: ((p.data ?? []) as { id: string; codigo: string; nombre: string }[]).map((x) => ({ id: x.id, nombre: `${x.codigo} · ${x.nombre}` })),
      clientes: ((c.data ?? []) as { id: string; nombre: string | null }[]).map((x) => ({ id: x.id, nombre: x.nombre ?? "(sin nombre)" })),
      contratistas: ((k.data ?? []) as { id: string; nombre: string }[]).map((x) => ({ id: x.id, nombre: x.nombre })),
    }));
  } catch (err) {
    return NextResponse.json(errorResponse(err instanceof Error ? err.message : "Error"), { status: 500 });
  }
}
