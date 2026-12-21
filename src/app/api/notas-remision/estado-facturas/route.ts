import { NextRequest, NextResponse } from "next/server";
import { getTenantSupabaseFromAuth } from "@/lib/supabase/tenant-api";
import { successResponse, errorResponse } from "@/lib/api/response";
import { API_ERRORS } from "@/lib/api/errors";

/**
 * GET /api/notas-remision/estado-facturas
 * Por cada factura que tiene remisiones: cuántas y si quedó totalmente o parcialmente remitida.
 * Las remisiones rechazadas no cuentan. Las facturas que no aparecen están pendientes.
 */
export async function GET(request: NextRequest) {
  try {
    const ctx = await getTenantSupabaseFromAuth(request);
    if (!ctx) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const { supabase, auth } = ctx;

    const nq = await supabase
      .from("notas_remision")
      .select("id, factura_id, prueba")
      .eq("empresa_id", auth.empresa_id)
      .not("factura_id", "is", null)
      .neq("estado", "rechazada");
    if (nq.error) throw new Error(nq.error.message);
    const notas = (nq.data ?? []) as { id: string; factura_id: string; prueba: boolean }[];
    if (notas.length === 0) return NextResponse.json(successResponse({ estados: {} }));

    const facIds = Array.from(new Set(notas.map((n) => n.factura_id)));
    const [fi, ni] = await Promise.all([
      supabase.from("facturas_exportacion_items").select("factura_id, producto_id, cantidad").eq("empresa_id", auth.empresa_id).in("factura_id", facIds),
      supabase.from("notas_remision_items").select("nota_remision_id, producto_id, cantidad").in("nota_remision_id", notas.map((n) => n.id)),
    ]);
    if (fi.error || ni.error) throw new Error((fi.error ?? ni.error)?.message);

    const facturado = new Map<string, number>(); // factura|producto
    let sinProducto = new Set<string>();
    for (const x of (fi.data ?? []) as { factura_id: string; producto_id: string | null; cantidad: number }[]) {
      if (!x.producto_id) { sinProducto = sinProducto.add(x.factura_id); continue; }
      const k = `${x.factura_id}|${x.producto_id}`;
      facturado.set(k, (facturado.get(k) ?? 0) + Number(x.cantidad));
    }
    const notaFactura = new Map(notas.map((n) => [n.id, n]));
    const remitido = new Map<string, number>();
    for (const x of (ni.data ?? []) as { nota_remision_id: string; producto_id: string; cantidad: number }[]) {
      const n = notaFactura.get(x.nota_remision_id);
      if (!n) continue;
      const k = `${n.factura_id}|${x.producto_id}`;
      remitido.set(k, (remitido.get(k) ?? 0) + Number(x.cantidad));
    }

    const estados: Record<string, { estado: "parcial" | "total"; remisiones: number }> = {};
    for (const fid of facIds) {
      const claves = Array.from(facturado.keys()).filter((k) => k.startsWith(`${fid}|`));
      const completo = claves.length > 0 && claves.every((k) => (remitido.get(k) ?? 0) + 1e-9 >= (facturado.get(k) ?? 0));
      estados[fid] = { estado: completo ? "total" : "parcial", remisiones: notas.filter((n) => n.factura_id === fid).length };
    }
    return NextResponse.json(successResponse({ estados }));
  } catch (err) {
    return NextResponse.json(errorResponse(err instanceof Error ? err.message : "Error"), { status: 500 });
  }
}
