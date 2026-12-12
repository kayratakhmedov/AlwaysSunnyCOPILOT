import React, { useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, Play, RefreshCw } from "lucide-react";
import type { VideoOrder } from "../types";

interface StoryboardReviewProps {
  order: VideoOrder;
  withAuthToken: (url: string) => string;
  onApprove: (orderId: string) => Promise<void>;
  onRedraw: (orderId: string, sceneIndex: number, which: "start" | "end", note?: string) => Promise<void>;
}

const SHOT_SIZE_RU: Record<string, string> = {
  wide: "общий",
  medium: "средний",
  medium_closeup: "средне-крупный",
  closeup: "крупный",
};

/**
 * Every frame of the episode before any clip is paid: the owner sees the
 * sequence as the viewer will, with Claude's remarks on junctions, unclear
 * actions and whether the story reads, redraws what is wrong and approves.
 */
export const StoryboardReview: React.FC<StoryboardReviewProps> = ({ order, withAuthToken, onApprove, onRedraw }) => {
  const illustrated = order.productionFormat === "illustrated";
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<number, string>>({});
  const report = order.storyboardReview;
  const vb = order.episodeVisualBible;
  // Line-up first (one scale for the episode), then the master frame of every place.
  const references = [
    ...(vb?.lineupAsset?.previewUrl ? [{ key: "lineup", url: vb.lineupAsset.previewUrl, title: "Лист роста: все герои в одном масштабе", qa: undefined }] : []),
    ...(vb?.masterAsset?.previewUrl ? [{ key: vb.locationId, url: vb.masterAsset.previewUrl, title: `Мастер-кадр: ${vb.locationId}`, qa: vb.masterQa }] : []),
    ...Object.values(vb?.locations ?? {})
      .filter((l) => l.masterAsset?.previewUrl)
      .map((l) => ({ key: l.locationId, url: l.masterAsset!.previewUrl!, title: `Мастер-кадр: ${l.locationId}`, qa: l.masterQa })),
  ];
  const junctionFor = (shot: number) => report?.junctions.find((j) => j.shot === shot && !j.ok);
  const shotIssue = (shot: number) => report?.shots.find((s) => s.shot === shot && !s.ok);
  const issueCount = report ? report.junctions.filter((j) => !j.ok).length + report.shots.filter((s) => !s.ok).length : 0;

  const run = async (key: string, action: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Действие не выполнено");
    } finally {
      setBusy(null);
    }
  };

  const frame = (url: string | undefined, alt: string) =>
    url ? (
      <img
        src={withAuthToken(url)}
        alt={alt}
        loading="lazy"
        className="aspect-[9/16] w-full rounded-md border border-[#E6DDD0] bg-[#F3EEE6] object-cover"
      />
    ) : (
      <div className="flex aspect-[9/16] w-full items-center justify-center rounded-md border border-dashed border-[#D8CBB8] text-[11px] text-[#8A7660]">
        нет кадра
      </div>
    );

  return (
    <section className="space-y-5 rounded-xl border border-[#C9DCD8] bg-[#F4FAF9] p-4 sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1.5">
          <h2 className="font-display text-lg font-semibold text-[#29231E]">{illustrated ? "Иллюстрации перед монтажом" : "Раскадровка до оплаты анимации"}</h2>
          <p className="text-xs leading-relaxed text-[#4E4033]">{order.stageMessage}</p>
        </div>
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() => run("approve", () => onApprove(order.id))}
          className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-2 rounded-lg bg-[#0D7377] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0A5C5F] disabled:opacity-50"
        >
          {busy === "approve" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
          <span>{illustrated ? "Утвердить и смонтировать" : issueCount ? "Утвердить как есть и анимировать" : "Утвердить и анимировать"}</span>
        </button>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          {error}
        </p>
      )}

      {report ? (
        <div
          className={`space-y-2 rounded-lg border p-3 text-xs leading-relaxed ${
            report.passed ? "border-emerald-200 bg-emerald-50 text-emerald-950" : "border-amber-300 bg-amber-50 text-amber-950"
          }`}
        >
          <p className="flex items-center gap-1.5 font-semibold">
            {report.passed ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
            {report.passed
              ? "Claude посмотрел всю раскадровку: замечаний нет"
              : `Claude посмотрел всю раскадровку: замечаний ${issueCount}${report.storyReadable ? "" : ", история не читается"}`}
          </p>
          {report.notes && <p>{report.notes}</p>}
          {!report.storyReadable && report.storyNotes && (
            <p>
              <span className="font-semibold">История: </span>
              {report.storyNotes}
            </p>
          )}
          {order.storyboardAutoRedrawn?.length ? (
            <p className="text-[11px] opacity-80">
              Уже перерисованы автоматически после первой проверки:{" "}
              {order.storyboardAutoRedrawn.map((r) => `план ${r.shot}`).join(", ")}.
            </p>
          ) : null}
        </div>
      ) : (
        <p className="rounded-lg border border-[#E6DDD0] bg-white p-3 text-xs text-[#655240]">
          Проверка последовательности Claude не выполнялась (ключ не настроен) — посмотрите стыки сами.
        </p>
      )}

      {references.length > 0 && (
        <div className="space-y-2 rounded-lg border border-[#E6DDD0] bg-white p-3">
          <p className="text-xs text-[#4E4033]">
            <span className="font-semibold text-[#29231E]">Опорные кадры.</span> Все планы места рисуются из его мастер-кадра, а размеры людей сверяются с листом роста — никто не пропадает и не становится великаном.
          </p>
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {references.map((r) => (
              <li key={r.key} className="space-y-1">
                {frame(r.url, r.title)}
                <p className="text-[10px] leading-tight text-[#8A7660]">{r.title}</p>
                {r.qa && !r.qa.passed && <p className="text-[10px] leading-tight text-amber-800">Принят с замечанием: {r.qa.notes}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}

      <ol className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {order.scenes.map((scene, i) => {
          const a = scene.visualAssets;
          const shot = i + 1;
          const junction = junctionFor(shot);
          const issue = shotIssue(shot);
          const inherited = a?.startFrame?.operation?.startsWith("inherit:");
          const frameNotes = [
            a?.keyframeQa && !a.keyframeQa.passed ? `Начало: ${a.keyframeQa.notes}` : "",
            a?.endFrameQa && !a.endFrameQa.passed ? `Конец: ${a.endFrameQa.notes}` : "",
          ].filter(Boolean);
          const flagged = Boolean(junction || issue || frameNotes.length);
          return (
            <li
              key={i}
              className={`space-y-2.5 rounded-lg border bg-white p-3 ${flagged ? "border-amber-400" : "border-[#E6DDD0]"}`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-xs font-semibold text-[#29231E]">
                  План {shot}
                  <span className="ml-1.5 font-normal text-[#8A7660]">
                    {SHOT_SIZE_RU[scene.shotPlan?.shotSize ?? ""] ?? scene.shotPlan?.shotSize ?? ""}
                    {inherited ? " · продолжает предыдущий" : ""}
                  </span>
                </p>
              </div>
              {junction && (
                <p className="rounded-md bg-amber-100 px-2 py-1 text-[11px] leading-snug text-amber-950">
                  <span className="font-semibold">Стык: </span>
                  {junction.problem}
                </p>
              )}
              <div className="grid grid-cols-2 gap-2">
                <figure className="space-y-1">
                  {frame(a?.startFrame?.previewUrl, `План ${shot}, начало`)}
                  <figcaption className="text-center text-[10px] text-[#8A7660]">начало</figcaption>
                </figure>
                {!illustrated && <figure className="space-y-1">
                  {frame(a?.endFrame?.previewUrl, `План ${shot}, конец`)}
                  <figcaption className="text-center text-[10px] text-[#8A7660]">конец</figcaption>
                </figure>}
              </div>
              <p className="text-xs leading-snug text-[#4E4033]">
                {scene.ruNarration?.trim() ? (
                  `«${scene.ruNarration.trim()}»${scene.replyRu ? ` — «${scene.replyRu}»` : ""}`
                ) : (
                  <span className="italic text-[#8A7660]">без реплики</span>
                )}
              </p>
              {scene.shotPlan?.propsInFrame && (
                <p className="text-[11px] leading-snug text-[#8A7660]">
                  Предметы в кадре: {scene.shotPlan.propsInFrame.join(", ") || "ничего, кроме того, что в руках"}
                </p>
              )}
              {issue && (
                <p className="rounded-md bg-amber-100 px-2 py-1 text-[11px] leading-snug text-amber-950">{issue.problem}</p>
              )}
              {frameNotes.length > 0 && (
                <details className="text-[11px] leading-snug text-amber-800">
                  <summary className="cursor-pointer font-semibold">Кадр принят с замечанием проверки</summary>
                  {frameNotes.map((n) => (
                    <p key={n} className="mt-1">
                      {n}
                    </p>
                  ))}
                </details>
              )}
              <label className="block">
                <span className="sr-only">Что исправить в плане {shot}</span>
                <textarea
                  rows={2}
                  value={notes[i] ?? ""}
                  onChange={(e) => setNotes((prev) => ({ ...prev, [i]: e.target.value }))}
                  placeholder="Что исправить (необязательно)"
                  className="w-full resize-y rounded-md border border-[#E6DDD0] px-2 py-1.5 text-xs text-[#29231E] placeholder:text-[#A8977F] focus:border-[#0D7377] focus:outline-none"
                />
              </label>
              <div className="flex flex-wrap gap-2">
                {(["start", "end"] as const).filter(which => !illustrated || which === "start").map((which) => {
                  if (which === "start" && inherited) return null;
                  const key = `${i}:${which}`;
                  return (
                    <button
                      key={which}
                      type="button"
                      disabled={Boolean(busy)}
                      onClick={() =>
                        run(key, () =>
                          onRedraw(order.id, i, which, (notes[i] ?? "").trim() || issue?.problem || junction?.problem)
                        )
                      }
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-[#0D7377] px-2.5 py-1 text-[11px] font-semibold text-[#0D7377] hover:bg-[#E5F2F1] disabled:opacity-50"
                    >
                      {busy === key ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                      {which === "start" ? "Перерисовать начало" : "Перерисовать конец"}
                    </button>
                  );
                })}
              </div>
            </li>
          );
        })}
      </ol>
      <p className="text-[11px] leading-relaxed text-[#655240]">
        {illustrated ? "Перерисовка заказывает только выбранную иллюстрацию." :
          "Перерисовка начала меняет и конец плана. После перерисовки Claude снова проверяет раскадровку."}
      </p>
    </section>
  );
};
