"use client";

import { useCallback, useEffect, useState } from "react";
import { FileText, Plus, X, Loader2, Download, Eye, Lock, Upload } from "lucide-react";
import { fetchWithSupabaseSession } from "@/lib/api/fetch-with-supabase-session";

type Contrato = {
  id: string; tipo: "cliente" | "contratista" | "tercero"; titulo: string;
  proyecto_id: string | null; cliente_id: string | null; contratista_id: string | null; tercero_nombre: string | null;
  proyecto_nombre: string | null; cliente_nombre: string | null; contratista_nombre: string | null;
  partes: string | null; fecha_contrato: string; descripcion: string | null; observaciones: string | null;
  confidencial: boolean; created_by_nombre: string | null; created_at: string;
};
type Doc = { id: string; version: number; nombre: string; mime: string | null; tamano: number | null; nota: string | null; vigente: boolean; created_by_nombre: string | null; created_at: string; url: string | null };
type Opcion = { id: string; nombre: string };
type Catalogos = { proyectos: Opcion[]; clientes: Opcion[]; contratistas: Opcion[] };

const TIPO_LABEL: Record<string, string> = { cliente: "Cliente", contratista: "Contratista", tercero: "Tercero" };
const input = "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-[#4FAEB2] focus:ring-2 focus:ring-[#4FAEB2]/20";
const label = "mb-1 block text-xs font-medium text-slate-600";
const ACCEPT = ".pdf,.doc,.docx,.jpg,.jpeg,.png,.webp,.heic,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/*";

const fmtFecha = (s: string) => new Date(s).toLocaleDateString("es-PY", { timeZone: "UTC" });
const fmtFechaHora = (s: string) => new Date(s).toLocaleString("es-PY");
const parteDe = (c: Contrato) => c.tipo === "cliente" ? c.cliente_nombre : c.tipo === "contratista" ? c.contratista_nombre : c.tercero_nombre;

