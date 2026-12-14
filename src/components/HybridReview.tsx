import React, { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Clapperboard, Loader2, Mic, Pencil, RefreshCw, Video } from "lucide-react";
import type { HybridVerdict, VideoOrder } from "../types";

type Action = (orderId: string, action: string, body?: Record<string, unknown>) => Promise<void>;

interface HybridReviewProps {
  order: VideoOrder;
  withAuthToken: (url: string) => string;
  onAction: Action;
  /** Free studio check of unsaved edits (same checks as approval). */
  onCheck?: (orderId: string, patches: Array<Record<string, unknown>>) => Promise<HybridVerdict>;
}

type Draft = { speechRu?: string; visualPromptEn?: string; motionPromptEn?: string; badgeText?: string };
const FIELDS = ["speechRu", "visualPromptEn", "motionPromptEn", "badgeText"] as const;

const MODE_LABEL = {
  talking_closeup: { text: "Говорящий план · MAGI-2", cls: "bg-[#FDE7DA] text-[#9A3F12]", icon: Mic },
  broll_motion: { text: "B-roll · Wan 2.2", cls: "bg-[#E1F1EF] text-[#0D5C5F]", icon: Video },
} as const;

const NAME: Record<string, string> = { MADINA: "Мадина", P08: "Рустам" };
const usd = (v?: number) => `$${(v ?? 0).toFixed(2)}`;

/**
 * Hybrid RU order on one screen: checkpoint 1 (self-check, lines and frame
 * descriptions editable), checkpoint 2 (every start frame, redraw any) and
 * the result (real cost from the WaveSpeed ledger, «Переснять сцену №X»).
 */
