import { NextRequest, NextResponse } from "next/server";
import { getTenantSupabaseFromAuthWithRol } from "@/lib/supabase/tenant-api";
import { isAdmin } from "@/lib/middleware/auth";
import { successResponse, errorResponse } from "@/lib/api/response";
import { API_ERRORS } from "@/lib/api/errors";
import type { AppSupabaseClient } from "@/lib/supabase/schema";
import { subirVersionContrato } from "@/lib/contratos/storage";

const COLS = "id, tipo, titulo, proyecto_id, cliente_id, contratista_id, tercero_nombre, partes, fecha_contrato, descripcion, observaciones, confidencial, created_by_nombre, created_at, updated_at";
const TIPOS = new Set(["cliente", "contratista", "tercero"]);

type Row = Record<string, unknown>;

export async function GET(request: NextRequest) {
  try {
    const ctx = await getTenantSupabaseFromAuthWithRol(request);
    if (!ctx) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const emp = ctx.auth.empresa_id;
    const sb = ctx.supabase as unknown as AppSupabaseClient;
    const sp = new URL(request.url).searchParams;

    let q = sb.from("contratos").select(COLS).eq("empresa_id", emp).order("fecha_contrato", { ascending: false }).order("created_at", { ascending: false }).limit(500);
    if (!isAdmin(ctx.auth)) q = q.eq("confidencial", false);
    const tipo = sp.get("tipo"); if (tipo && TIPOS.has(tipo)) q = q.eq("tipo", tipo);
    const proyecto = sp.get("proyecto_id"); if (proyecto) q = q.eq("proyecto_id", proyecto);
    const cliente = sp.get("cliente_id"); if (cliente) q = q.eq("cliente_id", cliente);
    const contratista = sp.get("contratista_id"); if (contratista) q = q.eq("contratista_id", contratista);
    const desde = sp.get("desde"); if (desde) q = q.gte("fecha_contrato", desde);
    const hasta = sp.get("hasta"); if (hasta) q = q.lte("fecha_contrato", hasta);
    const { data, error } = await q;
    if (error) return NextResponse.json(errorResponse(error.message), { status: 400 });
    const rows = (data ?? []) as Row[];

    // Nombres de lo vinculado
    const ids = (k: string) => [...new Set(rows.map((r) => r[k] as string | null).filter((x): x is string => !!x))];
    const [pr, cl, co] = await Promise.all([
      ids("proyecto_id").length ? sb.from("prod_proyectos").select("id, codigo, nombre").eq("empresa_id", emp).in("id", ids("proyecto_id")) : Promise.resolve({ data: [] }),
      ids("cliente_id").length ? sb.from("clientes").select("id, nombre").eq("empresa_id", emp).in("id", ids("cliente_id")) : Promise.resolve({ data: [] }),
      ids("contratista_id").length ? sb.from("prod_contratistas").select("id, nombre").eq("empresa_id", emp).in("id", ids("contratista_id")) : Promise.resolve({ data: [] }),
    ]);
    const mp = (a: unknown, f: (r: Row) => string) => new Map(((a ?? []) as Row[]).map((r) => [String(r.id), f(r)]));
    const proyectos = mp(pr.data, (r) => `${r.codigo} · ${r.nombre}`);
    const clientes = mp(cl.data, (r) => String(r.nombre ?? ""));
    const contratistas = mp(co.data, (r) => String(r.nombre ?? ""));

    const contratos = rows.map((r) => ({
      ...r,
      proyecto_nombre: r.proyecto_id ? proyectos.get(String(r.proyecto_id)) ?? null : null,
      cliente_nombre: r.cliente_id ? clientes.get(String(r.cliente_id)) ?? null : null,
      contratista_nombre: r.contratista_id ? contratistas.get(String(r.contratista_id)) ?? null : null,
    }));
    return NextResponse.json(successResponse({ contratos, puede_confidencial: isAdmin(ctx.auth) }));
  } catch (err) {
    return NextResponse.json(errorResponse(err instanceof Error ? err.message : "Error"), { status: 500 });
  }
}

/** POST multipart: datos del contrato + file (primera versión del documento). */
export async function POST(request: NextRequest) {
  try {
    const ctx = await getTenantSupabaseFromAuthWithRol(request);
    if (!ctx) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const emp = ctx.auth.empresa_id;
    const sb = ctx.supabase as unknown as AppSupabaseClient;
    const form = await request.formData();
    const s = (k: string) => String(form.get(k) ?? "").trim();

    const tipo = s("tipo");
    if (!TIPOS.has(tipo)) return NextResponse.json(errorResponse("Elegí el tipo de contrato."), { status: 400 });
    const titulo = s("titulo");
    if (!titulo) return NextResponse.json(errorResponse("El título es obligatorio."), { status: 400 });
    const fecha = s("fecha_contrato");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return NextResponse.json(errorResponse("La fecha del contrato es obligatoria."), { status: 400 });
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) return NextResponse.json(errorResponse("Adjuntá el documento del contrato."), { status: 400 });
    if (tipo === "cliente" && !s("cliente_id")) return NextResponse.json(errorResponse("Elegí el cliente."), { status: 400 });
    if (tipo === "contratista" && !s("contratista_id")) return NextResponse.json(errorResponse("Elegí el contratista."), { status: 400 });
    if (tipo === "tercero" && !s("tercero_nombre")) return NextResponse.json(errorResponse("Indicá el nombre del tercero."), { status: 400 });

    const userId = (ctx.auth as { usuarioCatalogId?: string | null }).usuarioCatalogId ?? null;
    const userNombre = ctx.auth.nombre ?? ctx.auth.user?.email ?? null;
    const ins = await sb.from("contratos").insert({
      empresa_id: emp, tipo, titulo,
      proyecto_id: s("proyecto_id") || null,
      cliente_id: tipo === "cliente" ? s("cliente_id") : null,
      contratista_id: tipo === "contratista" ? s("contratista_id") : null,
      tercero_nombre: tipo === "tercero" ? s("tercero_nombre") : null,
      partes: s("partes") || null, fecha_contrato: fecha,
      descripcion: s("descripcion") || null, observaciones: s("observaciones") || null,
      confidencial: isAdmin(ctx.auth) && s("confidencial") === "1",
      created_by: userId, created_by_nombre: userNombre,
    }).select("id").single();
    if (ins.error || !ins.data) return NextResponse.json(errorResponse(ins.error?.message ?? "No se pudo guardar."), { status: 400 });
    const contratoId = (ins.data as { id: string }).id;

    const up = await subirVersionContrato(sb, { empresaId: emp, contratoId, file, nota: "Versión inicial", userId, userNombre });
    if (!up.ok) {
      await sb.from("contratos").delete().eq("empresa_id", emp).eq("id", contratoId); // contrato recién creado, sin documentos
      return NextResponse.json(errorResponse(up.error), { status: up.status });
    }
    return NextResponse.json(successResponse({ id: contratoId }), { status: 201 });
  } catch (err) {
    return NextResponse.json(errorResponse(err instanceof Error ? err.message : "Error"), { status: 500 });
  }
}