export default function ContratosPage() {
  const [rows, setRows] = useState<Contrato[]>([]);
  const [cat, setCat] = useState<Catalogos>({ proyectos: [], clientes: [], contratistas: [] });
  const [puedeConf, setPuedeConf] = useState(false);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [f, setF] = useState({ tipo: "", proyecto_id: "", cliente_id: "", contratista_id: "", desde: "", hasta: "" });
  const [nuevo, setNuevo] = useState(false);
  const [detalle, setDetalle] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    setCargando(true); setError(null);
    const qs = new URLSearchParams();
    Object.entries(f).forEach(([k, v]) => { if (v) qs.set(k, v); });
    try {
      const r = await fetchWithSupabaseSession(`/api/contratos?${qs}`, { cache: "no-store" }).then((x) => x.json());
      if (r?.success) { setRows(r.data.contratos as Contrato[]); setPuedeConf(!!r.data.puede_confidencial); } else setError(r?.error ?? "Error");
    } catch { setError("Error de red."); }
    setCargando(false);
  }, [f]);

  useEffect(() => { void cargar(); }, [cargar]);
  useEffect(() => {
    fetchWithSupabaseSession("/api/contratos/catalogos", { cache: "no-store" }).then((x) => x.json()).then((r) => { if (r?.success) setCat(r.data as Catalogos); }).catch(() => {});
  }, []);

  return (
    <div className="p-4 sm:p-6">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900"><FileText className="h-6 w-6 text-[#4FAEB2]" /> Contratos</h1>
          <p className="mt-1 text-sm text-slate-500">Archivo central de contratos con clientes, contratistas y terceros.</p>
        </div>
        <button type="button" onClick={() => setNuevo(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-[#4FAEB2] px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-[#3F8E91]"><Plus className="h-4 w-4" /> Nuevo contrato</button>
      </div>

      <div className="zx-surface mb-4 grid grid-cols-1 gap-3 p-3 sm:grid-cols-3 lg:grid-cols-6">
        <div><label className={label}>Filtrar por tipo</label>
          <select value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value })} className={input}>
            <option value="">Todos</option><option value="cliente">Cliente</option><option value="contratista">Contratista</option><option value="tercero">Tercero</option>
          </select></div>
        <div><label className={label}>Filtrar por proyecto</label>
          <select value={f.proyecto_id} onChange={(e) => setF({ ...f, proyecto_id: e.target.value })} className={input}>
            <option value="">Todos</option>{cat.proyectos.map((o) => <option key={o.id} value={o.id}>{o.nombre}</option>)}
          </select></div>
        <div><label className={label}>Filtrar por cliente</label>
          <select value={f.cliente_id} onChange={(e) => setF({ ...f, cliente_id: e.target.value })} className={input}>
            <option value="">Todos</option>{cat.clientes.map((o) => <option key={o.id} value={o.id}>{o.nombre}</option>)}
          </select></div>
        <div><label className={label}>Filtrar por contratista</label>
          <select value={f.contratista_id} onChange={(e) => setF({ ...f, contratista_id: e.target.value })} className={input}>
            <option value="">Todos</option>{cat.contratistas.map((o) => <option key={o.id} value={o.id}>{o.nombre}</option>)}
          </select></div>
        <div><label className={label}>Fecha desde</label><input type="date" value={f.desde} onChange={(e) => setF({ ...f, desde: e.target.value })} className={input} /></div>
        <div><label className={label}>Fecha hasta</label><input type="date" value={f.hasta} onChange={(e) => setF({ ...f, hasta: e.target.value })} className={input} /></div>
      </div>

      <div className="zx-surface overflow-hidden">
        {error ? <p className="px-4 py-8 text-center text-sm text-red-600">{error}</p>
        : cargando ? <p className="flex items-center justify-center gap-2 px-4 py-10 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Cargando…</p>
        : rows.length === 0 ? <p className="px-4 py-12 text-center text-sm text-slate-500">No hay contratos cargados.</p>
        : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3 text-left">Fecha</th><th className="px-4 py-3 text-left">Tipo</th><th className="px-4 py-3 text-left">Contrato</th>
                  <th className="px-4 py-3 text-left">Parte</th><th className="px-4 py-3 text-left">Proyecto</th><th className="px-4 py-3 text-left">Cargado por</th>
                  <th className="px-4 py-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-3">{fmtFecha(c.fecha_contrato)}</td>
                    <td className="px-4 py-3">{TIPO_LABEL[c.tipo]}</td>
                    <td className="px-4 py-3 font-medium">{c.titulo}{c.confidencial && <Lock className="ml-1.5 inline h-3.5 w-3.5 text-amber-600" aria-label="Confidencial" />}</td>
                    <td className="px-4 py-3">{parteDe(c) ?? "—"}</td>
                    <td className="px-4 py-3">{c.proyecto_nombre ?? "—"}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">{c.created_by_nombre ?? "—"}<br />{fmtFechaHora(c.created_at)}</td>
                    <td className="px-4 py-3 text-right"><button onClick={() => setDetalle(c.id)} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-[#4FAEB2] hover:text-[#3F8E91]"><Eye className="h-4 w-4" /> Ver contrato</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {nuevo && <ModalNuevo cat={cat} puedeConf={puedeConf} onClose={() => setNuevo(false)} onGuardado={() => { setNuevo(false); void cargar(); }} />}
      {detalle && <ModalDetalle id={detalle} cat={cat} puedeConf={puedeConf} onClose={() => setDetalle(null)} onCambio={() => void cargar()} />}
    </div>
  );
}

function Modal({ titulo, onClose, children, footer }: { titulo: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white shadow-lg">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
          <h2 className="text-base font-semibold text-slate-900">{titulo}</h2>
          <button type="button" onClick={onClose} className="rounded p-1 hover:bg-slate-100"><X className="h-4 w-4 text-slate-500" /></button>
        </div>
        {children}
        {footer && <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4">{footer}</div>}
      </div>
    </div>
  );
}

function ModalNuevo({ cat, puedeConf, onClose, onGuardado }: { cat: Catalogos; puedeConf: boolean; onClose: () => void; onGuardado: () => void }) {
  const [f, setF] = useState({ tipo: "cliente", titulo: "", fecha_contrato: new Date().toISOString().slice(0, 10), cliente_id: "", contratista_id: "", tercero_nombre: "", proyecto_id: "", partes: "", descripcion: "", observaciones: "", confidencial: false });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function guardar() {
    if (!f.titulo.trim()) return setErr("El título es obligatorio.");
    if (!file) return setErr("Adjuntá el documento del contrato.");
    setBusy(true); setErr(null);
    const fd = new FormData();
    Object.entries(f).forEach(([k, v]) => fd.set(k, typeof v === "boolean" ? (v ? "1" : "0") : v));
    fd.set("file", file);
    const r = await fetchWithSupabaseSession("/api/contratos", { method: "POST", body: fd }).then((x) => x.json()).catch(() => ({ success: false, error: "Error de red." }));
    setBusy(false);
    if (!r?.success) return setErr(r?.error ?? "No se pudo guardar.");
    onGuardado();
  }

  return (
    <Modal titulo="Nuevo contrato" onClose={onClose} footer={<>
      <button type="button" onClick={onClose} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Cancelar</button>
      <button type="button" onClick={guardar} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg bg-[#4FAEB2] px-4 py-2 text-sm font-semibold text-white hover:bg-[#3F8E91] disabled:opacity-50">{busy && <Loader2 className="h-4 w-4 animate-spin" />} Guardar contrato</button>
    </>}>
      <div className="grid grid-cols-1 gap-3 p-5 sm:grid-cols-2">
        <div><label className={label}>Tipo de contrato *</label>
          <select value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value })} className={input}>
            <option value="cliente">Contrato con cliente</option><option value="contratista">Contrato con contratista</option><option value="tercero">Contrato con tercero</option>
          </select></div>
        <div><label className={label}>Fecha del contrato *</label><input type="date" value={f.fecha_contrato} onChange={(e) => setF({ ...f, fecha_contrato: e.target.value })} className={input} /></div>
        <div className="sm:col-span-2"><label className={label}>Título *</label><input value={f.titulo} onChange={(e) => setF({ ...f, titulo: e.target.value })} className={input} placeholder="Ej: Contrato de obra – Dpto. Villa Morra" /></div>
        {f.tipo === "cliente" && <div><label className={label}>Cliente *</label>
          <select value={f.cliente_id} onChange={(e) => setF({ ...f, cliente_id: e.target.value })} className={input}><option value="">Elegir…</option>{cat.clientes.map((o) => <option key={o.id} value={o.id}>{o.nombre}</option>)}</select></div>}
        {f.tipo === "contratista" && <div><label className={label}>Contratista *</label>
          <select value={f.contratista_id} onChange={(e) => setF({ ...f, contratista_id: e.target.value })} className={input}><option value="">Elegir…</option>{cat.contratistas.map((o) => <option key={o.id} value={o.id}>{o.nombre}</option>)}</select></div>}
        {f.tipo === "tercero" && <div><label className={label}>Nombre del tercero *</label><input value={f.tercero_nombre} onChange={(e) => setF({ ...f, tercero_nombre: e.target.value })} className={input} /></div>}
        <div><label className={label}>Proyecto vinculado</label>
          <select value={f.proyecto_id} onChange={(e) => setF({ ...f, proyecto_id: e.target.value })} className={input}><option value="">Sin proyecto</option>{cat.proyectos.map((o) => <option key={o.id} value={o.id}>{o.nombre}</option>)}</select></div>
        <div className="sm:col-span-2"><label className={label}>Partes involucradas</label><input value={f.partes} onChange={(e) => setF({ ...f, partes: e.target.value })} className={input} placeholder="Ej: Living Room S.A. y Juan Pérez" /></div>
        <div className="sm:col-span-2"><label className={label}>Descripción</label><textarea value={f.descripcion} onChange={(e) => setF({ ...f, descripcion: e.target.value })} rows={2} className={input} /></div>
        <div className="sm:col-span-2"><label className={label}>Observaciones</label><textarea value={f.observaciones} onChange={(e) => setF({ ...f, observaciones: e.target.value })} rows={2} className={input} /></div>
        <div className="sm:col-span-2"><label className={label}>Documento del contrato (PDF, Word o imagen) *</label><input type="file" accept={ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} className={input} /></div>
        {puedeConf && <label className="flex items-center gap-2 text-sm text-slate-700 sm:col-span-2"><input type="checkbox" checked={f.confidencial} onChange={(e) => setF({ ...f, confidencial: e.target.checked })} /> Contrato confidencial (importes o condiciones sensibles: solo lo ven administradores)</label>}
        {err && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2">{err}</p>}
      </div>
    </Modal>
  );
}

function ModalDetalle({ id, cat, puedeConf, onClose, onCambio }: { id: string; cat: Catalogos; puedeConf: boolean; onClose: () => void; onCambio: () => void }) {
  const [c, setC] = useState<Contrato | null>(null);
  const [docs, setDocs] = useState<Doc[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [nota, setNota] = useState("");
  const [edit, setEdit] = useState<{ titulo: string; fecha_contrato: string; proyecto_id: string; partes: string; descripcion: string; observaciones: string; tercero_nombre: string; confidencial: boolean } | null>(null);

  const cargar = useCallback(async () => {
    const r = await fetchWithSupabaseSession(`/api/contratos/${id}`, { cache: "no-store" }).then((x) => x.json()).catch(() => null);
    if (r?.success) { setC(r.data.contrato as Contrato); setDocs(r.data.documentos as Doc[]); } else setErr(r?.error ?? "No se pudo cargar.");
  }, [id]);
  useEffect(() => { void cargar(); }, [cargar]);

  async function subirVersion() {
    if (!file) return setErr("Elegí el archivo de la nueva versión.");
    setBusy(true); setErr(null);
    const fd = new FormData(); fd.set("file", file); fd.set("nota", nota);
    const r = await fetchWithSupabaseSession(`/api/contratos/${id}/documentos`, { method: "POST", body: fd }).then((x) => x.json()).catch(() => ({ success: false, error: "Error de red." }));
    setBusy(false);
    if (!r?.success) return setErr(r?.error ?? "No se pudo subir.");
    setFile(null); setNota(""); await cargar(); onCambio();
  }

  async function guardarEdicion() {
    if (!edit) return;
    setBusy(true); setErr(null);
    const r = await fetchWithSupabaseSession(`/api/contratos/${id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(edit) }).then((x) => x.json()).catch(() => ({ success: false, error: "Error de red." }));
    setBusy(false);
    if (!r?.success) return setErr(r?.error ?? "No se pudo guardar.");
    setEdit(null); await cargar(); onCambio();
  }

  return (
    <Modal titulo={c ? c.titulo : "Contrato"} onClose={onClose}>
      <div className="space-y-4 p-5 text-sm">
        {!c ? (err ? <p className="text-red-600">{err}</p> : <p className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Cargando…</p>) : edit ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2"><label className={label}>Título</label><input value={edit.titulo} onChange={(e) => setEdit({ ...edit, titulo: e.target.value })} className={input} /></div>
            <div><label className={label}>Fecha del contrato</label><input type="date" value={edit.fecha_contrato} onChange={(e) => setEdit({ ...edit, fecha_contrato: e.target.value })} className={input} /></div>
            <div><label className={label}>Proyecto vinculado</label>
              <select value={edit.proyecto_id} onChange={(e) => setEdit({ ...edit, proyecto_id: e.target.value })} className={input}><option value="">Sin proyecto</option>{cat.proyectos.map((o) => <option key={o.id} value={o.id}>{o.nombre}</option>)}</select></div>
            {c.tipo === "tercero" && <div className="sm:col-span-2"><label className={label}>Nombre del tercero</label><input value={edit.tercero_nombre} onChange={(e) => setEdit({ ...edit, tercero_nombre: e.target.value })} className={input} /></div>}
            <div className="sm:col-span-2"><label className={label}>Partes involucradas</label><input value={edit.partes} onChange={(e) => setEdit({ ...edit, partes: e.target.value })} className={input} /></div>
            <div className="sm:col-span-2"><label className={label}>Descripción</label><textarea value={edit.descripcion} onChange={(e) => setEdit({ ...edit, descripcion: e.target.value })} rows={2} className={input} /></div>
            <div className="sm:col-span-2"><label className={label}>Observaciones</label><textarea value={edit.observaciones} onChange={(e) => setEdit({ ...edit, observaciones: e.target.value })} rows={2} className={input} /></div>
            {puedeConf && <label className="flex items-center gap-2 text-slate-700 sm:col-span-2"><input type="checkbox" checked={edit.confidencial} onChange={(e) => setEdit({ ...edit, confidencial: e.target.checked })} /> Contrato confidencial</label>}
            <div className="flex justify-end gap-2 sm:col-span-2">
              <button type="button" onClick={() => setEdit(null)} className="rounded-lg border border-slate-200 px-4 py-2 font-medium text-slate-700 hover:bg-slate-50">Cancelar</button>
              <button type="button" onClick={guardarEdicion} disabled={busy} className="rounded-lg bg-[#4FAEB2] px-4 py-2 font-semibold text-white hover:bg-[#3F8E91] disabled:opacity-50">Guardar cambios</button>
            </div>
          </div>
        ) : (
          <>
            <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div><dt className="text-xs text-slate-500">Tipo</dt><dd>Contrato con {TIPO_LABEL[c.tipo].toLowerCase()}</dd></div>
              <div><dt className="text-xs text-slate-500">Fecha del contrato</dt><dd>{fmtFecha(c.fecha_contrato)}</dd></div>
              <div><dt className="text-xs text-slate-500">Parte</dt><dd>{parteDe(c) ?? "—"}</dd></div>
              <div><dt className="text-xs text-slate-500">Proyecto</dt><dd>{cat.proyectos.find((p) => p.id === c.proyecto_id)?.nombre ?? "—"}</dd></div>
              <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Partes involucradas</dt><dd>{c.partes ?? "—"}</dd></div>
              <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Descripción</dt><dd className="whitespace-pre-wrap">{c.descripcion ?? "—"}</dd></div>
              <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Observaciones</dt><dd className="whitespace-pre-wrap">{c.observaciones ?? "—"}</dd></div>
              <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Cargado por</dt><dd>{c.created_by_nombre ?? "—"} · {fmtFechaHora(c.created_at)}{c.confidencial ? " · Confidencial" : ""}</dd></div>
            </dl>
            <button type="button" onClick={() => setEdit({ titulo: c.titulo, fecha_contrato: c.fecha_contrato, proyecto_id: c.proyecto_id ?? "", partes: c.partes ?? "", descripcion: c.descripcion ?? "", observaciones: c.observaciones ?? "", tercero_nombre: c.tercero_nombre ?? "", confidencial: c.confidencial })} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-[#4FAEB2]">Editar datos</button>

            <div>
              <h3 className="mb-2 text-sm font-semibold text-slate-900">Documentos y versiones</h3>
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {docs.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <div>
                      <p className="font-medium">Versión {d.version}{d.vigente && <span className="ml-2 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold uppercase text-emerald-700">Vigente</span>} · {d.nombre}</p>
                      <p className="text-xs text-slate-500">{d.created_by_nombre ?? "—"} · {fmtFechaHora(d.created_at)}{d.nota ? ` · ${d.nota}` : ""}</p>
                    </div>
                    {d.url && <a href={d.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-[#4FAEB2] hover:text-[#3F8E91]"><Download className="h-4 w-4" /> Descargar</a>}
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-lg border border-dashed border-slate-300 p-3">
              <h3 className="mb-2 text-sm font-semibold text-slate-900">Subir nueva versión</h3>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input type="file" accept={ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} className={input} />
                <input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Nota de la versión (opcional)" className={input} />
              </div>
              <button type="button" onClick={subirVersion} disabled={busy} className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-[#4FAEB2] px-3 py-2 text-xs font-semibold text-white hover:bg-[#3F8E91] disabled:opacity-50">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} Subir versión</button>
            </div>
            {err && <p className="rounded bg-red-50 px-3 py-2 text-red-700">{err}</p>}
          </>
        )}
      </div>
    </Modal>
  );
}
