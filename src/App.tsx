import React, { useCallback, useEffect, useState } from "react";
import { Loader2, Plus } from "lucide-react";
import type { CastCard, Health, Order, OrderView, Scene, ScriptPreview } from "./types";
import { HybridReview, STATUS_LABEL, isBusy, type Act } from "./components/HybridReview";

const H = "/api/hybrid/orders";

const TOKEN_KEY = "sunny_token";
const readToken = () => { try { return localStorage.getItem(TOKEN_KEY) ?? ""; } catch { return ""; } };

async function api<T>(url: string, init: RequestInit = {}): Promise<T> {
  const token = readToken();
  const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init.headers ?? {}) } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Error((body as { error?: string }).error ?? `HTTP ${res.status}`);
  return body as T;
}
const withToken = (url: string) => { const t = readToken(); return t ? `${url}${url.includes("?") ? "&" : "?"}token=${encodeURIComponent(t)}` : url; };
const usd = (v?: number) => `$${(v ?? 0).toFixed(2)}`;
const fileUrl = (o: Order, p?: string) => (p ? withToken(`${H}/${o.id}/visuals/${p.split("/").pop()}`) : undefined);

export const App: React.FC = () => {
  const [health, setHealth] = useState<Health | null>(null);
  const [cast, setCast] = useState<CastCard[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [current, setCurrent] = useState<OrderView | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    const h = await api<Health>("/api/health");
    setHealth(h);
    if (!h.authorized) return;
    setOrders(await api<Order[]>(H));
    setCast(await api<CastCard[]>("/api/cast"));
  }, []);

  useEffect(() => { loadList().catch((e: Error) => setError(e.message)); }, [loadList]);

  const open = useCallback(async (id: string) => setCurrent(await api<OrderView>(`${H}/${id}`)), []);
  useEffect(() => {
    if (!current) return;
    if (!isBusy(current)) return;
    const t = setInterval(() => { open(current.id).catch(() => undefined); }, 3000);
    return () => clearInterval(t);
  }, [current, open]);

  const act: Act = async (method, path, body) => {
    if (!current) return;
    setError(null);
    try {
      await api(`${H}/${current.id}/${path}`, { method, body: JSON.stringify(body ?? {}) });
      await open(current.id);
    } catch (e) { setError((e as Error).message); }
  };

  const currentId = current?.id;
  const preview = useCallback(
    (scenes: Array<Partial<Scene> & { index: number }>) => api<ScriptPreview>(`${H}/${currentId}/script/preview`, { method: "POST", body: JSON.stringify({ scenes }) }),
    [currentId],
  );

  if (health && !health.authorized) {
    return (
      <main className="mx-auto max-w-sm p-6">
        <h1 className="mb-4 text-xl font-bold">Sunny Studio</h1>
        <form onSubmit={async (e) => { e.preventDefault(); try { const r = await api<{ token: string }>("/api/auth/unlock", { method: "POST", body: JSON.stringify({ code }) }); try { localStorage.setItem(TOKEN_KEY, r.token); } catch { /* cookie only */ } await loadList(); } catch (err) { setError((err as Error).message); } }}>
          <input className="w-full rounded border p-2" type="password" placeholder="Код доступа" value={code} onChange={(e) => setCode(e.target.value)} />
          <button className="mt-3 w-full rounded bg-[#0D7377] p-2 text-white">Войти</button>
        </form>
        {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-[1180px] px-4 py-4">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-bold">Sunny Studio · В Узбекистане всегда солнечно</h1>
        {health && <ServiceBadges health={health} />}
      </header>
      {error && <p className="mb-3 rounded bg-red-50 p-2 text-sm text-red-800">{error}</p>}
      <div className="grid gap-4 md:grid-cols-[300px_1fr]">
        <aside className="space-y-4">
          <NewOrder language={health?.language ?? "uz"} onCreated={async (o) => { await loadList(); await open(o.id); }} onError={setError} />
          <section>
            <h2 className="mb-2 text-sm font-semibold">Заказы</h2>
            <ul className="space-y-1">
              {orders.map((o) => (
                <li key={o.id}>
                  <button className={`w-full rounded px-2 py-1.5 text-left text-sm ${current?.id === o.id ? "bg-[#E1F1EF]" : "hover:bg-black/5"}`} onClick={() => open(o.id)}>
                    <div className="truncate font-medium">{o.title || o.topic}</div>
                    <div className="text-xs opacity-70">{STATUS_LABEL[o.status]} · {o.language.toUpperCase()} · {usd(o.cost.totalUsd)}</div>
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <CastStrip cast={cast} />
        </aside>
        <section>{current ? <HybridReview order={current} act={act} preview={preview} fileUrl={(p) => fileUrl(current, p)} withToken={withToken} onDelete={async () => { if (!confirm("Удалить заказ и его файлы?")) return; await api(`${H}/${current.id}`, { method: "DELETE" }); setCurrent(null); await loadList(); }} /> : <p className="text-sm opacity-70">Создайте заказ или выберите его в списке.</p>}</section>
      </div>
    </main>
  );
};

const ServiceBadges: React.FC<{ health: Health }> = ({ health }) => {
  const dot = (ok: boolean, label: string) => <span key={label} className={`rounded px-2 py-0.5 text-xs ${ok ? "bg-emerald-100 text-emerald-900" : "bg-amber-100 text-amber-900"}`}>{label}</span>;
  const ready = health.elevenLabs.slots.filter((s) => s.ready).length;
  return (
    <div className="flex flex-wrap gap-1">
      {dot(health.claudeConfigured, "Claude")}
      {dot(health.wavespeedConfigured, "WaveSpeed")}
      {dot(ready === health.elevenLabs.slots.length, `ElevenLabs ${ready}/${health.elevenLabs.slots.length}`)}
      {dot(health.ffmpeg, "ffmpeg")}
      {dot(!health.castMissing.length, "Каст")}
    </div>
  );
};

const NewOrder: React.FC<{ language: "uz" | "ru"; onCreated: (o: Order) => Promise<void>; onError: (m: string) => void }> = ({ language, onCreated, onError }) => {
  const [topic, setTopic] = useState("");
  const [theses, setTheses] = useState("");
  const [core, setCore] = useState("");
  const [lang, setLang] = useState(language);
  const [auto, setAuto] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => setLang(language), [language]);
  return (
    <form className="space-y-2 rounded border border-black/10 p-3" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      try { const o = await api<Order>(H, { method: "POST", body: JSON.stringify({ topic, theses, coreMessage: core, language: lang, autoApprove: auto }) }); setTopic(""); setTheses(""); setCore(""); await onCreated(o); }
      catch (err) { onError((err as Error).message); } finally { setBusy(false); }
    }}>
      <h2 className="text-sm font-semibold">Новый ролик</h2>
      <input className="w-full rounded border p-2 text-sm" placeholder="Тема" value={topic} onChange={(e) => setTopic(e.target.value)} />
      <textarea className="w-full rounded border p-2 text-sm" rows={3} placeholder="Тезисы (по строке)" value={theses} onChange={(e) => setTheses(e.target.value)} />
      <input className="w-full rounded border p-2 text-sm" placeholder="Главная мысль финала" value={core} onChange={(e) => setCore(e.target.value)} />
      <label className="flex items-center gap-2 text-sm">Язык
        <select className="rounded border p-1" value={lang} onChange={(e) => setLang(e.target.value as "uz" | "ru")}>
          <option value="uz">Oʻzbekcha (латиница)</option>
          <option value="ru">Русский</option>
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm" title="Без пауз на сценарий и кадры: деньги тратятся сразу до готового ролика">
        <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Полный автомат без пауз
      </label>
      <button disabled={busy || topic.trim().length < 3} className="flex w-full items-center justify-center gap-1 rounded bg-[#0D7377] p-2 text-sm text-white disabled:opacity-50">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Написать сценарий
      </button>
    </form>
  );
};

const CastStrip: React.FC<{ cast: CastCard[] }> = ({ cast }) => (
  <section>
    <h2 className="mb-2 text-sm font-semibold">Герои</h2>
    <div className="grid grid-cols-3 gap-2">
      {cast.map((c) => (
        <figure key={c.id} className="text-center text-xs">
          <img className="aspect-[9/16] w-full rounded bg-[#6E665E] object-cover" src={c.pictures.neutral} alt={c.nameRu} loading="lazy" />
          <figcaption className="mt-1">{c.nameRu}</figcaption>
        </figure>
      ))}
    </div>
  </section>
);
