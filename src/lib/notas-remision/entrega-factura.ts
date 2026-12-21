import { traerTodo } from "@/lib/comex/server";
import { armarBuscadorPorCodigo } from "@/lib/productos/buscar-por-codigo";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Sb = any;

export type LineaEntrega = {
  producto_id: string | null;
  descripcion: string;
  facturada: number;
  remitida: number;
  pendiente: number;
};

export type RemisionDeFactura = {
  id: string;
  numero: string;
  fecha: string;
  estado: string;
  prueba: boolean;
  total: number;
};

export type EstadoEntrega = "pendiente" | "parcial" | "total";

/** Líneas de la factura (agrupadas por producto) con lo facturado, remitido y pendiente. Las remisiones rechazadas no cuentan. */
export async function entregaDeFactura(
  supabase: Sb,
  empresaId: string,
  facturaId: string,
  prueba: boolean,
  excluirNotaId?: string
) {
  const it = await supabase
    .from("facturas_exportacion_items")
    .select("producto_id, codigo, descripcion, cantidad")
    .eq("empresa_id", empresaId)
    .eq("factura_id", facturaId)
    .order("orden");
  if (it.error) throw new Error(it.error.message);
  const lineas = (it.data ?? []) as { producto_id: string | null; codigo: string | null; descripcion: string; cantidad: number }[];
  let buscar: ReturnType<typeof armarBuscadorPorCodigo<{ id: string; sku: string | null }>> | null = null;
  if (lineas.some((x) => !x.producto_id && x.codigo)) {
    const prods = await traerTodo<{ id: string; sku: string | null }>((a, b) =>
      supabase.from("productos").select("id, sku").eq("empresa_id", empresaId).eq("activo", true).order("id").range(a, b)
    );
    buscar = armarBuscadorPorCodigo(prods);
  }

  const nq = await supabase
    .from("notas_remision")
    .select("id, numero, fecha, estado, prueba, created_at")
    .eq("empresa_id", empresaId)
    .eq("factura_id", facturaId)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });
  if (nq.error) throw new Error(nq.error.message);
  const notas = (nq.data ?? []) as { id: string; numero: string; fecha: string; estado: string; prueba: boolean }[];
  const ids = notas.map((n) => n.id);
  const itemsPorNota = new Map<string, Map<string, number>>();
  if (ids.length) {
    const iq = await supabase.from("notas_remision_items").select("nota_remision_id, producto_id, cantidad").in("nota_remision_id", ids);
    if (iq.error) throw new Error(iq.error.message);
    for (const x of (iq.data ?? []) as { nota_remision_id: string; producto_id: string; cantidad: number }[]) {
      const m = itemsPorNota.get(x.nota_remision_id) ?? new Map<string, number>();
      m.set(x.producto_id, (m.get(x.producto_id) ?? 0) + Number(x.cantidad));
      itemsPorNota.set(x.nota_remision_id, m);
    }
  }

  // Las notas de prueba (SIN VALOR) se controlan entre sí, aparte de las reales.
  const remitido = new Map<string, number>();
  const remisiones: RemisionDeFactura[] = [];
  for (const n of notas) {
    const m = itemsPorNota.get(n.id) ?? new Map<string, number>();
    const total = Array.from(m.values()).reduce((s, v) => s + v, 0);
    remisiones.push({ id: n.id, numero: n.numero, fecha: n.fecha, estado: n.estado, prueba: n.prueba === true, total });
    if (n.estado === "rechazada" || n.id === excluirNotaId || (n.prueba === true) !== prueba) continue;
    for (const [pid, c] of m) remitido.set(pid, (remitido.get(pid) ?? 0) + c);
  }

  const porProducto = new Map<string, LineaEntrega>();
  const sinVincular: LineaEntrega[] = [];
  for (const l of lineas) {
    const pid = l.producto_id ?? buscar?.(l.codigo)?.id ?? null;
    if (!pid) {
      sinVincular.push({ producto_id: null, descripcion: l.descripcion, facturada: Number(l.cantidad), remitida: 0, pendiente: 0 });
      continue;
    }
    const e = porProducto.get(pid) ?? { producto_id: pid, descripcion: l.descripcion, facturada: 0, remitida: 0, pendiente: 0 };
    e.facturada += Number(l.cantidad);
    porProducto.set(pid, e);
  }
  const items = Array.from(porProducto.values()).map((e) => {
    const r = remitido.get(e.producto_id as string) ?? 0;
    return { ...e, remitida: r, pendiente: Math.max(0, e.facturada - r) };
  });
  const hayRemitido = items.some((i) => i.remitida > 0);
  const hayPendiente = items.some((i) => i.pendiente > 0);
  const estado: EstadoEntrega = !hayRemitido ? "pendiente" : hayPendiente ? "parcial" : "total";
  return { items, sinVincular, remisiones, estado };
}

/** Devuelve un mensaje de error si lo que se quiere remitir supera lo pendiente de la factura; null si está bien. */
export function validarContraPendiente(
  items: LineaEntrega[],
  pedidos: { producto_id: string; cantidad: number }[]
): string | null {
  if (items.length > 0 && items.every((i) => i.pendiente <= 0)) {
    return "Esta factura ya fue remitida por completo: no se puede emitir otra nota de remisión.";
  }
  const pend = new Map(items.map((i) => [i.producto_id as string, i]));
  const acum = new Map<string, number>();
  for (const p of pedidos) acum.set(p.producto_id, (acum.get(p.producto_id) ?? 0) + Number(p.cantidad));
  for (const [pid, c] of acum) {
    const l = pend.get(pid);
    if (!l) return "Hay productos que no pertenecen a la factura de origen.";
    if (c > l.pendiente + 1e-9) {
      return `${l.descripcion}: se quieren remitir ${c} pero solo quedan ${l.pendiente} pendientes (facturado ${l.facturada}, ya remitido ${l.remitida}).`;
    }
  }
  return null;
}
