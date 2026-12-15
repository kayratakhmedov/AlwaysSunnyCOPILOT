import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, Mic, Plus, RefreshCw, Trash2, Video } from "lucide-react";
import type { CastCard, Health, Order, Scene, Verdict } from "./types";

type OrderView = Order & { running?: boolean; check?: Verdict };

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
const fileUrl = (o: Order, p?: string) => (p ? withToken(`/api/orders/${o.id}/visuals/${p.split("/").pop()}`) : undefined);

const STATUS: Record<string, string> = {
  queued: "В очереди", scripting: "Сценарий", script_ready: "Точка 1: сценарий", framing: "Кадры", storyboard_ready: "Точка 2: кадры",
  voicing: "Голоса", filming: "Клипы", rendering: "Монтаж", completed: "Готово", failed: "Остановлено",
};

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
    setOrders(await api<Order[]>("/api/orders"));
    setCast(await api<CastCard[]>("/api/cast"));
  }, []);

  useEffect(() => { loadList().catch((e: Error) => setError(e.message)); }, [loadList]);

  const open = useCallback(async (id: string) => setCurrent(await api<OrderView>(`/api/orders/${id}`)), []);
  useEffect(() => {
    if (!current) return;
    const busy = current.running || !["script_ready", "storyboard_ready", "completed", "failed"].includes(current.status);
    if (!busy) return;
    const t = setInterval(() => { open(current.id).catch(() => undefined); }, 3000);
    return () => clearInterval(t);
  }, [current, open]);

  const act = async (path: string, body?: unknown) => {
    if (!current) return;
    setError(null);
    try {
      await api(`/api/orders/${current.id}/${path}`, { method: "POST", body: JSON.stringify(body ?? {}) });
      await open(current.id);
    } catch (e) { setError((e as Error).message); }
  };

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
                    <div className="text-xs opacity-70">{STATUS[o.status]} · {o.language.toUpperCase()} · {usd(o.cost.totalUsd)}</div>
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <CastStrip cast={cast} />
        </aside>
        <section>{current ? <OrderPanel order={current} act={act} onDelete={async () => { await api(`/api/orders/${current.id}`, { method: "DELETE" }); setCurrent(null); await loadList(); }} /> : <p className="text-sm opacity-70">Создайте заказ или выберите его в списке.</p>}</section>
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
  const [busy, setBusy] = useState(false);
  useEffect(() => setLang(language), [language]);
  return (
    <form className="space-y-2 rounded border border-black/10 p-3" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      try { const o = await api<Order>("/api/orders", { method: "POST", body: JSON.stringify({ topic, theses, coreMessage: core, language: lang }) }); setTopic(""); setTheses(""); setCore(""); await onCreated(o); }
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

const OrderPanel: React.FC<{ order: OrderView; act: (path: string, body?: unknown) => Promise<void>; onDelete: () => Promise<void> }> = ({ order, act, onDelete }) => {
  const [revision, setRevision] = useState("");
  const [notes, setNotes] = useState<Record<number, string>>({});
  const busy = order.running || !["script_ready", "storyboard_ready", "completed", "failed"].includes(order.status);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">{order.title || order.topic}</h2>
          <p className="text-sm opacity-80">{STATUS[order.status]} · {order.stageMessage}</p>
          <p className="text-xs opacity-70">Claude {usd(order.cost.claudeUsd)} · WaveSpeed {usd(order.cost.wavespeedUsd)} · ElevenLabs {order.cost.elevenLabsChars} знаков</p>
        </div>
        <div className="flex gap-2">
          {order.status === "failed" && <button className="flex items-center gap-1 rounded border px-2 py-1 text-sm" onClick={() => act("resume")}><RefreshCw className="h-4 w-4" />Продолжить</button>}
          <button disabled={order.running} className="rounded border px-2 py-1 text-sm disabled:opacity-40" onClick={onDelete} aria-label="Удалить заказ"><Trash2 className="h-4 w-4" /></button>
        </div>
      </div>
      {busy && <p className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin" />{order.progressPercent}%</p>}
      {order.errorMessage && order.status === "failed" && <p className="rounded bg-red-50 p-2 text-sm text-red-800">{order.errorMessage}</p>}
      {order.costEstimate && <p className="rounded bg-black/5 p-2 text-xs">{order.costEstimate.note}</p>}

      {order.status === "script_ready" && order.check && (
        <div className="space-y-2 rounded border border-black/10 p-3 text-sm">
          {order.check.blocking.length ? (
            <div className="text-red-800"><AlertTriangle className="mr-1 inline h-4 w-4" />Блокирует: <ul className="list-disc pl-5">{order.check.blocking.map((t) => <li key={t}>{t}</li>)}</ul></div>
          ) : <p className="text-emerald-800"><CheckCircle2 className="mr-1 inline h-4 w-4" />Автопроверка пройдена.</p>}
          {order.check.advice.length > 0 && <details><summary>Советы ({order.check.advice.length})</summary><ul className="list-disc pl-5">{order.check.advice.map((t) => <li key={t}>{t}</li>)}</ul></details>}
          <div className="flex flex-wrap gap-2">
            <button className="rounded bg-[#0D7377] px-3 py-1.5 text-white disabled:opacity-40" disabled={order.check.blocking.length > 0 && !order.check.overridable} onClick={() => act("approve-script", { override: order.check!.blocking.length > 0 })}>Утвердить сценарий и смету</button>
            <input className="min-w-[200px] flex-1 rounded border p-1.5" placeholder="Что поправить сценаристу" value={revision} onChange={(e) => setRevision(e.target.value)} />
            <button className="rounded border px-3 py-1.5 disabled:opacity-40" disabled={!revision.trim()} onClick={async () => { await act("revise-script", { instruction: revision }); setRevision(""); }}>Переписать</button>
          </div>
        </div>
      )}
      {order.status === "storyboard_ready" && <button className="rounded bg-[#0D7377] px-3 py-1.5 text-sm text-white" onClick={() => act("approve-storyboard")}>Утвердить кадры и снимать клипы</button>}

      {order.output?.ready && (
        <div className="space-y-2">
          <video className="mx-auto max-h-[70vh] rounded" controls src={withToken(order.output.downloadUrl)} />
          <p className="text-sm">{order.output.durationSec.toFixed(1)} с · {order.output.width}×{order.output.height} · <a className="underline" href={withToken(order.output.downloadUrl)}>MP4</a>{order.output.subtitleUrl && <> · <a className="underline" href={withToken(order.output.subtitleUrl)}>SRT</a></>}</p>
          {order.output.voicePending > 0 && <p className="rounded bg-amber-50 p-2 text-sm text-amber-900">{order.output.voicePending} закадровых реплик без голоса: ждут ElevenLabs (ключ и voice_id героев).</p>}
        </div>
      )}

      <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {order.scenes.map((s, i) => (
          <SceneCard key={i} order={order} scene={s} i={i} note={notes[i] ?? ""} setNote={(v) => setNotes({ ...notes, [i]: v })} act={act} />
        ))}
      </ol>
    </div>
  );
};

const VOICE_LABEL: Record<string, string> = { native_magi: "голос MAGI-2", elevenlabs_sts: "ElevenLabs STS", elevenlabs_tts: "ElevenLabs", pending_elevenlabs: "ждёт ElevenLabs" };

const SceneCard: React.FC<{ order: OrderView; scene: Scene; i: number; note: string; setNote: (v: string) => void; act: (path: string, body?: unknown) => Promise<void> }> = ({ order, scene: s, i, note, setNote, act }) => {
  const [line, setLine] = useState(s.line);
  useEffect(() => setLine(s.line), [s.line]);
  const talking = s.shotMode === "talking_closeup";
  const Icon = talking ? Mic : Video;
  return (
    <li className="space-y-1.5 rounded border border-black/10 p-2 text-sm">
      <div className="flex items-center justify-between text-xs">
        <span className={`flex items-center gap-1 rounded px-1.5 py-0.5 ${talking ? "bg-[#FDE7DA]" : "bg-[#E1F1EF]"}`}><Icon className="h-3 w-3" />{i + 1}. {talking ? "MAGI-2" : "Wan 2.2"}</span>
        <span className="opacity-70">{s.speaker} · {s.emotion}</span>
      </div>
      {s.clip ? <video className="aspect-[9/16] w-full rounded bg-black" controls src={fileUrl(order, s.clip.localPath)} />
        : s.frame ? <img className="aspect-[9/16] w-full rounded object-cover" src={fileUrl(order, s.frame.localPath)} alt={`Кадр ${i + 1}`} /> : null}
      {order.status === "script_ready" ? (
        <div className="flex gap-1">
          <textarea className="flex-1 rounded border p-1" rows={2} value={line} onChange={(e) => setLine(e.target.value)} />
          {line !== s.line && <button className="rounded border px-2" onClick={() => act("scene", { index: i, patch: { line } })}>OK</button>}
        </div>
      ) : <p className="font-medium">{s.line}</p>}
      <p className="text-xs opacity-70">{s.location}{s.voice && ` · ${VOICE_LABEL[s.voice.status]}`}</p>
      {s.clipWarnings?.length ? <p className="text-xs text-amber-800">{s.clipWarnings.join("; ")}</p> : null}
      {order.status === "storyboard_ready" && (
        <div className="flex gap-1">
          <input className="flex-1 rounded border p-1 text-xs" placeholder="Что перерисовать" value={note} onChange={(e) => setNote(e.target.value)} />
          <button className="rounded border px-2 text-xs disabled:opacity-40" disabled={!note.trim()} onClick={() => act("redraw", { index: i, note })}>Перерисовать</button>
        </div>
      )}
      {["completed", "failed"].includes(order.status) && s.clip && <button className="rounded border px-2 py-0.5 text-xs" onClick={() => act("reshoot", { index: i })}>Переснять сцену (платно)</button>}
    </li>
  );
};
