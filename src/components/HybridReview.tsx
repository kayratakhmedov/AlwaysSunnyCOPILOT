import React, { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, Mic, RefreshCw, Trash2, Upload, Video } from "lucide-react";
import type { OrderStatus, OrderView, Scene, ScriptPreview } from "../types";

/** One owner action on the order: method, path after /api/hybrid/orders/:id, body. */
export type Act = (method: "POST" | "PATCH", path: string, body?: unknown) => Promise<void>;

export const STATUS_LABEL: Record<OrderStatus, string> = {
  generating_script: "Пишем сценарий",
  awaiting_script_approval: "Шаг 1 из 3: сценарий ждёт вас",
  generating_frames: "Рисуем кадры",
  awaiting_frames_approval: "Шаг 2 из 3: кадры ждут вас",
  generating_media: "Снимаем клипы и голоса",
  rendering: "Монтаж",
  completed: "Готово",
  failed: "Остановлено",
};

const STEPS: Array<[string, OrderStatus[]]> = [
  ["1. Сценарий", ["generating_script", "awaiting_script_approval"]],
  ["2. Кадры", ["generating_frames", "awaiting_frames_approval"]],
  ["3. Видео", ["generating_media", "rendering", "completed"]],
];

const HEROES: Array<[Scene["speaker"], string, string[]]> = [
  ["keeper", "Наш Кощей", ["wry", "piercing", "skeptical", "neutral", "signature"]],
  ["daughter", "Девушка с махалли", ["concern", "objection", "realization", "neutral", "signature"]],
  ["mechanic", "Трудяга с района", ["pride", "irritation", "embarrassed", "neutral", "signature"]],
];
const heroName = (id: string) => HEROES.find(([h]) => h === id)?.[1] ?? id;
const usd = (v?: number) => `$${(v ?? 0).toFixed(2)}`;
export const isBusy = (o: OrderView) => Boolean(o.running) || ["generating_script", "generating_frames", "generating_media", "rendering"].includes(o.status);

interface Props {
  order: OrderView;
  act: Act;
  /** The studio's check of unsaved edits (nothing saved, nothing paid). */
  preview: (scenes: Array<Partial<Scene> & { index: number }>) => Promise<ScriptPreview>;
  fileUrl: (p?: string) => string | undefined;
  withToken: (url: string) => string;
  onDelete: () => Promise<void>;
}