export const HybridReview: React.FC<HybridReviewProps> = ({ order, withAuthToken, onAction, onCheck }) => {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [verdict, setVerdict] = useState<HybridVerdict | null>(null);
  const checkSeq = useRef(0);

  // Live validation: every edit (saved or not) is re-checked by the studio after a short pause.
  const draftKey = JSON.stringify(drafts);
  const scenesKey = order.status === "script_ready" ? JSON.stringify(order.scenes.map((s) => [s.ruNarration, s.hybrid?.visualPromptEn, s.hybrid?.motionPromptEn, s.hybrid?.badgeText])) : "";
  useEffect(() => {
    if (order.status !== "script_ready" || !onCheck) return;
    const seq = ++checkSeq.current;
    const t = setTimeout(() => {
      const patches = Object.entries(drafts).filter(([, d]) => FIELDS.some((f) => d[f] !== undefined)).map(([k, d]) => ({ index: Number(k), ...d }));
      onCheck(order.id, patches).then((v) => { if (seq === checkSeq.current) setVerdict(v); }).catch(() => undefined);
    }, 450);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey, scenesKey, order.id, order.status]);
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [picked, setPicked] = useState<Record<number, boolean>>({});
  const [revision, setRevision] = useState("");

  const run = async (key: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Действие не выполнено");
    } finally {
      setBusy(null);
    }
  };

  const phase = order.status === "script_ready" ? "script" : order.status === "storyboard_ready" ? "storyboard" : order.outputs.ru?.ready ? "result" : undefined;
  if (!phase) return null;
  const meta = order.hybridMeta;
  const est = order.costEstimate;
  const totalSec = order.scenes.reduce((a, s) => a + (s.hybrid?.audioDurationSec ?? 0), 0);

  const modeChip = (mode?: keyof typeof MODE_LABEL) => {
    const m = MODE_LABEL[mode ?? "broll_motion"];
    const Icon = m.icon;
    return (
      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${m.cls}`}>
        <Icon className="h-3 w-3" /> {m.text}
      </span>
    );
  };

  return (
    <div className="space-y-4 rounded-xl border border-[#E6DDD0] bg-white p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-lg font-semibold text-[#29231E]">
          {phase === "script" ? "Точка 1 · Сценарий" : phase === "storyboard" ? "Точка 2 · Стартовые кадры" : "Результат · RU"}
        </h2>
        <span className="text-xs text-[#655240]">
          {phase === "result"
            ? `Реальная стоимость по журналу: ${usd(order.cost.totalUsd)} (видео и кадры ${usd(order.cost.visualGenerationUsd)})`
            : est ? `Смета: ${usd(est.baseUsd)} · с запасом ${usd(est.withReserveUsd)}` : ""}
        </span>
      </div>

      {phase === "script" && meta && (
        <div className="grid gap-2 rounded-lg bg-[#FAF7F0] p-3 text-xs text-[#29231E] sm:grid-cols-3">
          <div><div className="font-semibold">Хук (0–4 с)</div><div className="text-[#655240]">{meta.hookSummary}</div></div>
          <div><div className="font-semibold">Суть одной фразой</div><div className="text-[#655240]">{meta.oneLinePremise}</div></div>
          <div><div className="font-semibold">Локации</div><div className="text-[#655240]">{meta.locationsList.join(" · ")}</div></div>
          {meta.narrativeMode && (
            <div className="sm:col-span-3"><span className="font-semibold">Подача: </span>
              <span className="text-[#655240]">{meta.narrativeMode === "storyteller" ? "сторителлер — ведёт один рассказчик" : "живой спор Мадины и Рустама"}{order.narrativeMode === "auto" ? " (выбрал сценарист)" : ""}</span></div>
          )}
        </div>
      )}

      {phase === "script" && verdict ? (
        verdict.blocking.length ? (
          <div className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
            <div className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4 shrink-0" /> Проверка студии (вживую): {verdict.blocking.length} блокирующих</div>
            <ul className="list-disc space-y-0.5 pl-5">{verdict.blocking.map((t) => <li key={t}>{t}</li>)}</ul>
          </div>
        ) : (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-xs text-emerald-900">
            <CheckCircle2 className="h-4 w-4 shrink-0" /> Проверка студии (вживую): блокирующих замечаний нет{verdict.advice.length ? `, советов: ${verdict.advice.length}` : ""}.
          </div>
        )
      ) : order.errorMessage && phase !== "result" && (
        <div className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{order.errorMessage}</span>
        </div>
      )}
      {phase === "script" && meta?.writerPasses === 2 && <p className="text-[11px] text-[#655240]">Сценарист сделал автоповтор: исправил блокирующие замечания первого прохода.</p>}
      {phase === "script" && est?.note && <p className="text-[11px] leading-relaxed text-[#655240]">{est.note}</p>}

      <ol className="space-y-3">
        {order.scenes.map((s, i) => {
          const h = s.hybrid;
          if (!h) return null;
          const d = drafts[i] ?? {};
          const dirty = (d.speechRu !== undefined && d.speechRu !== s.ruNarration) || (d.visualPromptEn !== undefined && d.visualPromptEn !== h.visualPromptEn)
            || (d.motionPromptEn !== undefined && d.motionPromptEn !== h.motionPromptEn) || (d.badgeText !== undefined && d.badgeText !== (h.badgeText ?? ""));
          const frameUrl = s.visualAssets?.startFrame?.previewUrl;
          const clipUrl = s.visualAssets?.clip?.previewUrl;
          return (
            <li key={i} className="flex flex-col gap-3 rounded-lg border border-[#F0E8DC] p-3 sm:flex-row">
              {phase !== "script" && (frameUrl || clipUrl) && (
                <div className="shrink-0">
                  {phase === "result" && clipUrl ? (
                    <video src={withAuthToken(clipUrl)} controls playsInline preload="metadata" className="aspect-[9/16] w-28 rounded bg-black object-cover" />
                  ) : (
                    <img src={withAuthToken(frameUrl!)} alt={`Кадр ${i + 1}`} className="aspect-[9/16] w-28 rounded object-cover" />
                  )}
                </div>
              )}
              <div className="min-w-0 flex-1 space-y-1.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-semibold text-[#29231E]">№{i + 1}</span>
                  {modeChip(h.shotMode)}
                  <span className="text-[#655240]">{NAME[h.speakerId] ?? h.speakerId} · {h.emotion} · {h.location}{h.ambience ? ` · фон: ${h.ambience}` : ""}{h.sfx?.length ? ` · звук: ${h.sfx.join(", ")}` : ""}</span>
                  {h.audioDurationSec ? <span className="font-mono text-[#8B7865]">{h.audioDurationSec.toFixed(1)} с</span> : null}
                  {h.badgeText && <span className="rounded bg-[#E8452C] px-1.5 py-0.5 text-[10px] font-bold uppercase text-white">{h.badgeText}</span>}
                </div>
                {phase === "script" ? (
                  <>
                    <textarea value={d.speechRu ?? s.ruNarration} rows={2}
                      onChange={(e) => setDrafts((p) => ({ ...p, [i]: { ...p[i], speechRu: e.target.value } }))}
                      className="w-full rounded border border-[#D8CCBA] px-2 py-1 text-sm" aria-label={`Реплика ${i + 1}`} />
                    <input value={d.badgeText ?? h.badgeText ?? ""} maxLength={40}
                      onChange={(e) => setDrafts((p) => ({ ...p, [i]: { ...p[i], badgeText: e.target.value } }))}
                      placeholder={i === 0 ? "Плашка-хук: 2–4 слова (обязательно)" : "Плашка (по желанию)"}
                      className="w-full rounded border border-[#D8CCBA] px-2 py-1 text-[11px]" aria-label={`Плашка ${i + 1}`} />
                    <textarea value={d.visualPromptEn ?? h.visualPromptEn} rows={3}
                      onChange={(e) => setDrafts((p) => ({ ...p, [i]: { ...p[i], visualPromptEn: e.target.value } }))}
                      className="w-full rounded border border-[#D8CCBA] px-2 py-1 font-mono text-[11px] text-[#4A3E33]" aria-label={`Кадр ${i + 1}`} />
                    <textarea value={d.motionPromptEn ?? h.motionPromptEn} rows={2}
                      onChange={(e) => setDrafts((p) => ({ ...p, [i]: { ...p[i], motionPromptEn: e.target.value } }))}
                      className="w-full rounded border border-[#D8CCBA] px-2 py-1 font-mono text-[11px] text-[#6B5B4B]" aria-label={`Движение ${i + 1}`} />
                    {dirty && (
                      <button type="button" disabled={!!busy}
                        onClick={() => run(`save${i}`, async () => { await onAction(order.id, "hybrid-scene", { index: i, ...d }); setDrafts((p) => ({ ...p, [i]: {} })); })}
                        className="inline-flex items-center gap-1 rounded bg-[#0D7377] px-3 py-1 text-[11px] font-semibold text-white disabled:opacity-50">
                        {busy === `save${i}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <Pencil className="h-3 w-3" />} Сохранить сцену
                      </button>
                    )}
                  </>
                ) : phase === "storyboard" ? (
                  <>
                    <textarea value={d.speechRu ?? s.ruNarration} rows={2}
                      onChange={(e) => setDrafts((p) => ({ ...p, [i]: { speechRu: e.target.value } }))}
                      className="w-full rounded border border-[#D8CCBA] px-2 py-1 text-sm" aria-label={`Реплика ${i + 1}`} />
                    {dirty && (
                      <button type="button" disabled={!!busy}
                        onClick={() => run(`save${i}`, async () => { await onAction(order.id, "hybrid-scene", { index: i, speechRu: d.speechRu }); setDrafts((p) => ({ ...p, [i]: {} })); })}
                        className="inline-flex items-center gap-1 rounded bg-[#0D7377] px-3 py-1 text-[11px] font-semibold text-white disabled:opacity-50">
                        {busy === `save${i}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <Mic className="h-3 w-3" />} Переозвучить реплику
                      </button>
                    )}
                  </>
                ) : (
                  <p className="text-sm text-[#29231E]">{s.ruNarration}</p>
                )}
                {phase === "storyboard" && (
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1 text-[11px]">
                      <input type="checkbox" checked={!!picked[i]} onChange={(e) => setPicked((p) => ({ ...p, [i]: e.target.checked }))} /> перерисовать
                    </label>
                    {picked[i] && (
                      <input value={notes[i] ?? ""} onChange={(e) => setNotes((p) => ({ ...p, [i]: e.target.value }))}
                        placeholder="Что исправить (по желанию)" className="min-w-0 flex-1 rounded border border-[#D8CCBA] px-2 py-1 text-[11px]" />
                    )}
                  </div>
                )}
                {phase === "result" && (
                  <div className="flex flex-wrap items-center gap-2">
                    {h.clipWarnings?.length ? <span className="text-[11px] text-amber-800">Замер: {h.clipWarnings.join("; ")}</span> : null}
                    <button type="button" disabled={!!busy}
                      onClick={() => run(`re${i}`, () => onAction(order.id, "reshoot", { sceneIndex: i }))}
                      className="inline-flex items-center gap-1 rounded border border-[#D8CCBA] px-2.5 py-1 text-[11px] font-semibold text-[#29231E] hover:bg-[#F3ECE0] disabled:opacity-50">
                      {busy === `re${i}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                      Переснять сцену №{i + 1} (≈{usd((h.shotMode === "talking_closeup" ? 0.08 * Math.max(4, Math.ceil(h.audioDurationSec ?? 4)) : 0.02 * ((h.audioDurationSec ?? 5) <= 4.8 ? 5 : 8)))})
                    </button>
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      {error && <p className="text-xs text-red-700">{error}</p>}

      {phase === "script" && (
        <div className="space-y-2">
          <div className="flex flex-col gap-2 sm:flex-row">
            <input value={revision} onChange={(e) => setRevision(e.target.value)} placeholder="Правка словами (ещё один проход сценариста, ≈$0.08)"
              className="min-w-0 flex-1 rounded-lg border border-[#D8CCBA] px-3 py-2 text-xs" />
            <button type="button" disabled={!!busy || revision.trim().length < 3}
              onClick={() => run("revise", async () => { await onAction(order.id, "revise-script", { instruction: revision }); setRevision(""); })}
              className="rounded-lg border border-[#D8CCBA] px-3 py-2 text-xs font-semibold disabled:opacity-50">Переписать</button>
          </div>
          <button type="button" disabled={!!busy || Object.values(drafts).some((d) => FIELDS.some((f) => d[f] !== undefined)) || !!verdict?.blocking.length}
            onClick={() => run("approve", () => onAction(order.id, "approve-script"))}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[#0D7377] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
            {busy === "approve" ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
            Утвердить: озвучка и стартовые кадры
          </button>
          {verdict && verdict.blocking.length > 0 && (
            verdict.overridable ? (
              <button type="button" disabled={!!busy || Object.values(drafts).some((d) => FIELDS.some((f) => d[f] !== undefined))}
                onClick={() => run("override", () => onAction(order.id, "approve-script", { override: true }))}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-amber-400 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-900 disabled:opacity-50">
                {busy === "override" ? <Loader2 className="h-4 w-4 animate-spin" /> : <AlertTriangle className="h-4 w-4" />}
                Я правил(а) текст сам(а) — утвердить вопреки замечаниям (запишется в журнал)
              </button>
            ) : (
              <p className="text-[11px] text-[#655240]">
                {verdict.hard.length ? "Эти замечания не снимаются утверждением вручную: исправьте реплику или описание." : "Утвердить вопреки замечаниям можно после своей правки текста (сохраните сцену)."}
              </p>
            )
          )}
        </div>
      )}

      {phase === "storyboard" && (
        <div className="flex flex-col gap-2 sm:flex-row">
          <button type="button" disabled={!!busy || !Object.values(picked).some(Boolean)}
            onClick={() => run("redraw", async () => {
              const items = Object.entries(picked).filter(([, v]) => v).map(([k]) => ({ sceneIndex: Number(k), note: notes[Number(k)] }));
              await onAction(order.id, "hybrid-redraw", { items });
              setPicked({});
              setNotes({});
            })}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg border border-[#D8CCBA] px-4 py-2 text-sm font-semibold disabled:opacity-50">
            <RefreshCw className="h-4 w-4" /> Перерисовать отмеченные
          </button>
          <button type="button" disabled={!!busy}
            onClick={() => run("approveSb", () => onAction(order.id, "approve-storyboard"))}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg bg-[#0D7377] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
            {busy === "approveSb" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Clapperboard className="h-4 w-4" />}
            Утвердить и снять клипы ({totalSec.toFixed(0)} с речи)
          </button>
        </div>
      )}
    </div>
  );
};
