"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Truck, Send } from "lucide-react";
import { FancySelect } from "@/components/ui/FancySelect";
import CrearClienteModal, { type ClienteCreado } from "@/components/clientes/CrearClienteModal";
import { fetchDepositos, fetchStockDeposito, crearNR, type Deposito, type StockItem } from "@/lib/multideposito/client";
import { esInstanciaLR } from "@/lib/inventario/campos-lr";

// Living Room (esqueletoerp): se permite remitir mercadería aunque no haya stock
// (puede estar por llegar). Por eso el buscador trae TODOS los productos activos,
// no solo los que tienen stock en el depósito de origen.
const SOLO_CON_STOCK = !esInstanciaLR();

function fmt(n: number) { return n.toLocaleString("es-PY"); }
function hoyISO() { return new Date().toISOString().slice(0, 10); }

export default function EmitirNRPage() {
  const router = useRouter();
  const [depositos, setDepositos] = useState<Deposito[]>([]);
  const [origen, setOrigen] = useState("");
  const [destino, setDestino] = useState("");
  /** Destino externo: envío a la dirección de un cliente (no a otro depósito). */
  const [destinoTipo, setDestinoTipo] = useState<"deposito" | "cliente">("deposito");
  const [destNombre, setDestNombre] = useState("");
  /** Cartera de clientes para elegir el destinatario del envío. */
  type ClienteLite = { id: string; label: string; ruc: string | null; direccion: string; ciudad: string };
  const [clientes, setClientes] = useState<ClienteLite[]>([]);
  const [clienteId, setClienteId] = useState("");
  const [modalClienteOpen, setModalClienteOpen] = useState(false);
  const [destDireccion, setDestDireccion] = useState("");
  const [destCiudad, setDestCiudad] = useState("");
  const [stockOrigen, setStockOrigen] = useState<StockItem[]>([]);
  const [motivo, setMotivo] = useState<"traslado" | "venta" | "devolucion">("traslado");
  const [emisor, setEmisor] = useState("");
  const [obs, setObs] = useState("");
  const [cantidades, setCantidades] = useState<Record<string, number>>({});
  const [productosAgregados, setProductosAgregados] = useState<string[]>([]);
  const [busqueda, setBusqueda] = useState("");
  const [dropdownAbierto, setDropdownAbierto] = useState(false);
  const [transportista, setTransportista] = useState("");
  const [rucTransp, setRucTransp] = useState("");
  const [conductor, setConductor] = useState("");
  const [ciConductor, setCiConductor] = useState("");
  const [chapa, setChapa] = useState("");
  const [marcaVehiculo, setMarcaVehiculo] = useState("");
  /** Facturas y compromisos de venta desde los que se pueden traer los productos. */
  type DocOrigen = { id: string; numero: string | null; cliente: string | null; fecha: string | null; prueba?: boolean; timbrado?: string | null };
  const [docs, setDocs] = useState<{ facturas: DocOrigen[]; compromisos: DocOrigen[] }>({ facturas: [], compromisos: [] });
  const [docElegido, setDocElegido] = useState("");
  /** Si se llega desde una factura (?factura=…), se trae sola al abrir. */
  const traidaAuto = useRef(false);
  const [docOrigen, setDocOrigen] = useState("");
  /** Id de la factura de la que salió, para dejarlas vinculadas. */
  const [facturaId, setFacturaId] = useState("");
  /** Resultado de traer un documento: agrupado, para no llenar la pantalla. */
  const [resDoc, setResDoc] = useState<{ ok: number; sinStock: string[]; sinVincular: string[]; parciales: string[] } | null>(null);
  const [verDetalleDoc, setVerDetalleDoc] = useState(false);
  /** Remisiones ya emitidas de la factura elegida y cuánto falta remitir. */
  type Entrega = {
    estado: "pendiente" | "parcial" | "total";
    remisiones: { id: string; numero: string; fecha: string; estado: string; prueba: boolean; total: number }[];
    items?: { producto_id: string | null; descripcion: string; cantidad: number; facturada?: number; remitida?: number }[];
  };
  const [entrega, setEntrega] = useState<Entrega | null>(null);
  /** Timbrados activos: con cuál sale la nota. */
  type TimbradoNR = { id: string; timbrado: string; establecimiento: string; punto_expedicion: string; proximo_numero: number; activo: boolean; modo_prueba?: boolean; proximo_numero_prueba?: number; tipo?: string; historico?: boolean; vigencia_desde?: string | null; vigencia_hasta?: string | null };
  /** Número que va a salir según el modo en que esté ese timbrado. */
  const proxDe = (t: TimbradoNR) => String(t.modo_prueba !== false ? t.proximo_numero_prueba ?? 1 : t.proximo_numero).padStart(7, "0");
  const [timbrados, setTimbrados] = useState<TimbradoNR[]>([]);
  const [todosTimbrados, setTodosTimbrados] = useState<TimbradoNR[]>([]);
  const [timbradoId, setTimbradoId] = useState("");
  const [fechaInicio, setFechaInicio] = useState(hoyISO());
  const [fechaFin, setFechaFin] = useState(hoyISO());
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [creada, setCreada] = useState<{ id: string; numero: string; destinoNombre: string } | null>(null);

  // Cargar depósitos
  useEffect(() => {
    (async () => {
      const r = await fetchDepositos();
      if (!r.ok) { setError(r.error); return; }
      setDepositos(r.data.depositos);
      // Default sensato: Central → Abasto Norte (el flujo más común: reponer
      // planchas al depósito de venta). Si no encontramos alguno por código,
      // caemos al primero/segundo disponible.
      const central = r.data.depositos.find((d) => d.codigo === "CENTRAL");
      const abasto = r.data.depositos.find((d) => d.codigo === "ABASTO-N");
      if (r.data.depositos.length > 0) {
        setOrigen(central?.id ?? r.data.depositos[0].id);
        setDestino(abasto?.id ?? r.data.depositos[1]?.id ?? r.data.depositos[0].id);
      }
    })();
  }, []);

  // Clientes (destinatarios posibles del envío externo).
  useEffect(() => {
    let cancelled = false;
    fetch("/api/clientes", { credentials: "include", cache: "no-store" })
      .then((r) => r.json())
      .then((j) => {
        if (cancelled || !j?.success || !Array.isArray(j.data)) return;
        const t = (v: unknown) => (typeof v === "string" ? v.trim() : "");
        setClientes(
          (j.data as Record<string, unknown>[]).map((r) => ({
            id: String(r.id),
            label: t(r.empresa) || t(r.nombre_contacto) || t(r.nombre) || "Cliente",
            ruc: t(r.ruc) || null,
            direccion: t(r.direccion),
            ciudad: t(r.ciudad),
          }))
        );
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    fetch("/api/notas-remision/config", { credentials: "include", cache: "no-store" })
      .then((r) => r.json())
      .then((j) => {
        if (!j?.success) return;
        const activos = ((j.data?.timbrados ?? []) as TimbradoNR[]).filter((t) => t.activo);
        setTodosTimbrados(activos);
      })
      .catch(() => undefined);
  }, []);

  // Nota de exportación (sale de una factura de exportación) → timbrados de exportación; si no, los generales.
  useEffect(() => {
    const tipo = facturaId ? "exportacion" : "general";
    // Timbrado histórico (regularización): solo si la factura de origen es de ese mismo timbrado.
    const timbradoFactura = docs.facturas.find((f) => f.id === facturaId)?.timbrado ?? null;
    // Desde una factura se puede elegir cualquier punto habilitado (ej. 001-004 o 001-005); el de exportación va primero.
    const lista = todosTimbrados
      .filter(
        (t) =>
          (facturaId || (t.tipo ?? "general") === tipo) && (!t.historico || (!!timbradoFactura && t.timbrado === timbradoFactura))
      )
      .sort((a, b) => Number((b.tipo ?? "general") === tipo) - Number((a.tipo ?? "general") === tipo));
    setTimbrados(lista);
    // Si la factura es del timbrado histórico, la nota sale con el timbrado histórico.
    setTimbradoId((prev) => {
      const hist = lista.find((t) => t.historico);
      if (hist) return hist.id;
      return lista.some((t) => t.id === prev) ? prev : lista[0]?.id ?? "";
    });
  }, [todosTimbrados, facturaId, docs.facturas]);

  // Con timbrado histórico, el traslado lleva la fecha original de la factura (dentro de la vigencia).
  useEffect(() => {
    const t = timbrados.find((x) => x.id === timbradoId);
    const f = docs.facturas.find((x) => x.id === facturaId)?.fecha;
    if (t?.historico && f) {
      setFechaInicio(f.slice(0, 10));
      setFechaFin(f.slice(0, 10));
    }
  }, [timbradoId, timbrados, facturaId, docs.facturas]);

  useEffect(() => {
    fetch("/api/notas-remision/origenes", { credentials: "include", cache: "no-store" })
      .then((r) => r.json())
      .then((j) => {
        if (j?.success) setDocs({ facturas: j.data?.facturas ?? [], compromisos: j.data?.compromisos ?? [] });
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (traidaAuto.current || !origen || stockOrigen.length === 0) return;
    const fid = new URLSearchParams(window.location.search).get("factura");
    if (!fid) return;
    traidaAuto.current = true;
    void traerDe(`factura:${fid}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [origen, stockOrigen]);

  /** Trae cliente y productos de una factura o compromiso de venta, para no tipearlos. */
  async function traerDe(valor: string) {
    setDocElegido(valor);
    setResDoc(null);
    setVerDetalleDoc(false);
    setEntrega(null);
    if (!valor) { setDocOrigen(""); setFacturaId(""); return; }
    const [tipo, id] = valor.split(":");
    setFacturaId(tipo === "factura" ? id : "");
    const j = await fetch(`/api/notas-remision/origenes?tipo=${tipo}&id=${id}`, { credentials: "include", cache: "no-store" }).then((r) => r.json()).catch(() => null);
    if (!j?.success) { setError(j?.error ?? "No se pudo traer el documento."); return; }
    const d = j.data as { documento: string; ubicacion_id?: string | null; cliente: { id: string | null; nombre: string | null; direccion: string | null; ciudad: string | null }; items: { producto_id: string | null; descripcion: string; cantidad: number; facturada?: number; remitida?: number }[]; entrega?: Entrega };
    setDocOrigen(d.documento);
    setEntrega(tipo === "factura" && d.entrega ? { ...d.entrega, items: d.items.filter((x) => x.facturada !== undefined) } : null);
    // La mercadería va al cliente del documento.
    setDestinoTipo("cliente");
    setMotivo("venta");
    setClienteId(d.cliente.id ?? "");
    setDestNombre(d.cliente.nombre ?? "");
    setDestDireccion(d.cliente.direccion ?? "");
    setDestCiudad(d.cliente.ciudad ?? "");
    // El compromiso de venta dice de qué almacén sale: la nota arranca en ese.
    let stock = stockOrigen;
    if (d.ubicacion_id && d.ubicacion_id !== origen) {
      setOrigen(d.ubicacion_id);
      origenPrevio.current = d.ubicacion_id;
      const r = await fetchStockDeposito(d.ubicacion_id, { soloConStock: SOLO_CON_STOCK });
      if (r.ok) {
        stock = r.data.items;
        setStockOrigen(stock);
      }
    }
    const enStock = new Map(stock.map((p) => [p.producto_id, p]));
    const ids: string[] = [];
    const cants: Record<string, number> = {};
    const sinStock: string[] = [];
    const sinVincular: string[] = [];
    const parciales: string[] = [];
    for (const it of d.items) {
      // Remisión parcial: lo que ya se remitió no se vuelve a cargar.
      if (it.facturada !== undefined && it.cantidad <= 0) continue;
      const p = it.producto_id ? enStock.get(it.producto_id) : undefined;
      if (!it.producto_id) { sinVincular.push(it.descripcion); continue; }
      if (!p) { sinStock.push(it.descripcion); continue; }
      const cant = (cants[it.producto_id] ?? 0) + it.cantidad;
      if (cant > p.stock) parciales.push(`${p.nombre}: pide ${fmt(cant)} y hay ${fmt(p.stock)}`);
      cants[it.producto_id] = SOLO_CON_STOCK ? Math.min(cant, p.stock) : cant;
      if (!ids.includes(it.producto_id)) ids.push(it.producto_id);
    }
    setProductosAgregados(ids);
    setCantidades(cants);
    setResDoc({ ok: ids.length, sinStock, sinVincular, parciales });
  }

  /** Alta rápida: el cliente recién creado queda seleccionado al instante. */
  function onClienteCreado(c: ClienteCreado) {
    setClientes((prev) => [{ id: c.id, label: c.label, ruc: c.ruc, direccion: "", ciudad: "" }, ...prev]);
    setClienteId(c.id);
    setDestNombre(c.label);
    setModalClienteOpen(false);
  }

  const cargarStock = useCallback(async (ubicacionId: string) => {
    if (!ubicacionId) return;
    const r = await fetchStockDeposito(ubicacionId, { soloConStock: SOLO_CON_STOCK });
    if (!r.ok) { setError(r.error); return; }
    setStockOrigen(r.data.items);
  }, []);

  useEffect(() => { if (origen) cargarStock(origen); }, [origen, cargarStock]);

  // Si ya se eligió un documento y se cambia el depósito, se vuelve a traer:
  // lo que no había en un depósito puede estar en el otro.
  const origenPrevio = useRef("");
  useEffect(() => {
    if (!docElegido || !origen || stockOrigen.length === 0) return;
    if (origenPrevio.current && origenPrevio.current !== origen) void traerDe(docElegido);
    origenPrevio.current = origen;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [origen, stockOrigen]);

  const total = useMemo(
    () => Object.values(cantidades).reduce((s, n) => s + (n || 0), 0),
    [cantidades]
  );

  const nombreUbic = (id: string) => depositos.find((d) => d.id === id)?.nombre ?? "—";

  async function emitir() {
    setError(null);
    if (enviando) return;
    if (entrega?.estado === "total") { setError("Esta factura ya fue remitida por completo."); return; }
    if (destinoTipo === "deposito" && origen === destino) { setError("Origen y destino no pueden ser iguales."); return; }
    if (destinoTipo === "cliente" && !destNombre.trim()) { setError("Indicá a quién se envía la mercadería."); return; }
    const items = productosAgregados
      .map((pid) => ({ producto_id: pid, cantidad: Number(cantidades[pid] ?? 0) }))
      .filter((i) => i.cantidad > 0);
    if (items.length === 0) { setError("Cargá al menos 1 producto con cantidad > 0."); return; }
    setEnviando(true);
    const r = await crearNR({
      emisor: emisor.trim(),
      ubicacion_origen_id: origen,
      ubicacion_destino_id: destinoTipo === "deposito" ? destino : "",
      destino_tipo: destinoTipo,
      cliente_id: destinoTipo === "cliente" && clienteId ? clienteId : undefined,
      destino_nombre: destinoTipo === "cliente" ? destNombre.trim() : undefined,
      destino_direccion: destinoTipo === "cliente" ? destDireccion.trim() : undefined,
      destino_ciudad: destinoTipo === "cliente" ? destCiudad.trim() : undefined,
      motivo,
      items,
      transportista: transportista.trim() || undefined,
      ruc_transportista: rucTransp.trim() || undefined,
      conductor: conductor.trim() || undefined,
      ci_conductor: ciConductor.trim() || undefined,
      chapa: chapa.trim() || undefined,
      marca_vehiculo: marcaVehiculo.trim() || undefined,
      documento_origen: docOrigen || undefined,
      timbrado_config_id: timbradoId || undefined,
      factura_id: facturaId || undefined,
      fecha_inicio_traslado: fechaInicio || undefined,
      fecha_fin_traslado: fechaFin || undefined,
      observaciones: obs.trim() || undefined,
    });
    setEnviando(false);
    if (!r.ok) { setError(r.error); return; }
    setCreada({
      id: r.data.nota_remision.id,
      numero: r.data.nota_remision.numero,
      destinoNombre: destinoTipo === "cliente" ? destNombre.trim() : nombreUbic(destino),
    });
  }

  if (creada) {
    return (
      <div className="max-w-2xl mx-auto">
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 shadow-sm text-emerald-900">
          <h2 className="text-lg font-semibold">✓ Nota de Remisión {creada.numero} emitida</h2>
          <p className="mt-2 text-sm">Queda en estado <strong>pendiente</strong> hasta que {creada.destinoNombre} confirme la recepción.</p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Link href="/notas-remision" className="rounded-md border border-emerald-300 bg-white px-4 py-2 text-sm font-medium text-emerald-800 hover:bg-emerald-100">Ver historial</Link>
            <button
              type="button"
              onClick={() => { setCreada(null); setCantidades({}); setProductosAgregados([]); setEmisor(""); setObs(""); }}
              className="zx-surface rounded-md px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >Emitir otra</button>
            {/* Botón "Ir a Recepción" oculto junto con el módulo Recepción. */}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-gradient-to-br from-white via-amber-50/40 to-amber-50/60 p-6 shadow-sm">
        <div className="flex items-center gap-2 mb-1">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/40 bg-amber-100/60 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-amber-800">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-amber-600" /> Nueva emisión
          </span>
        </div>
        <h1 className="mt-2 flex items-center gap-2.5 text-2xl font-bold text-slate-900">
          <span className="zx-surface p-1.5 ring-amber-300/40">
            <Truck className="h-5 w-5 text-amber-700" />
          </span>
          Emitir Nota de Remisión
        </h1>
        <p className="mt-1 text-sm text-slate-500">Traslado de mercadería a otro depósito o a la dirección de un cliente. Queda pendiente hasta confirmar la recepción.</p>
      </div>

      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}

      {modalClienteOpen && (
        <CrearClienteModal onClose={() => setModalClienteOpen(false)} onCreated={onClienteCreado} />
      )}

      <div className="zx-surface p-6 space-y-4">
        <h2 className="text-sm font-semibold text-slate-800">Datos generales</h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Field label="Depósito Origen *">
            <FancySelect
              ariaLabel="Depósito de origen"
              value={origen}
              onChange={(v) => {
                setOrigen(v);
                if (v === destino) {
                  setDestino(depositos.find((d) => d.id !== v)?.id ?? "");
                }
              }}
              options={depositos.map((u) => ({ value: u.id, label: u.nombre }))}
            />
          </Field>
          <Field label="Enviar a *">
            <FancySelect
              ariaLabel="Tipo de destino"
              value={destinoTipo}
              onChange={(v) => setDestinoTipo(v as "deposito" | "cliente")}
              options={[
                { value: "deposito", label: "Otro depósito", description: "Traslado entre depósitos propios" },
                { value: "cliente", label: "Cliente / dirección", description: "Envío externo, se factura después" },
              ]}
            />
          </Field>
          {destinoTipo === "deposito" ? (
            <Field label="Depósito Destino *">
              <FancySelect
                ariaLabel="Depósito de destino"
                value={destino}
                onChange={setDestino}
                options={depositos
                  .filter((u) => u.id !== origen)
                  .map((u) => ({ value: u.id, label: u.nombre }))}
              />
            </Field>
          ) : (
            <Field label="Destinatario *">
              <FancySelect
                ariaLabel="Cliente destinatario"
                value={clienteId}
                placeholder="Elegí un cliente…"
                onChange={(v) => {
                  if (v === "__nuevo__") { setModalClienteOpen(true); return; }
                  setClienteId(v);
                  const cli = clientes.find((c) => c.id === v);
                  setDestNombre(cli?.label ?? "");
                  // Precargamos la dirección de la ficha; el usuario puede ajustarla.
                  if (cli?.direccion) setDestDireccion(cli.direccion);
                  if (cli?.ciudad) setDestCiudad(cli.ciudad);
                }}
                options={[
                  { value: "__nuevo__", label: "＋ Crear cliente nuevo", description: "Se selecciona automáticamente al guardar" },
                  ...clientes.map((c) => ({ value: c.id, label: c.label, description: c.ruc ?? undefined })),
                ]}
              />
            </Field>
          )}
          <Field label="Motivo">
            <FancySelect
              ariaLabel="Motivo de la remisión"
              value={motivo}
              onChange={(v) => setMotivo(v as typeof motivo)}
              options={[
                { value: "traslado", label: "Traslado" },
                { value: "venta", label: "Venta" },
                { value: "devolucion", label: "Devolución" },
              ]}
            />
          </Field>
          {timbrados.length > 0 && (
            <Field label={timbrados.length > 1 ? "Timbrado" : "Timbrado"}>
              {timbrados.length > 1 ? (
                <select
                  value={timbradoId}
                  onChange={(e) => setTimbradoId(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                >
                  {timbrados.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.establecimiento}-{t.punto_expedicion} · {t.timbrado} · próxima {proxDe(t)}
                      {t.modo_prueba !== false ? " (prueba)" : ""}
                    </option>
                  ))}
                </select>
              ) : (
                <p className="py-2 text-sm text-slate-700">
                  {timbrados[0].establecimiento}-{timbrados[0].punto_expedicion} · {timbrados[0].timbrado}
                  <span className="block text-xs text-slate-500">
                    Sale como {timbrados[0].establecimiento}-{timbrados[0].punto_expedicion}-{proxDe(timbrados[0])}
                  </span>
                </p>
              )}
              {(timbrados.find((t) => t.id === timbradoId) ?? timbrados[0])?.historico && (
                <p className="mt-1 text-xs text-emerald-800">
                  Timbrado de la factura original: {(timbrados.find((t) => t.id === timbradoId) ?? timbrados[0]).timbrado}
                </p>
              )}
              {(timbrados.find((t) => t.id === timbradoId) ?? timbrados[0])?.modo_prueba !== false && (
                <p className="mt-1 rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-800">
                  Este timbrado está en <strong>modo prueba</strong>: la nota sale marcada PRUEBA · SIN VALOR, usa el
                  contador de prueba (no gasta números reales) y al aprobarla no mueve stock.
                </p>
              )}
            </Field>
          )}
          <Field label="Emisor (opcional)">
            <input type="text" value={emisor} onChange={(e) => setEmisor(e.target.value)} placeholder="Quién la emite, ej.: Marcial" className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm" />
          </Field>
        </div>

        {destinoTipo === "cliente" && (
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-[#4FAEB2]/30 bg-[#4FAEB2]/[0.05] p-4 sm:grid-cols-2">
            <Field label="Dirección de entrega">
              <input type="text" value={destDireccion} onChange={(e) => setDestDireccion(e.target.value)} placeholder="Ej: Av. Monseñor Rodríguez 1234" className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm" />
            </Field>
            <Field label="Ciudad / zona">
              <input type="text" value={destCiudad} onChange={(e) => setDestCiudad(e.target.value)} placeholder="Ej: Ciudad del Este / Km 9" className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm" />
            </Field>
            <p className="text-xs text-slate-500 sm:col-span-2">
              La mercadería sale del depósito de origen y no ingresa a otro: queda en poder del cliente.
              La factura se emite después, cuando corresponda.
            </p>
          </div>
        )}
      </div>

      <div className="zx-surface p-6 space-y-4">
        <h2 className="text-sm font-semibold text-slate-800">Transporte (opcional)</h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Field label="Transportista"><input type="text" value={transportista} onChange={(e) => setTransportista(e.target.value)} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm" /></Field>
          <Field label="RUC transportista"><input type="text" value={rucTransp} onChange={(e) => setRucTransp(e.target.value)} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm" /></Field>
          <Field label="Conductor"><input type="text" value={conductor} onChange={(e) => setConductor(e.target.value)} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm" /></Field>
          <Field label="CI conductor"><input type="text" value={ciConductor} onChange={(e) => setCiConductor(e.target.value)} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm" /></Field>
          <Field label="Marca del vehículo"><input type="text" value={marcaVehiculo} onChange={(e) => setMarcaVehiculo(e.target.value)} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm" /></Field>
          <Field label="Chapa vehículo"><input type="text" value={chapa} onChange={(e) => setChapa(e.target.value)} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm" /></Field>
          <Field label="Inicio traslado"><input type="date" value={fechaInicio} onChange={(e) => setFechaInicio(e.target.value)} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm" /></Field>
          <Field label="Fin traslado"><input type="date" value={fechaFin} onChange={(e) => setFechaFin(e.target.value)} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm" /></Field>
        </div>
      </div>

      <div className="zx-surface">
        <div className="border-b border-slate-100 px-5 py-4">
          <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50/50 p-3">
            <label htmlFor="nr-traer-documento" className="text-xs font-medium text-slate-700">Traer los productos de una factura o compromiso de venta (opcional)</label>
            <select id="nr-traer-documento" value={docElegido} onChange={(e) => void traerDe(e.target.value)} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm">
              <option value="">— Cargar los productos a mano —</option>
              {docs.facturas.length > 0 && (
                <optgroup label="Facturas">
                  {docs.facturas.map((f) => (
                    <option key={f.id} value={`factura:${f.id}`}>
                      {f.numero ?? "s/n"} · {f.cliente ?? ""}{f.prueba ? " (prueba)" : ""}
                    </option>
                  ))}
                </optgroup>
              )}
              {docs.compromisos.length > 0 && (
                <optgroup label="Compromisos de venta">
                  {docs.compromisos.map((c) => (
                    <option key={c.id} value={`compromiso:${c.id}`}>
                      {c.numero ?? "s/n"} · {c.cliente ?? ""}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            <p className="mt-1 text-xs text-slate-500">Trae el cliente y los productos con sus cantidades. Después se pueden corregir.</p>
            {entrega && (
              <div className="mt-3 rounded-md border border-sky-200 bg-white p-3 text-xs">
                <p className="font-semibold text-slate-800">
                  Estado de entrega:{" "}
                  {entrega.estado === "total" ? "Totalmente remitida" : entrega.estado === "parcial" ? "Parcialmente remitida" : "Pendiente (sin remisiones)"}
                </p>
                {entrega.remisiones.length > 0 && (
                  <ul className="mt-2 space-y-1">
                    {entrega.remisiones.map((r) => (
                      <li key={r.id} className="flex flex-wrap items-center gap-2">
                        <span className="font-mono">{r.numero}</span>
                        <span className="text-slate-500">{r.fecha?.slice(0, 10)} · {r.estado}{r.prueba ? " · prueba" : ""} · {fmt(r.total)} u.</span>
                        <a href={`/api/notas-remision/${r.id}/imprimir`} target="_blank" rel="noopener" className="rounded border border-slate-200 px-2 py-0.5 text-slate-700 hover:bg-slate-50">Ver / Imprimir</a>
                        <Link href={`/notas-remision/${r.id}/editar`} className="rounded border border-slate-200 px-2 py-0.5 text-slate-700 hover:bg-slate-50">Consultar</Link>
                      </li>
                    ))}
                  </ul>
                )}
                {entrega.items && entrega.items.length > 0 && (
                  <table className="mt-2 w-full">
                    <thead>
                      <tr className="text-left text-slate-500">
                        <th className="py-1">Producto</th>
                        <th className="py-1 text-right">Facturado</th>
                        <th className="py-1 text-right">Remitido</th>
                        <th className="py-1 text-right">Pendiente</th>
                      </tr>
                    </thead>
                    <tbody>
                      {entrega.items.map((i, k) => (
                        <tr key={k} className="border-t border-slate-100">
                          <td className="py-1">{i.descripcion}</td>
                          <td className="py-1 text-right tabular-nums">{fmt(i.facturada ?? 0)}</td>
                          <td className="py-1 text-right tabular-nums">{fmt(i.remitida ?? 0)}</td>
                          <td className="py-1 text-right tabular-nums font-semibold">{fmt(i.cantidad)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {entrega.estado === "total" && (
                  <p className="mt-2 font-medium text-emerald-800">Ya se remitió todo: podés consultar e imprimir las remisiones, pero no emitir otra.</p>
                )}
              </div>
            )}
            {resDoc && (
              <div className="mt-2 space-y-1 text-xs">
                <p className={resDoc.ok ? "font-medium text-emerald-800" : "font-medium text-rose-700"}>
                  {resDoc.ok
                    ? `Se trajeron ${resDoc.ok} producto(s).`
                    : "No se pudo traer ningún producto de ese documento."}
                </p>
                {(resDoc.sinStock.length > 0 || resDoc.parciales.length > 0) && (
                  <p className="text-amber-800">
                    {resDoc.sinStock.length > 0 && (
                      <>
                        {resDoc.sinStock.length} producto(s) no tienen stock en <strong>{nombreUbic(origen)}</strong>.{" "}
                      </>
                    )}
                    Probá cambiando el depósito de origen, o{" "}
                    <a
                      href="/inventario/transferencias"
                      target="_blank"
                      rel="noopener"
                      className="font-semibold text-amber-900 underline"
                    >
                      hacé un traspaso entre depósitos
                    </a>{" "}
                    para traer la mercadería acá.
                  </p>
                )}
                {resDoc.sinVincular.length > 0 && (
                  <p className="text-amber-800">
                    {resDoc.sinVincular.length} producto(s) de la factura no están en el inventario, así que no se pueden remitir.
                  </p>
                )}
                {resDoc.parciales.length > 0 && (
                  <p className="text-amber-800">
                    {resDoc.parciales.length} producto(s) se cargaron con menos cantidad, porque no hay tanto en el depósito.
                  </p>
                )}

                {(resDoc.sinStock.length > 0 || resDoc.sinVincular.length > 0 || resDoc.parciales.length > 0) && (
                  <>
                    <button type="button" onClick={() => setVerDetalleDoc((v) => !v)} className="font-semibold text-amber-900 underline">
                      {verDetalleDoc ? "Ocultar detalle" : "Ver cuáles"}
                    </button>
                    {verDetalleDoc && (
                      <div className="max-h-32 overflow-y-auto rounded bg-white/70 p-2 text-[11px] text-amber-900">
                        {resDoc.sinStock.length > 0 && <p><strong>Sin stock acá:</strong> {resDoc.sinStock.join(" · ")}</p>}
                        {resDoc.sinVincular.length > 0 && <p className="mt-1"><strong>Fuera del inventario:</strong> {resDoc.sinVincular.join(" · ")}</p>}
                        {resDoc.parciales.length > 0 && <p className="mt-1"><strong>Cantidad recortada:</strong> {resDoc.parciales.join(" · ")}</p>}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-slate-800">Productos a trasladar</h2>
            <p className="text-xs text-slate-500">Buscando en <strong>{nombreUbic(origen)}</strong></p>
          </div>
          <div className="relative">
            <input
              type="text"
              value={busqueda}
              onChange={(e) => { setBusqueda(e.target.value); setDropdownAbierto(true); }}
              onFocus={() => setDropdownAbierto(true)}
              onBlur={() => setTimeout(() => setDropdownAbierto(false), 150)}
              placeholder="Buscar producto por nombre o SKU…"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
            />
            {dropdownAbierto && (() => {
              const q = busqueda.trim().toLowerCase();
              const disponibles = stockOrigen
                .filter((p) => !productosAgregados.includes(p.producto_id))
                .filter((p) => q === "" || p.nombre.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q))
                .slice(0, 8);
              if (disponibles.length === 0) return null;
              return (
                <div className="zx-surface absolute z-10 mt-1 w-full max-h-64 overflow-y-auto rounded-md shadow-lg">
                  {disponibles.map((p) => (
                    <button
                      key={p.producto_id}
                      type="button"
                      onMouseDown={() => {
                        setProductosAgregados([...productosAgregados, p.producto_id]);
                        setBusqueda(""); setDropdownAbierto(false);
                      }}
                      className="w-full flex items-center justify-between px-3 py-2 text-sm hover:bg-emerald-50 text-left border-b border-slate-100 last:border-0"
                    >
                      <div>
                        <div className="font-semibold text-slate-800">{p.nombre}</div>
                        {p.sku && <div className="text-[11px] text-slate-500 font-mono">{p.sku}</div>}
                      </div>
                      <div className="text-xs text-emerald-700 font-semibold">Disp: {fmt(p.stock)}</div>
                    </button>
                  ))}
                </div>
              );
            })()}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="zx-thead text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <th className="px-5 py-3">Producto</th>
                <th className="px-5 py-3 text-right">Disponible</th>
                <th className="px-5 py-3 text-right w-40">Cantidad</th>
                <th className="px-5 py-3 text-right w-14"></th>
              </tr>
            </thead>
            <tbody>
              {productosAgregados.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-5 py-10 text-center text-sm text-slate-400 italic">
                    Buscá y agregá los productos a trasladar desde el buscador de arriba.
                  </td>
                </tr>
              ) : productosAgregados.map((pid) => {
                const p = stockOrigen.find((x) => x.producto_id === pid);
                if (!p) return null;
                const cant = cantidades[pid] ?? 0;
                return (
                  <tr key={pid} className="border-b border-slate-100 last:border-0">
                    <td className="px-5 py-3 font-semibold text-slate-700">
                      {p.nombre}
                      {p.sku && <span className="ml-2 text-[10px] text-slate-500 font-mono font-normal">{p.sku}</span>}
                    </td>
                    <td className="px-5 py-3 text-right tabular-nums text-slate-600">{fmt(p.stock)}</td>
                    <td className="px-5 py-3">
                      <input
                        type="number" min={0} max={SOLO_CON_STOCK ? p.stock : undefined}
                        value={cant === 0 ? "" : cant}
                        placeholder="0"
                        onChange={(e) => setCantidades({ ...cantidades, [pid]: Number(e.target.value) || 0 })}
                        className={`w-full rounded-md border px-2 py-1 text-right text-sm ${SOLO_CON_STOCK && cant > p.stock ? "border-rose-400 bg-rose-50" : "border-slate-300 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"}`}
                      />
                    </td>
                    <td className="px-5 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setProductosAgregados(productosAgregados.filter((x) => x !== pid));
                          const c = { ...cantidades }; delete c[pid]; setCantidades(c);
                        }}
                        className="text-rose-600 hover:bg-rose-50 rounded-md w-8 h-8 inline-flex items-center justify-center"
                        title="Quitar"
                      >✕</button>
                    </td>
                  </tr>
                );
              })}
              {productosAgregados.length > 0 && (
                <tr className="bg-slate-50 font-semibold text-slate-700">
                  <td className="px-5 py-3">Total</td>
                  <td className="px-5 py-3"></td>
                  <td className="px-5 py-3 text-right tabular-nums">{fmt(total)}</td>
                  <td className="px-5 py-3"></td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="zx-surface p-6">
        <label className="text-xs font-medium text-slate-600">Observaciones</label>
        <textarea value={obs} onChange={(e) => setObs(e.target.value)} rows={2} className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm resize-none" />
      </div>

      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => router.push("/notas-remision")} className="zx-surface rounded-md px-5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Cancelar</button>
        <button type="button" onClick={emitir} disabled={enviando || entrega?.estado === "total"} className="rounded-md bg-gradient-to-r from-emerald-600 to-emerald-700 px-6 py-2 text-sm font-semibold text-white shadow-sm hover:shadow-md inline-flex items-center gap-2 disabled:opacity-60">
          <Send className="h-4 w-4" />
          {enviando ? "Emitiendo…" : "Emitir NR"}
        </button>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="text-xs font-medium text-slate-600">{label}</label>
      <div className="mt-1">{children}</div>
    </div>
  );
}
