import { NextRequest, NextResponse } from "next/server";
import { getTenantSupabaseFromAuth } from "@/lib/supabase/tenant-api";
import { successResponse, errorResponse } from "@/lib/api/response";
import { API_ERRORS } from "@/lib/api/errors";
import type { AppSupabaseClient } from "@/lib/supabase/schema";
import { filasStockDeposito, stockEnDeposito, type ProdStock } from "@/lib/comex/stock-deposito";
import { esInstanciaLR } from "@/lib/inventario/campos-lr";
import { entregaDeFactura, validarContraPendiente } from "@/lib/notas-remision/entrega-factura";

const COLS =
  "id, empresa_id, numero, fecha, emisor, ubicacion_origen_id, ubicacion_destino_id, motivo, estado, motivo_rechazo, aprobada_at, aprobada_por, transportista, ruc_transportista, conductor, ci_conductor, chapa, fecha_inicio_traslado, fecha_fin_traslado, observaciones, created_at, updated_at, destino_tipo, cliente_id, destino_nombre, destino_direccion, destino_ciudad, timbrado, marca_vehiculo, documento_origen, prueba";

type ItemIn = { producto_id: string; cantidad: number };

/**
 * GET /api/notas-remision — lista con filtros (?estado, ?origen, ?destino, ?buscar).
 */
export async function GET(request: NextRequest) {
  try {
    const ctx = await getTenantSupabaseFromAuth(request);
    if (!ctx) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const { supabase, auth } = ctx;
    const { searchParams } = new URL(request.url);

    let q = supabase
      .from("notas_remision")
      .select(COLS)
      .eq("empresa_id", auth.empresa_id)
      .order("created_at", { ascending: false });

    const estado = searchParams.get("estado");
    if (estado) q = q.eq("estado", estado);
    const origen = searchParams.get("origen");
    if (origen) q = q.eq("ubicacion_origen_id", origen);
    const destino = searchParams.get("destino");
    if (destino) q = q.eq("ubicacion_destino_id", destino);
    // Las notas de prueba no son documentos reales: se pueden dejar afuera.
    const modo = searchParams.get("modo");
    if (modo === "real") q = q.eq("prueba", false);
    if (modo === "prueba") q = q.eq("prueba", true);
    const buscar = (searchParams.get("buscar") ?? "").trim();
    if (buscar) q = q.or(`numero.ilike.%${buscar}%,emisor.ilike.%${buscar}%`);

    const { data, error } = await q;
    if (error) return NextResponse.json(errorResponse(error.message), { status: 400 });

    const nrs = (data ?? []) as Array<Record<string, unknown>>;
    if (nrs.length === 0) return NextResponse.json(successResponse({ notas_remision: [] }));

    const ids = nrs.map((r) => String(r.id));
    const itemsQ = await supabase
      .from("notas_remision_items")
      .select("nota_remision_id, producto_id, cantidad")
      .in("nota_remision_id", ids);
    if (itemsQ.error) throw new Error(itemsQ.error.message);
    const itemsByNr = new Map<string, Array<{ producto_id: string; cantidad: number }>>();
    for (const it of (itemsQ.data ?? []) as Array<{ nota_remision_id: string; producto_id: string; cantidad: number }>) {
      const arr = itemsByNr.get(it.nota_remision_id) ?? [];
      arr.push({ producto_id: it.producto_id, cantidad: Number(it.cantidad) });
      itemsByNr.set(it.nota_remision_id, arr);
    }

    const notas_remision = nrs.map((r) => ({
      ...r,
      items: itemsByNr.get(String(r.id)) ?? [],
    }));

    return NextResponse.json(successResponse({ notas_remision }));
  } catch (err) {
    return NextResponse.json(errorResponse(err instanceof Error ? err.message : "Error"), { status: 500 });
  }
}

/**
 * POST /api/notas-remision — crear NR en estado 'pendiente'.
 * No mueve stock (eso pasa al aprobar).
 */