/** The staged order on one screen: script → frames → video, with the two owner stops. */
export const HybridReview: React.FC<Props> = ({ order, act, preview, fileUrl, withToken, onDelete }) => {
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState("");
  const [drafts, setDrafts] = useState<Record<number, Partial<Scene>>>({});
  useEffect(() => setDrafts({}), [order.id, order.status]);
  // Unsaved edits are checked by the studio as they are typed (debounced): line lengths, captions, blocking notes.
  const [live, setLive] = useState<ScriptPreview | null>(null);
  useEffect(() => {
    if (!Object.keys(drafts).length) { setLive(null); return; }
    const t = setTimeout(() => {
      preview(Object.entries(drafts).map(([k, d]) => ({ index: Number(k), ...d }))).then(setLive).catch(() => setLive(null));
    }, 400);
    return () => clearTimeout(t);
  }, [drafts, preview]);
  const check = live?.check ?? order.check;
  const lineSec = live?.lineSec ?? order.lineSec;
  const captions = live?.captions ?? order.captions;
  const working = isBusy(order) || busy;
  const run = async (fn: () => Promise<void>) => {
    if (working) return;
    setBusy(true);
    try { await fn(); } finally { setBusy(false); }
  };
  const dirty = Object.keys(drafts).length > 0;
  const stepOf = order.status === "failed" ? order.failedStatus : order.status;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">{order.title || order.topic}</h2>
          <ol className="mt-1 flex gap-3 text-xs">
            {STEPS.map(([label, sts]) => <li key={label} className={stepOf && sts.includes(stepOf) ? "font-bold text-[#0D7377]" : "opacity-60"}>{label}</li>)}
          </ol>
          <p className="mt-1 text-sm">{STATUS_LABEL[order.status]} · {order.stageMessage}</p>
          <p className="text-xs opacity-70">Потрачено: Claude {usd(order.cost.claudeUsd)} · WaveSpeed {usd(order.cost.wavespeedUsd)} · ElevenLabs {order.cost.elevenLabsChars} знаков{order.autoApprove ? " · полный автомат" : ""}</p>
        </div>
        <div className="flex gap-2">
          {order.status === "failed" && <button disabled={working} className="flex items-center gap-1 rounded border px-2 py-1 text-sm" onClick={() => run(() => act("POST", "resume"))}><RefreshCw className="h-4 w-4" />Продолжить</button>}
          <button disabled={working} className="rounded border px-2 py-1 text-sm disabled:opacity-40" onClick={onDelete} aria-label="Удалить заказ"><Trash2 className="h-4 w-4" /></button>
        </div>
      </div>
      {working && <p className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin" />{order.progressPercent}% — кнопки заблокированы, пока идёт шаг</p>}
      {order.status === "failed" && order.errorMessage && <p className="rounded bg-red-50 p-2 text-sm text-red-800">{order.errorMessage}</p>}

      {order.status === "awaiting_script_approval" && (
        <div className="space-y-2 rounded border border-black/10 p-3 text-sm">
          {order.costEstimate && <p className="text-xs">{order.costEstimate.note}</p>}
          {dirty && <p className="text-xs text-amber-900">Есть несохранённые правки — проверка ниже уже учитывает их.</p>}
          {check?.blocking.length ? (
            <div className="text-red-800"><AlertTriangle className="mr-1 inline h-4 w-4" />Блокирует: <ul className="list-disc pl-5">{check.blocking.map((t) => <li key={t}>{t}</li>)}</ul></div>
          ) : <p className="text-emerald-800"><CheckCircle2 className="mr-1 inline h-4 w-4" />Автопроверка пройдена.</p>}
          {check && check.advice.length > 0 && <details><summary>Советы ({check.advice.length})</summary><ul className="list-disc pl-5">{check.advice.map((t) => <li key={t}>{t}</li>)}</ul></details>}
          <div className="flex flex-wrap gap-2">
            <button className="rounded border px-3 py-1.5 disabled:opacity-40" disabled={!dirty || working} onClick={() => run(async () => { await act("PATCH", "script", { scenes: Object.entries(drafts).map(([k, d]) => ({ index: Number(k), ...d })) }); setDrafts({}); })}>Сохранить правки</button>
            <button className="rounded bg-[#0D7377] px-3 py-1.5 text-white disabled:opacity-40" disabled={dirty || working || (Boolean(order.check?.blocking.length) && !order.check?.overridable)} onClick={() => run(() => act("POST", "approve-script", { override: Boolean(order.check?.blocking.length) }))}>Утвердить сценарий → Сделать кадры</button>
            <button className="rounded border px-3 py-1.5 disabled:opacity-40" disabled={working} onClick={() => { if (confirm("Написать сценарий заново? Текущий пропадёт.")) void run(() => act("POST", "regenerate-script")); }}>Перегенерировать сценарий</button>
          </div>
          <div className="flex gap-2">
            <input className="flex-1 rounded border p-1.5" placeholder="Что поправить сценаристу словами" value={revision} onChange={(e) => setRevision(e.target.value)} />
            <button className="rounded border px-3 py-1.5 disabled:opacity-40" disabled={!revision.trim() || working} onClick={() => run(async () => { await act("POST", "revise-script", { instruction: revision }); setRevision(""); })}>Переписать</button>
          </div>
        </div>
      )}

      {order.status === "awaiting_frames_approval" && (
        <div className="flex flex-wrap items-center gap-3 rounded border border-black/10 p-3 text-sm">
          <button className="rounded bg-[#0D7377] px-3 py-1.5 text-white disabled:opacity-40" disabled={working} onClick={() => run(() => act("POST", "approve-frames"))}>
            Утвердить кадры и снять видео · ≈ {usd(order.mediaEstimate?.totalUsd)}
          </button>
          <span className="text-xs opacity-80">{order.mediaEstimate?.lines.map((l) => `${l.label} ≈ ${usd(l.usd)}`).join("; ")}</span>
        </div>
      )}

      {order.output?.ready && (
        <div className="space-y-2">
          <video className="mx-auto max-h-[70vh] rounded" controls src={withToken(order.output.downloadUrl)} />
          <p className="text-sm">{order.output.durationSec.toFixed(1)} с · {order.output.width}×{order.output.height} · <a className="underline" href={withToken(order.output.downloadUrl)}>MP4</a>{order.output.subtitleUrl && <> · <a className="underline" href={withToken(order.output.subtitleUrl)}>SRT</a></>}</p>
          {order.output.voicePending > 0 && <p className="rounded bg-amber-50 p-2 text-sm text-amber-900">{order.output.voicePending} закадровых реплик без голоса: ждут ElevenLabs.</p>}
        </div>
      )}

      <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {order.scenes.map((s, i) => (
          <SceneCard key={i} order={order} scene={s} i={i} caption={captions?.[i]} sec={lineSec?.[i]} draft={drafts[i] ?? {}} working={working}
            setDraft={(d) => setDrafts((all) => { const next = { ...all, [i]: { ...all[i], ...d } }; return next; })}
            act={(m, p, b) => run(() => act(m, p, b))} fileUrl={fileUrl} />
        ))}
      </ol>
    </div>
  );
};

