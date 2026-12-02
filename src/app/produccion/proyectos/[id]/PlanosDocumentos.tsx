"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FileText, Upload, Download, Loader2 } from "lucide-react";
import { fetchWithSupabaseSession } from "@/lib/api/fetch-with-supabase-session";

type Archivo = {
  id: string; nombre: string; categoria: string; version: number; grupo_id: string; observaciones: string | null;
  tamano_bytes: number | null; created_by_nombre: string | null; created_at: string; url: string | null;
};

const CATEGORIAS: { v: string; t: string }[] = [
  { v: "corte", t: "Planos de corte" },
  { v: "armado", t: "Planos de armado" },
  { v: "despiece", t: "Planos de despiece" },
  { v: "herrajes", t: "Listas de herrajes" },
  { v: "piezas_materiales", t: "Listas de piezas y materiales" },
  { v: "otro", t: "Otros documentos técnicos" },
];
const input = "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-[#4FAEB2] focus:ring-2 focus:ring-[#4FAEB2]/20";
const fFechaHora = (v: string) => { const d = new Date(v); return isNaN(d.getTime()) ? "—" : d.toLocaleString("es-PY"); };

export default function PlanosDocumentos({ proyectoId }: { proyectoId: string }) {
  const [archivos, setArchivos] = useState<Archivo[]>([]);
  const [categoria, setCategoria] = useState("corte");
  const [obs, setObs] = useState("");
  const [subiendo, setSubiendo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const versionRef = useRef<HTMLInputElement>(null);
  const [versionGrupo, setVersionGrupo] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    const r = await fetchWithSupabaseSession(`/api/produccion/proyectos/${proyectoId}/planos`, { cache: "no-store" }).then((x) => x.json()).catch(() => ({ success: false }));
    if (r?.success) setArchivos(r.data.archivos as Archivo[]);
  }, [proyectoId]);
  useEffect(() => { void cargar(); }, [cargar]);

  async function subir(file: File, grupoId?: string) {
    setSubiendo(true); setError(null);
    const fd = new FormData();
    fd.append("file", file); fd.append("categoria", categoria); fd.append("observaciones", obs);
    if (grupoId) fd.append("grupo_id", grupoId);
    const r = await fetchWithSupabaseSession(`/api/produccion/proyectos/${proyectoId}/planos`, { method: "POST", body: fd }).then((x) => x.json()).catch(() => ({ success: false, error: "Error de red." }));
    setSubiendo(false);
    if (r?.success) { setObs(""); if (fileRef.current) fileRef.current.value = ""; void cargar(); } else setError(r?.error ?? "No se pudo subir el archivo.");
  }

  return (
    <div className="zx-surface mb-4 p-5">
      <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-700"><FileText className="h-4 w-4 text-[#4FAEB2]" /> Planos y documentos</h2>
      {error && <p className="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <div className="mb-4 grid grid-cols-1 gap-2 border-b border-slate-100 pb-4 sm:grid-cols-3">
        <div>
          <label className="mb-1 block text-xs text-slate-500">Categoría del documento</label>
          <select value={categoria} onChange={(e) => setCategoria(e.target.value)} className={input}>
            {CATEGORIAS.map((c) => <option key={c.v} value={c.v}>{c.t}</option>)}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className="mb-1 block text-xs text-slate-500">Observaciones / indicaciones para continuar el trabajo</label>
          <textarea value={obs} onChange={(e) => setObs(e.target.value)} rows={2} placeholder="Ej.: armado hasta el módulo 3, falta colocar herrajes" className={input} />
        </div>
        <div className="sm:col-span-3">
          <input ref={fileRef} type="file" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void subir(f); }} />
          <button disabled={subiendo} onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-1 rounded-lg bg-[#4FAEB2] px-3 py-2 text-sm font-semibold text-white hover:bg-[#3F8E91] disabled:opacity-50">
            {subiendo ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} Subir archivo
          </button>
          <input ref={versionRef} type="file" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f && versionGrupo) void subir(f, versionGrupo); if (versionRef.current) versionRef.current.value = ""; }} />
        </div>
      </div>

      {archivos.length === 0 && <p className="text-xs text-slate-400">Todavía no hay planos ni documentos cargados.</p>}
      {CATEGORIAS.map((c) => {
        const items = archivos.filter((a) => a.categoria === c.v);
        if (items.length === 0) return null;
        return (
          <div key={c.v} className="mb-3">
            <h3 className="mb-1 text-xs font-semibold uppercase text-slate-500">{c.t}</h3>
            <div className="space-y-1.5">
              {items.map((a) => (
                <div key={a.id} className="rounded-lg border border-slate-100 px-3 py-2 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-medium">{a.nombre}</span>
                      <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">v{a.version}</span>
                      <p className="text-xs text-slate-400">Cargado por {a.created_by_nombre ?? "—"} · {fFechaHora(a.created_at)}</p>
                    </div>
                    <div className="flex gap-2">
                      {a.url && <a href={a.url} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"><Download className="h-3.5 w-3.5" /> Descargar</a>}
                      <button onClick={() => { setVersionGrupo(a.grupo_id); versionRef.current?.click(); }} className="rounded-lg border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50">Nueva versión</button>
                    </div>
                  </div>
                  {a.observaciones && <p className="mt-1 text-xs text-slate-600">📝 {a.observaciones}</p>}
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