export async function POST(request: NextRequest) {
  try {
    const ctx = await getTenantSupabaseFromAuth(request);
    if (!ctx) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const { supabase, auth } = ctx;
    const body = (await request.json().catch(() => ({}))) as {
      emisor?: string;
      ubicacion_origen_id?: string;
      ubicacion_destino_id?: string;
      motivo?: "traslado" | "venta" | "devolucion";
      items?: ItemIn[];
      transportista?: string;
      ruc_transportista?: string;
      conductor?: string;
      ci_conductor?: string;
      chapa?: string;
      marca_vehiculo?: string;
      /** De qué factura o compromiso de venta se trajeron los productos (texto). */
      documento_origen?: string;
      /** Con qué timbrado se emite. Vacío = el único activo. */
      timbrado_config_id?: string;
      /** Factura de la que salió esta nota. */
      factura_id?: string;
      fecha_inicio_traslado?: string;
      fecha_fin_traslado?: string;
      observaciones?: string;
      /** Destino externo: envío a la dirección de un cliente en vez de otro depósito. */
      destino_tipo?: "deposito" | "cliente";
      cliente_id?: string;
      destino_nombre?: string;
      destino_direccion?: string;
      destino_ciudad?: string;
    };

    const emisor = String(body.emisor ?? "").trim();
    const origenId = String(body.ubicacion_origen_id ?? "").trim();
    const destinoId = String(body.ubicacion_destino_id ?? "").trim();
    const destinoTipo = String(body.destino_tipo ?? "deposito") === "cliente" ? "cliente" : "deposito";
    const destinoNombre = String(body.destino_nombre ?? "").trim();
    const clienteId = String(body.cliente_id ?? "").trim();
    const motivo = ["traslado", "venta", "devolucion"].includes(String(body.motivo)) ? body.motivo! : "traslado";
    if (!origenId) return NextResponse.json(errorResponse("Depósito de origen obligatorio."), { status: 400 });

    // Bloquear duplicados: si la factura ya tiene una nota de remisión, no permitir crear otra.
    // Un administrador puede borrar la nota anterior (que limpia facturas_exportacion.nota_remision)
    // y recién ahí volver a emitir.
    // (el control contra lo ya remitido se hace más abajo, cuando se sabe si la nota es de prueba)
    if (body.factura_id) {
      const { data: facExistente } = await supabase
        .from("facturas_exportacion")
        .select("id")
        .eq("empresa_id", auth.empresa_id)
        .eq("id", body.factura_id)
        .maybeSingle();
      if (!facExistente) return NextResponse.json(errorResponse("La factura de origen no existe."), { status: 404 });
    }
    if (destinoTipo === "deposito") {
      if (!destinoId) return NextResponse.json(errorResponse("Depósito de destino obligatorio."), { status: 400 });
      if (origenId === destinoId) {
        return NextResponse.json(errorResponse("Origen y destino no pueden ser iguales."), { status: 400 });
      }
    } else if (!clienteId && !destinoNombre) {
      return NextResponse.json(
        errorResponse("Indicá el cliente o el nombre de destino del envío."),
        { status: 400 }
      );
    }
    const items = (body.items ?? []).filter((i) => i && i.producto_id && Number(i.cantidad) > 0);
    if (items.length === 0) return NextResponse.json(errorResponse("Cargá al menos 1 producto con cantidad > 0."), { status: 400 });

    // Validar ubicaciones: el origen siempre; el destino solo si es un depósito.
    const ubicacionesAValidar = destinoTipo === "deposito" ? [origenId, destinoId] : [origenId];
    const ubQ = await supabase
      .from("inventario_ubicaciones")
      .select("id")
      .eq("empresa_id", auth.empresa_id)
      .in("id", ubicacionesAValidar);
    if (ubQ.error) throw new Error(ubQ.error.message);
    if ((ubQ.data ?? []).length !== ubicacionesAValidar.length) {
      return NextResponse.json(errorResponse("Ubicación inválida."), { status: 400 });
    }

    // Validar stock disponible en origen.
    // Living Room (esqueletoerp): se permite crear la remisión sin stock
    // suficiente (quedará en negativo al aprobar); la mercadería puede estar
    // por llegar. En otros clientes se sigue bloqueando.
    if (!esInstanciaLR()) {
      const productoIds = Array.from(new Set(items.map((i) => i.producto_id)));
      const pStock = await supabase.from("productos").select("id, nombre, stock_actual, ubicacion_principal_id").eq("empresa_id", auth.empresa_id).in("id", productoIds);
      if (pStock.error) throw new Error(pStock.error.message);
      const prods = (pStock.data ?? []) as unknown as (ProdStock & { nombre: string })[];
      const nombreProd = new Map(prods.map((p) => [p.id, p.nombre]));
      const stockMap = stockEnDeposito(prods, await filasStockDeposito(supabase as unknown as AppSupabaseClient, auth.empresa_id, productoIds), origenId);
      for (const it of items) {
        const disp = stockMap.get(it.producto_id) ?? 0;
        if (Number(it.cantidad) > disp) {
          return NextResponse.json(errorResponse(`Stock insuficiente de ${nombreProd.get(it.producto_id) ?? "un producto"} en el depósito de origen: hay ${disp}, se piden ${it.cantidad}.`), { status: 400 });
        }
      }
    }

    // Próximo número (NR-XXXXXX)
    const maxQ = await supabase
      .from("notas_remision")
      .select("numero")
      .eq("empresa_id", auth.empresa_id)
      .order("created_at", { ascending: false })
      .limit(1);
    if (maxQ.error) throw new Error(maxQ.error.message);
    let next = 1;
    const last = maxQ.data?.[0]?.numero as string | undefined;
    if (last) {
      const m = last.match(/(\d+)$/);
      if (m) next = parseInt(m[1], 10) + 1;
    }
    let numero = `NR-${String(next).padStart(6, "0")}`;
    // Con timbrado de remisiones cargado: numeración de la DNIT (001-004-0000001).
    let timbrado: string | null = null;
    let timbradoId: string | null = null;
    let cfgQ = supabase
      .from("notas_remision_config")
      .select("id, timbrado, establecimiento, punto_expedicion, proximo_numero, modo_prueba, proximo_numero_prueba, vigencia_desde, vigencia_hasta, historico")
      .eq("empresa_id", auth.empresa_id)
      .eq("activo", true);
    if (body.timbrado_config_id) cfgQ = cfgQ.eq("id", body.timbrado_config_id);
    // Los timbrados históricos (regularización) nunca se eligen solos: hay que pedirlos explícitamente.
    else cfgQ = cfgQ.eq("historico", false);
    // Las notas de exportación (salen de una factura de exportación) usan solo timbrados
    // de exportación; las demás, solo los generales: así la numeración no se mezcla.
    // Si se eligió un punto/timbrado a mano, se respeta (cualquier tipo habilitado).
    if (!body.timbrado_config_id) cfgQ = cfgQ.eq("tipo", body.factura_id ? "exportacion" : "general");
    const cfgRes = await cfgQ.order("punto_expedicion").limit(1);
    const cfg = ((cfgRes.data ?? [])[0] ?? null) as
      | { id: string; timbrado: string; establecimiento: string; punto_expedicion: string; proximo_numero: number; modo_prueba: boolean; proximo_numero_prueba: number; vigencia_desde: string | null; vigencia_hasta: string | null; historico: boolean | null }
      | null;
    if (body.timbrado_config_id && !cfg)
      return NextResponse.json(errorResponse("Ese timbrado no existe o está desactivado."), { status: 400 });
    // Timbrado histórico: solo para regularizar una remisión de esa época, con la fecha de traslado dentro de su vigencia.
    if (cfg?.historico) {
      const f = String(body.fecha_inicio_traslado ?? "").slice(0, 10);
      if (!f) return NextResponse.json(errorResponse(`El timbrado ${cfg.timbrado} es histórico: cargá la fecha original de inicio del traslado.`), { status: 400 });
      if ((cfg.vigencia_desde && f < cfg.vigencia_desde) || (cfg.vigencia_hasta && f > cfg.vigencia_hasta))
        return NextResponse.json(errorResponse(`La fecha ${f} está fuera de la vigencia del timbrado ${cfg.timbrado} (${cfg.vigencia_desde} a ${cfg.vigencia_hasta}).`), { status: 400 });
    }
    // En modo prueba la numeración sale de un contador aparte: no gasta la real.
    const enPrueba = cfg?.modo_prueba !== false;
    const campoNro = enPrueba ? "proximo_numero_prueba" : "proximo_numero";
    // Remisiones parciales: solo se puede remitir lo facturado que todavía no salió (sin contar las rechazadas).
    const notaDePrueba = !!cfg?.timbrado && enPrueba;
    if (body.factura_id) {
      const ent = await entregaDeFactura(supabase, auth.empresa_id, body.factura_id, notaDePrueba);
      const err = validarContraPendiente(ent.items, items);
      if (err) return NextResponse.json(errorResponse(err), { status: 409 });
    }
    if (cfg?.timbrado) {
      // Se reserva el número: si dos personas emiten a la vez, solo una se lo queda y la otra reintenta.
      let reservado: number | null = null;
      for (let i = 0; i < 5 && reservado === null; i++) {
        const act = await supabase.from("notas_remision_config").select(campoNro).eq("empresa_id", auth.empresa_id).eq("id", cfg.id).maybeSingle();
        const n = Number((act.data as Record<string, number> | null)?.[campoNro]) || 1;
        const upd = await supabase
          .from("notas_remision_config")
          .update({ [campoNro]: n + 1, updated_at: new Date().toISOString() })
          .eq("empresa_id", auth.empresa_id)
          .eq("id", cfg.id)
          .eq(campoNro, n)
          .select(campoNro);
        if (upd.error) throw new Error(upd.error.message);
        if ((upd.data ?? []).length) reservado = n;
      }
      if (reservado === null) return NextResponse.json(errorResponse("No se pudo asignar el número. Probá de nuevo."), { status: 409 });
      numero = `${cfg.establecimiento}-${cfg.punto_expedicion}-${String(reservado).padStart(7, "0")}`;
      timbrado = cfg.timbrado;
      timbradoId = cfg.id;
    }

    const insNr = await supabase
      .from("notas_remision")
      .insert({
        empresa_id: auth.empresa_id,
        numero,
        emisor: emisor || null,
        ubicacion_origen_id: origenId,
        ubicacion_destino_id: destinoTipo === "deposito" ? destinoId : null,
        destino_tipo: destinoTipo,
        cliente_id: destinoTipo === "cliente" && clienteId ? clienteId : null,
        destino_nombre: destinoTipo === "cliente" ? destinoNombre || null : null,
        destino_direccion: destinoTipo === "cliente" ? String(body.destino_direccion ?? "").trim() || null : null,
        destino_ciudad: destinoTipo === "cliente" ? String(body.destino_ciudad ?? "").trim() || null : null,
        motivo,
        estado: "pendiente",
        transportista: body.transportista?.trim() || null,
        ruc_transportista: body.ruc_transportista?.trim() || null,
        conductor: body.conductor?.trim() || null,
        ci_conductor: body.ci_conductor?.trim() || null,
        chapa: body.chapa?.trim() || null,
        marca_vehiculo: body.marca_vehiculo?.trim() || null,
        documento_origen: body.documento_origen?.trim().slice(0, 120) || null,
        factura_id: body.factura_id || null,
        timbrado,
        timbrado_config_id: timbradoId,
        prueba: !!cfg?.timbrado && enPrueba,
        fecha_inicio_traslado: body.fecha_inicio_traslado || null,
        fecha_fin_traslado: body.fecha_fin_traslado || null,
        observaciones: body.observaciones?.trim() || null,
      })
      .select(COLS)
      .single();
    if (insNr.error) return NextResponse.json(errorResponse(insNr.error.message), { status: 400 });
    const nr = insNr.data as { id: string };

    const insItems = await supabase.from("notas_remision_items").insert(
      items.map((i) => ({
        nota_remision_id: nr.id,
        producto_id: i.producto_id,
        cantidad: Number(i.cantidad),
      }))
    );
    if (insItems.error) {
      // Rollback best-effort
      await supabase.from("notas_remision").delete().eq("id", nr.id);
      return NextResponse.json(errorResponse(`Items: ${insItems.error.message}`), { status: 400 });
    }

    // Doble clic / dos personas a la vez: se vuelve a controlar con la nota ya guardada.
    // Las notas se cuentan por orden de creación; si esta ya no entra, se descarta.
    if (body.factura_id) {
      const ent2 = await entregaDeFactura(supabase, auth.empresa_id, body.factura_id, notaDePrueba);
      const sobra = ent2.items.some((i) => i.remitida > i.facturada + 1e-9);
      if (sobra) {
        const ent3 = await entregaDeFactura(supabase, auth.empresa_id, body.factura_id, notaDePrueba, nr.id);
        const noEntra = validarContraPendiente(ent3.items, items);
        if (noEntra) {
          await supabase.from("notas_remision_items").delete().eq("nota_remision_id", nr.id);
          await supabase.from("notas_remision").delete().eq("id", nr.id);
          return NextResponse.json(errorResponse(`${noEntra} (Otra remisión se emitió al mismo tiempo.)`), { status: 409 });
        }
      }
    }

    // Si salió de una factura, queda anotada en ella (y así sale impresa).
    if (body.factura_id && !(cfg?.timbrado && enPrueba)) {
      await supabase
        .from("facturas_exportacion")
        .update({ nota_remision: numero })
        .eq("empresa_id", auth.empresa_id)
        .eq("id", body.factura_id)
        .is("nota_remision", null);
    }

    return NextResponse.json(successResponse({ nota_remision: { ...nr, items } }));
  } catch (err) {
    return NextResponse.json(errorResponse(err instanceof Error ? err.message : "Error"), { status: 500 });
  }
}