const SceneCard: React.FC<{
  order: OrderView; scene: Scene; i: number; caption?: string; sec?: number; draft: Partial<Scene>; working: boolean;
  setDraft: (d: Partial<Scene>) => void; act: Act; fileUrl: (p?: string) => string | undefined;
}> = ({ order, scene: s, i, caption, sec, draft, working, setDraft, act, fileUrl }) => {
  const v = { ...s, ...draft };
  const talking = v.shotMode === "talking_closeup";
  const Icon = talking ? Mic : Video;
  const editScript = order.status === "awaiting_script_approval";
  const editFrame = order.status === "awaiting_frames_approval";
  const [prompt, setPrompt] = useState(s.visualPromptEn);
  useEffect(() => setPrompt(s.visualPromptEn), [s.visualPromptEn]);
  const upload = (file?: File) => {
    if (!file) return;
    const r = new FileReader();
    r.onload = () => void act("POST", `scenes/${i}/upload-frame`, { dataBase64: String(r.result) });
    r.readAsDataURL(file);
  };
  const field = "w-full rounded border p-1 text-xs";
  // The line's length against the window of its video model: MAGI-2 2.0–3.5 s, a 5 s Wan b-roll up to 4.5 s.
  const lim = order.lineLimits;
  const fits = sec === undefined || !lim ? true : talking ? sec >= lim.talking[0] - 0.15 && sec <= lim.talking[1] + 0.15 : sec <= lim.brollMax + 0.05;
  const span = !lim ? "" : talking ? `${lim.talking[0]}–${lim.talking[1]} с` : `до ${lim.brollMax} с`;
  return (
    <li className="space-y-1.5 rounded border border-black/10 p-2 text-sm">
      <div className="flex items-center justify-between text-xs">
        <span className={`flex items-center gap-1 rounded px-1.5 py-0.5 ${talking ? "bg-[#FDE7DA]" : "bg-[#E1F1EF]"}`}><Icon className="h-3 w-3" />{i + 1}. {talking ? "MAGI-2" : "Wan 2.2"}</span>
        <span className="opacity-70">{heroName(v.speaker)} · {v.emotion}{sec !== undefined && <> · <b className={fits ? "" : "text-red-700"} title={`Окно модели: ${span}`}>≈{sec.toFixed(1)} с{fits ? "" : ` (нужно ${span})`}</b></>}</span>
      </div>
      {s.clip ? <video className="aspect-[9/16] w-full rounded bg-black" controls src={fileUrl(s.clip.localPath)} />
        : s.frame ? <img className="aspect-[9/16] w-full rounded object-cover" src={fileUrl(s.frame.localPath)} alt={`Кадр ${i + 1}`} /> : null}

      {editScript ? (
        <div className="space-y-1">
          <div className="flex gap-1">
            <select className={field} value={v.speaker} onChange={(e) => setDraft({ speaker: e.target.value as Scene["speaker"] })}>
              {HEROES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
            <select className={field} value={v.shotMode} onChange={(e) => setDraft({ shotMode: e.target.value as Scene["shotMode"] })}>
              <option value="talking_closeup">Говорит в кадре (MAGI-2)</option>
              <option value="broll_motion">Закадр над b-roll (Wan 2.2)</option>
            </select>
            <select className={field} value={v.emotion} onChange={(e) => setDraft({ emotion: e.target.value })}>
              {(HEROES.find(([id]) => id === v.speaker)?.[2] ?? []).map((e) => <option key={e} value={e}>{e}</option>)}
            </select>
          </div>
          <textarea className={field} rows={2} value={v.line} onChange={(e) => setDraft({ line: e.target.value })} />
          <textarea className={field} rows={3} value={v.visualPromptEn} onChange={(e) => setDraft({ visualPromptEn: e.target.value })} title="Описание кадра (англ.)" />
          <textarea className={field} rows={2} value={v.motionPromptEn} onChange={(e) => setDraft({ motionPromptEn: e.target.value })} title="Движение (англ.)" />
        </div>
      ) : <p className="font-medium">{s.line}</p>}
      {caption && <p className="rounded bg-black/80 px-2 py-1 text-center text-xs font-extrabold tracking-wide text-white" title="Субтитры, как их увидит зритель">{caption}</p>}
      <p className="text-xs opacity-70">{s.location}{s.voice && ` · голос: ${s.voice.status}`}{s.frame?.source === "upload" ? " · свой кадр" : ""}</p>
      {s.clipWarnings?.length ? <p className="text-xs text-amber-800">{s.clipWarnings.join("; ")}</p> : null}

      {editFrame && (
        <div className="space-y-1">
          <textarea className={field} rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} title="Описание кадра (англ.)" />
          <div className="flex flex-wrap gap-1">
            <button className="rounded border px-2 py-0.5 text-xs disabled:opacity-40" disabled={working} onClick={() => act("POST", `scenes/${i}/regenerate-frame`, prompt !== s.visualPromptEn ? { visualPromptEn: prompt } : {})}>Перерисовать только этот кадр (~$0.04)</button>
            <label className="flex cursor-pointer items-center gap-1 rounded border px-2 py-0.5 text-xs"><Upload className="h-3 w-3" />Свой файл<input type="file" accept="image/png,image/jpeg" className="hidden" disabled={working} onChange={(e) => upload(e.target.files?.[0])} /></label>
          </div>
        </div>
      )}
      {["completed", "failed"].includes(order.status) && order.storyboardApproved && s.frame && (
        <button className="rounded border px-2 py-0.5 text-xs disabled:opacity-40" disabled={working} onClick={() => act("POST", `scenes/${i}/reshoot`)}>Переснять сцену с тем же кадром (платно)</button>
      )}
    </li>
  );
};
