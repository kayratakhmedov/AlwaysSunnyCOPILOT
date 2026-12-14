import React, { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileText,
  Film,
  Loader2,
  Play,
  Send,
  Trash2,
} from "lucide-react";
import type { CharacterCard, HybridVerdict, VideoOrder } from "../types";
import { ScriptReview } from "./ScriptReview";
import { StoryboardReview } from "./StoryboardReview";
import { HybridReview } from "./HybridReview";
import { PitchPicker } from "./PitchPicker";

interface OrderWorkspaceProps {
  order: VideoOrder;
  cast: CharacterCard[];
  authToken?: string;
  onApplyEdit: (orderId: string, instruction: string) => Promise<void>;
  onDeleteOrder: (orderId: string) => Promise<void>;
  onResumeOrder?: (orderId: string) => Promise<void>;
  onUzReview?: (orderId: string, approved: boolean, note?: string) => Promise<void>;
  onRedrawFrame?: (orderId: string, sceneIndex: number, which: "start" | "end", note?: string) => Promise<void>;
  onApproveScript?: (orderId: string) => Promise<void>;
  onApproveStoryboard?: (orderId: string) => Promise<void>;
  onChoosePitch?: (orderId: string, index: number, note?: string) => Promise<void>;
  onRegeneratePitches?: (orderId: string, note?: string) => Promise<void>;
  onReviseScript?: (orderId: string, instruction: string) => Promise<void>;
  onEditScriptLine?: (
    orderId: string,
    index: number,
    patch: { ruNarration?: string; uzNarration?: string }
  ) => Promise<void>;
  /** Any order action by its API name (hybrid: hybrid-scene, hybrid-redraw, reshoot…). */
  onOrderAction?: (orderId: string, action: string, body?: Record<string, unknown>) => Promise<void>;
  onHybridCheck?: (orderId: string, patches: Array<Record<string, unknown>>) => Promise<HybridVerdict>;
}

type DetailTab = "sources" | "script" | "cost";

const PIPELINE_STEPS: Array<{ key: VideoOrder["status"]; label: string }> = [
  { key: "fact_checking", label: "Фактчекинг" },
  { key: "concepts_ready", label: "Выбор сюжета" },
  { key: "scripting", label: "Сценарий и проверка критиком" },
  { key: "voicing", label: "Озвучка RU/UZ" },
  { key: "visual_generating", label: "Кадры и раскадровка" },
  { key: "storyboard_ready", label: "Утверждение раскадровки и анимация" },
  { key: "rendering", label: "Монтаж 1080×1920" },
  { key: "auditing", label: "ОТК" },
];

function formatBytes(bytes: number): string {
  if (!bytes) return "0 КБ";
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
  }
  return `${Math.round(bytes / 1024)} КБ`;
}

function getStageStatusLabel(status: VideoOrder["status"]): string {
  switch (status) {
    case "queued":
      return "В очереди";
    case "fact_checking":
      return "Фактчекинг";
    case "scripting":
      return "Сценарий";
    case "script_ready":
      return "Сценарий: остались замечания";
    case "concepts_ready":
      return "Выбор сюжета";
    case "voicing":
      return "Озвучка";
    case "visual_generating":
      return "Кадры и Wan";
    case "waiting_quota":
      return "Ожидает квоты ZeroGPU";
    case "storyboard_ready":
      return "Раскадровка на утверждении";
    case "waiting_visual_review":
      return "Проверка клипа перед продолжением";
    case "rendering":
      return "Монтаж";
    case "auditing":
      return "Проверка ОТК";
    case "completed":
      return "Готово";
    case "failed":
      return "Ошибка";
  }
}

export const OrderWorkspace: React.FC<OrderWorkspaceProps> = ({
  order,
  cast,
  authToken,
  onApplyEdit,
  onDeleteOrder,
  onResumeOrder,
  onUzReview,
  onRedrawFrame,
  onApproveScript,
  onApproveStoryboard,
  onChoosePitch,
  onRegeneratePitches,
  onReviseScript,
  onEditScriptLine,
  onOrderAction,
  onHybridCheck,
}) => {
  const hybrid = order.productionFormat === "hybrid";
  const withAuthToken = (url: string): string => {
    if (!authToken) return url;
    const sep = url.includes("?") ? "&" : "?";
    return `${url}${sep}token=${encodeURIComponent(authToken)}`;
  };
  const [detailTab, setDetailTab] = useState<DetailTab>("sources");
  const [editInstruction, setEditInstruction] = useState("");
  const [submittingEdit, setSubmittingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [resuming, setResuming] = useState(false);
  const [uzNote, setUzNote] = useState("");
  const [uzSaving, setUzSaving] = useState(false);
  const [uzError, setUzError] = useState<string | null>(null);

  const submitUzReview = async (approved: boolean) => {
    if (!onUzReview || uzSaving) return;
    setUzSaving(true);
    setUzError(null);
    try {
      await onUzReview(order.id, approved, uzNote);
    } catch (err) {
      setUzError(err instanceof Error ? err.message : "Не удалось сохранить проверку");
    } finally {
      setUzSaving(false);
    }
  };

  const isRunning =
    order.status !== "completed" &&
    order.status !== "failed" &&
    order.status !== "waiting_quota" &&
    order.status !== "waiting_visual_review" &&
    order.status !== "script_ready" &&
    order.status !== "storyboard_ready" &&
    order.status !== "concepts_ready";

  // Clips are drawn under "visual_generating" too, after the storyboard is approved.
  const stepKey: VideoOrder["status"] =
    order.status === "visual_generating" && order.storyboardApproved
      ? "storyboard_ready"
      : order.status === "script_ready"
        ? "scripting"
        : order.status;
  const currentStepIdx = PIPELINE_STEPS.findIndex((s) => s.key === stepKey);

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = editInstruction.trim();
    if (trimmed.length < 3 || isRunning || submittingEdit) return;
    setSubmittingEdit(true);
    setEditError(null);
    try {
      await onApplyEdit(order.id, trimmed);
      setEditInstruction("");
    } catch (err) {
      setEditError(
        err instanceof Error ? err.message : "Не удалось отправить правку"
      );
    } finally {
      setSubmittingEdit(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Order header */}
      <div className="flex flex-col gap-4 border-b border-[#E6DDD0] pb-6 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#655240]">
            <span className="font-mono text-[#985E36]">{order.id}</span>
            <span aria-hidden="true">·</span>
            <span>{getStageStatusLabel(order.status)}</span>
            {order.visualProvider && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  {order.visualProvider === "wavespeed"
                    ? "WaveSpeed"
                    : "Gradio / ZeroGPU"}
                </span>
              </>
            )}
            {order.visualOnly && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-semibold text-amber-800">
                  визуальный пилот без озвучки
                </span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>
              {order.durationMode === "pilot" ? "Пилот 10–15 с" : "Выпуск 40–60 с"}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              Себестоимость ${order.cost.totalUsd.toFixed(2)}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {new Date(order.createdAt).toLocaleString("ru-RU", {
                day: "2-digit",
                month: "2-digit",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </span>
          </div>
          <h1
            className="font-display text-2xl font-bold tracking-tight text-[#29231E]"
            style={{ textWrap: "balance" }}
          >
            {order.titleRu || order.topic}
          </h1>
          {order.titleUz && order.titleUz !== order.titleRu && (
            <p className="text-sm text-[#655240]">{order.titleUz}</p>
          )}
        </div>

        <button
          type="button"
          onClick={() => void onDeleteOrder(order.id)}
          disabled={isRunning}
          title="Удалить заказ"
          aria-label="Удалить заказ"
          className="inline-flex min-h-[40px] shrink-0 items-center gap-2 self-start rounded-lg border border-[#E6DDD0] bg-white px-3 py-2 text-xs font-medium text-[#655240] transition-colors hover:border-red-300 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
        >
          <Trash2 className="h-3.5 w-3.5" />
          <span>Удалить</span>
        </button>
      </div>

      {/* Live pipeline progress */}
      {isRunning && (
        <div className="rounded-xl border border-[#E6DDD0] bg-white p-5">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <Loader2 className="h-4 w-4 animate-spin text-[#0D7377]" />
              <span className="text-sm font-semibold text-[#29231E]">
                {order.stageMessage}
              </span>
            </div>
            <span className="font-mono text-xs font-medium tabular-nums text-[#655240]">
              {order.progressPercent}%
            </span>
          </div>

          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[#EFE7D8]">
            <div
              className="h-full bg-[#0D7377] transition-all duration-300"
              style={{ width: `${order.progressPercent}%` }}
            />
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2 text-xs sm:grid-cols-6">
            {PIPELINE_STEPS.map((step, idx) => {
              const isDone = currentStepIdx > idx;
              const isCurrent = currentStepIdx === idx;
              return (
                <div
                  key={step.key}
                  className={`py-1 ${
                    isCurrent
                      ? "font-semibold text-[#0D7377]"
                      : isDone
                        ? "text-[#29231E]"
                        : "text-[#9A8B7A]"
                  }`}
                >
                  {idx + 1}. {step.label}
                </div>
              );
            })}
          </div>
          <p className="mt-3 text-xs text-[#655240]">
            Сборка выполняется на сервере в фоне — страницу можно закрыть и вернуться позже.
          </p>
        </div>
      )}

      {/* Waiting for ZeroGPU quota (Free or HF PRO included quota) */}
      {order.status === "waiting_quota" && (
        <div className="rounded-xl border border-amber-300 bg-amber-50/90 p-5 text-sm text-amber-950">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-3">
              <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div className="space-y-1.5">
                <p className="font-semibold">
                  {order.visualProvider === "wavespeed"
                    ? `Приостановлен на шаге ${order.quotaPauseStep ?? "сборки"} · выбран WaveSpeed (ZeroGPU не используется)`
                    : `Ожидает квоты ZeroGPU${order.quotaPauseStep ? ` · шаг ${order.quotaPauseStep}` : ""}`}
                </p>
                <p className="text-xs leading-relaxed text-amber-900">
                  {order.stageMessage}
                </p>
                {order.quotaErrorMessage && (
                  <p className="rounded border border-amber-200 bg-white/80 px-2.5 py-1.5 font-mono text-[11px] leading-snug text-amber-950">
                    Ответ Hugging Face: {order.quotaErrorMessage}
                  </p>
                )}

                {order.quotaResetAt && (
                  <p className="font-mono text-[11px] text-amber-800">
                    Восстановление квоты:{" "}
                    {new Date(order.quotaResetAt).toLocaleString("ru-RU")}
                  </p>
                )}
              </div>
            </div>
            {onResumeOrder && (
              <button
                type="button"
                disabled={resuming}
                onClick={async () => {
                  setResuming(true);
                  try {
                    await onResumeOrder(order.id);
                  } finally {
                    setResuming(false);
                  }
                }}
                className="inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-lg bg-[#0D7377] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0A5C5F] disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                <span>{resuming ? "Запуск..." : "Продолжить"}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {hybrid && onOrderAction && (
        <HybridReview order={order} withAuthToken={withAuthToken} onAction={onOrderAction} onCheck={onHybridCheck} />
      )}

      {!hybrid && onApproveScript &&
        onReviseScript &&
        onEditScriptLine &&
        order.scenes.length > 0 &&
        (order.status === "script_ready" ||
          (order.status === "scripting" && order.approveScriptBeforeVisuals && !order.scriptApproved)) && (
          <ScriptReview
            order={order}
            cast={cast}
            onApprove={onApproveScript}
            onRevise={onReviseScript}
            onEditLine={onEditScriptLine}
          />
        )}

      {order.status === "concepts_ready" && onChoosePitch && onRegeneratePitches && (
        <PitchPicker order={order} onChoose={onChoosePitch} onRegenerate={onRegeneratePitches} />
      )}

      {!hybrid && order.status === "storyboard_ready" && onApproveStoryboard && onRedrawFrame && (
        <StoryboardReview
          order={order}
          withAuthToken={withAuthToken}
          onApprove={onApproveStoryboard}
          onRedraw={onRedrawFrame}
        />
      )}

      {order.status === "waiting_visual_review" && (
        <div className="space-y-4 rounded-xl border border-sky-300 bg-sky-50/90 p-5 text-sm text-sky-950">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1.5">
              <p className="font-semibold">Контрольная остановка перед расходом остатка</p>
              <p className="text-xs leading-relaxed text-sky-900">
                {order.stageMessage}
              </p>
            </div>
            {onResumeOrder && (
              <button
                type="button"
                disabled={resuming}
                onClick={async () => {
                  setResuming(true);
                  try {
                    await onResumeOrder(order.id);
                  } finally {
                    setResuming(false);
                  }
                }}
                className="inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-lg bg-[#0D7377] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0A5C5F] disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                <span>{resuming ? "Запуск..." : "Продолжить после проверки"}</span>
              </button>
            )}
            {onRedrawFrame && /кадр не прошёл проверку/.test(order.stageMessage) && (
              <button
                type="button"
                disabled={resuming}
                onClick={async () => {
                  setResuming(true);
                  try {
                    await onRedrawFrame(
                      order.id,
                      order.visualReviewSceneIndex ?? 0,
                      /конечный кадр/.test(order.stageMessage) ? "end" : "start"
                    );
                  } finally {
                    setResuming(false);
                  }
                }}
                className="inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-lg border border-[#0D7377] px-4 py-2 text-xs font-semibold text-[#0D7377] disabled:opacity-50"
              >
                Перерисовать кадр (~$0.02)
              </button>
            )}
          </div>
          {(() => {
            const scene = order.scenes[order.visualReviewSceneIndex ?? 0];
            const clip = scene?.visualAssets?.clip;
            if (!clip?.previewUrl) return null;
            return (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-[180px_1fr]">
                {scene.visualAssets?.startFrame?.previewUrl && (
                  <img
                    src={withAuthToken(scene.visualAssets.startFrame.previewUrl)}
                    alt={`Ключевой кадр сцены ${(order.visualReviewSceneIndex ?? 0) + 1}`}
                    className="mx-auto max-h-[320px] rounded-lg border border-sky-200 object-contain"
                  />
                )}
                <video
                  controls
                  playsInline
                  preload="metadata"
                  src={withAuthToken(clip.previewUrl)}
                  className="mx-auto max-h-[480px] w-full max-w-[270px] rounded-lg border border-sky-200 bg-black object-contain"
                />
              </div>
            );
          })()}
        </div>
      )}

      {/* Explicit error message if pipeline failed */}
      {order.status === "failed" && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50/80 p-4 text-sm text-red-900"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
              <div className="space-y-1">
                <p className="font-semibold">Сборка не завершена</p>
                <p className="text-xs leading-relaxed text-red-800">
                  {order.errorMessage || order.stageMessage}
                </p>
              </div>
            </div>
            {onResumeOrder && order.scenes.length > 0 && (
              <button
                type="button"
                disabled={resuming}
                onClick={async () => {
                  setResuming(true);
                  try {
                    await onResumeOrder(order.id);
                  } finally {
                    setResuming(false);
                  }
                }}
                className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-red-900 hover:bg-red-100 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                <span>{resuming ? "Запуск..." : "Продолжить"}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Two downloadable vertical MP4 outputs (RU & UZ) */}
      {(order.outputs.ru?.ready || order.outputs.uz?.ready) && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-display text-lg font-semibold text-[#29231E]">
              Готовые вертикальные MP4 (9:16)
            </h2>
            <span className="text-xs text-[#655240]">
              Общий видеоряд · Маша (Русский) и Мадина / герои (O‘zbekcha)
            </span>
          </div>

          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
            {(["ru", "uz"] as const).map((lang) => {
              const out = order.outputs[lang];
              if (!out?.ready) return null;
              const isRu = lang === "ru";
              return (
                <div
                  key={lang}
                  className="flex flex-col overflow-hidden rounded-xl border border-[#E6DDD0] bg-white"
                >
                  <div className="flex items-center justify-between border-b border-[#F0E8DC] px-4 py-3">
                    <div>
                      <div className="text-sm font-semibold text-[#29231E]">
                        {isRu ? "Русский" : "O‘zbekcha"}
                      </div>
                      <div className="font-mono text-[11px] tabular-nums text-[#655240]">
                        {out.width}×{out.height} · {out.durationSec.toFixed(1)} с ·{" "}
                        {formatBytes(out.sizeBytes)}
                        {out.visualModeLabel ? ` · ${out.visualModeLabel}` : ""}
                      </div>
                    </div>
                    <Film className="h-4 w-4 text-[#985E36]" />
                  </div>

                  <div className="flex justify-center bg-[#1B1612]">
                    <video
                      key={withAuthToken(out.downloadUrl)}
                      controls
                      playsInline
                      preload="metadata"
                      className="aspect-[9/16] max-h-[460px] w-full max-w-[270px] bg-black object-contain"
                      src={withAuthToken(out.downloadUrl)}
                    />
                  </div>

                  <div className="space-y-2.5 border-t border-[#F0E8DC] p-4">
                    <div className="flex flex-wrap items-center gap-3">
                      <a
                        href={`${withAuthToken(out.downloadUrl)}${withAuthToken(out.downloadUrl).includes("?") ? "&" : "?"}dl=1`}
                        download={`sunny-${order.id}-${lang}.mp4`}
                        className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg bg-[#0D7377] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#0A5C5F] whitespace-nowrap"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>{isRu ? "Скачать RU.mp4" : "Скачать UZ.mp4"}</span>
                      </a>
                      <a
                        href={withAuthToken(out.subtitleUrl)}
                        download={`sunny-${order.id}-${lang}.srt`}
                        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#E6DDD0] bg-[#FAF7F0] px-3 py-2 text-xs font-medium text-[#29231E] transition-colors hover:bg-[#F3ECE0] whitespace-nowrap"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        <span>.SRT</span>
                      </a>
                    </div>
                    {out.sha256 && (
                      <div className="truncate font-mono text-[10px] text-[#8B7865]">
                        SHA-256: {out.sha256.slice(0, 20)}…
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Native-speaker check of the Uzbek version */}
      {order.status === "completed" && order.scenes.some((sc) => sc.uzNarration || sc.uzSubtitle) && (
        <div className="space-y-3 border-t border-[#E6DDD0] pt-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-display text-base font-semibold text-[#29231E]">
              Проверка узбекского носителем
            </h3>
            <span
              className={`text-xs font-medium ${
                order.uzReview?.status === "approved" ? "text-emerald-700" : "text-amber-700"
              }`}
            >
              {order.uzReview?.status === "approved"
                ? "проверено носителем"
                : "ждёт проверки: модели не гарантируют естественный узбекский"}
            </span>
          </div>
          <ol className="space-y-1.5 text-sm text-[#29231E]">
            {order.scenes
              .filter((sc) => sc.uzNarration || sc.uzSubtitle)
              .map((sc) => (
                <li key={sc.index} className="grid grid-cols-1 gap-0.5 sm:grid-cols-2 sm:gap-3">
                  <span>
                    <span className="text-[#985E36]">{sc.index + 1}. {sc.characterNameUz}:</span>{" "}
                    {sc.uzNarration || sc.uzSubtitle}
                  </span>
                  <span className="text-xs text-[#655240]">RU: {sc.ruNarration || sc.ruSubtitle}</span>
                </li>
              ))}
          </ol>
          <textarea
            id="uz-review-note"
            rows={2}
            value={uzNote}
            onChange={(e) => setUzNote(e.target.value)}
            placeholder="Замечание носителя (необязательно). Исправление реплики — через поле «Что исправить?» ниже."
            className="w-full rounded-lg border border-[#D8CCBA] bg-white px-3 py-2 text-sm text-[#29231E] placeholder:text-[#9A8B7A] focus:border-[#0D7377] focus:outline-none"
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={uzSaving || !onUzReview}
              onClick={() => void submitUzReview(true)}
              className="min-h-[40px] rounded-lg bg-[#0D7377] px-4 text-sm font-medium text-white disabled:opacity-50"
            >
              Узбекский звучит естественно
            </button>
            {order.uzReview?.status === "approved" && (
              <button
                type="button"
                disabled={uzSaving || !onUzReview}
                onClick={() => void submitUzReview(false)}
                className="min-h-[40px] rounded-lg border border-[#D8CCBA] px-4 text-sm text-[#29231E] disabled:opacity-50"
              >
                Снять отметку
              </button>
            )}
          </div>
          {order.uzReview?.note && (
            <p className="text-xs text-[#655240]">Замечание: {order.uzReview.note}</p>
          )}
          {uzError && <p className="text-xs text-red-700">{uzError}</p>}
        </div>
      )}

      {/* Partial edit field */}
      {(order.status === "completed" ||
        (order.status === "failed" && order.scenes.length > 0)) && (
        <form
          onSubmit={handleEditSubmit}
          className="space-y-3 border-t border-[#E6DDD0] pt-6"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <label
              htmlFor="partial-edit-input"
              className="font-display text-base font-semibold text-[#29231E]"
            >
              Что исправить?
            </label>
            <span className="text-xs text-[#655240]">
              Точечная правка: при изменении только UZ субтитров русский MP4 остаётся прежним
            </span>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              id="partial-edit-input"
              type="text"
              value={editInstruction}
              onChange={(e) => setEditInstruction(e.target.value)}
              placeholder="Например: поправь только узбекский субтитр в 1-й сцене или замени героя на Зилолу (P01)"
              className="min-h-[44px] flex-1 rounded-lg border border-[#D8CCBA] bg-white px-3.5 py-2 text-sm text-[#29231E] placeholder:text-[#9A8B7A] focus:border-[#0D7377] focus:outline-none"
              disabled={submittingEdit || isRunning}
            />
            <button
              type="submit"
              disabled={submittingEdit || isRunning || editInstruction.trim().length < 3}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-lg bg-[#29231E] px-5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#3F352E] disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
            >
              <Send className="h-3.5 w-3.5" />
              <span>Применить правку</span>
            </button>
          </div>

          {editError && (
            <p className="text-xs font-medium text-red-700">{editError}</p>
          )}

          {order.editHistory.length > 0 && (
            <div className="pt-2">
              <div className="text-xs font-medium text-[#655240]">
                История правок
              </div>
              <ul className="mt-2 divide-y divide-[#F0E8DC] border-t border-[#F0E8DC]">
                {order.editHistory.map((item) => (
                  <li key={item.id} className="py-2 text-xs text-[#655240]">
                    <span className="font-medium text-[#29231E]">
                      {item.instruction}
                    </span>
                    <span className="mx-1.5 text-[#C5B6A2]">·</span>
                    <span>{item.summary}</span>
                    {item.preservedRuVideo && (
                      <>
                        <span className="mx-1.5 text-[#C5B6A2]">·</span>
                        <span className="font-mono text-[11px] text-[#0D7377]">
                          RU.mp4 сохранён без изменений
                        </span>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </form>
      )}

      {/* Sources, Script, Cost & Audit segmented section */}
      {(order.verifiedFacts.length > 0 ||
        order.scenes.length > 0 ||
        order.audit) && (
        <div className="space-y-5 border-t border-[#E6DDD0] pt-6">
          <div className="inline-flex flex-wrap gap-1 rounded-lg border border-[#E6DDD0] bg-[#F3ECE0] p-1">
            <button
              type="button"
              onClick={() => setDetailTab("sources")}
              className={`min-h-[38px] rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                detailTab === "sources"
                  ? "bg-white text-[#29231E] shadow-sm"
                  : "text-[#655240] hover:text-[#29231E]"
              }`}
            >
              Источники и факты
            </button>
            <button
              type="button"
              onClick={() => setDetailTab("script")}
              className={`min-h-[38px] rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                detailTab === "script"
                  ? "bg-white text-[#29231E] shadow-sm"
                  : "text-[#655240] hover:text-[#29231E]"
              }`}
            >
              Сценарий по сценам ({order.scenes.length})
            </button>
            <button
              type="button"
              onClick={() => setDetailTab("cost")}
              className={`min-h-[38px] rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                detailTab === "cost"
                  ? "bg-white text-[#29231E] shadow-sm"
                  : "text-[#655240] hover:text-[#29231E]"
              }`}
            >
              Себестоимость и ОТК
            </button>
          </div>

          {detailTab === "sources" && (
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
              <div className="space-y-3">
                <h3 className="font-display text-base font-semibold text-[#29231E]">
                  Проверенные факты
                </h3>
                {order.verifiedFacts.length === 0 ? (
                  <p className="text-xs text-[#655240]">Факты ещё собираются.</p>
                ) : (
                  <ol className="space-y-2.5 text-sm leading-relaxed text-[#4A3E35]">
                    {order.verifiedFacts.map((fact, idx) => (
                      <li key={idx} className="flex gap-2.5">
                        <span className="pt-0.5 font-mono text-xs font-medium text-[#985E36] tabular-nums">
                          {String(idx + 1).padStart(2, "0")}
                        </span>
                        <span>{fact}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>

              <div className="space-y-3">
                <h3 className="font-display text-base font-semibold text-[#29231E]">
                  Первоисточники
                </h3>
                {order.sources.length === 0 ? (
                  <p className="text-xs text-[#655240]">
                    Внешние ссылки для этой истории не приложены.
                  </p>
                ) : (
                  <ul className="divide-y divide-[#E6DDD0] border-t border-[#E6DDD0]">
                    {order.sources.map((src, idx) => (
                      <li key={idx} className="py-2.5">
                        <a
                          href={src.uri}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="group flex items-start justify-between gap-3 text-sm text-[#29231E] hover:text-[#0D7377]"
                        >
                          <span className="line-clamp-2 font-medium">
                            {src.title}
                          </span>
                          <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#985E36] group-hover:text-[#0D7377]" />
                        </a>
                        <div className="mt-0.5 truncate font-mono text-[11px] text-[#8B7865]">
                          {src.uri}
                          {src.checkedAt ? ` · сверено ${src.checkedAt}` : ""}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {detailTab === "script" && (
            <div className="space-y-4">
              {(order.coreMessage || (order.storyConcepts && order.storyConcepts.length > 0)) && (
                <div className="rounded-xl border border-[#E6DDD0] bg-white p-4 space-y-2">
                  {order.coreMessage && (
                    <div className="text-xs text-[#29231E]">
                      <strong>Мысль выпуска:</strong> {order.coreMessage}
                    </div>
                  )}
                  {order.storyConcepts && order.storyConcepts.length > 0 && (
                    <div>
                      <div className="text-xs font-semibold text-[#29231E]">
                        Замыслы комнаты сценаристов
                      </div>
                      <ol className="mt-1 space-y-1 text-xs text-[#655240]">
                        {order.storyConcepts.map((c, idx) => (
                          <li
                            key={idx}
                            className={idx === order.chosenConceptIndex ? "font-semibold text-[#0D7377]" : ""}
                          >
                            {idx + 1}. [{c.heroId}] {c.logline}
                            {idx === order.chosenConceptIndex ? " — выбран" : ""}
                          </li>
                        ))}
                      </ol>
                      {order.conceptChoiceReason && (
                        <p className="mt-1 text-[11px] text-[#655240]">{order.conceptChoiceReason}</p>
                      )}
                    </div>
                  )}
                  {order.scriptCritique && (
                    <div className="text-xs text-[#4A3E35]">
                      <strong>Критик:</strong>{" "}
                      {order.scriptCritique.verdict === "approve" ? "одобрил" : "потребовал правок"}
                      {order.scriptCritique.revised ? " · сценарий переписан один раз" : ""}
                      {" · "}
                      {Object.entries(order.scriptCritique.scores)
                        .map(([k, v]) => `${k}: ${v}/5`)
                        .join(", ")}
                      {order.scriptCritique.mustFix.length > 0 && (
                        <ul className="mt-1 space-y-0.5 text-[11px] text-amber-800">
                          {order.scriptCritique.mustFix.map((m, i) => (
                            <li key={i}>• {m}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                  {order.scriptModel && (
                    <div className="text-[11px] text-[#655240]">Сценарий писала модель: {order.scriptModel}</div>
                  )}
                </div>
              )}
              {order.openingOptions && order.openingOptions.length > 0 && (
                <div className="rounded-xl border border-[#E6DDD0] bg-[#FAF5EB] p-4">
                  <div className="text-xs font-semibold text-[#29231E]">
                    Варианты первого кадра, рассмотренные сценаристом:
                  </div>
                  <ol className="mt-2 space-y-1 text-xs text-[#655240]">
                    {order.openingOptions.map((opt, idx) => (
                      <li key={idx}>
                        {idx + 1}. {opt}
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              <div className="divide-y divide-[#E6DDD0] border-t border-[#E6DDD0]">
                {order.scenes.map((scene) => {
                  const hero = cast.find((c) => c.id === scene.characterId);
                  return (
                    <div
                      key={scene.index}
                      className="grid grid-cols-1 gap-4 py-5 md:grid-cols-12"
                    >
                      <div className="flex items-start gap-3 md:col-span-3">
                        <div className="h-20 w-14 shrink-0 overflow-hidden rounded-lg border border-[#E6DDD0] bg-[#FAF5EB]">
                          {hero?.imageUrl ? (
                            <img
                              src={hero.imageUrl}
                              alt={`${scene.characterId} · ${scene.characterNameRu}`}
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-contain p-0.5"
                            />
                          ) : null}
                        </div>
                        <div className="min-w-0">
                          <div className="font-mono text-[11px] text-[#985E36]">
                            Сцена {scene.index + 1} · {scene.characterId}
                          </div>
                          <div className="text-sm font-semibold text-[#29231E]">
                            {scene.characterNameRu}
                          </div>
                          <div className="font-mono text-[11px] tabular-nums text-[#655240]">
                            RU {scene.actualRuSeconds ?? scene.targetSeconds} с · UZ{" "}
                            {scene.actualUzSeconds ?? scene.targetSeconds} с
                          </div>
                          {scene.settingSheet && (
                            <div className="font-mono text-[10px] text-[#8B7865]">
                              style/{scene.settingSheet}.png
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="space-y-3 md:col-span-9">
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                          <div>
                            <div className="text-[11px] font-medium text-[#655240]">
                              Русский ({scene.speakerRuId || scene.characterId})
                            </div>
                            <p className="mt-1 text-sm leading-relaxed text-[#29231E]">
                              {scene.ruNarration}
                            </p>
                          </div>
                          <div>
                            <div className="text-[11px] font-medium text-[#655240]">
                              O‘zbekcha ({scene.speakerUzId || scene.characterId})
                            </div>
                            <p className="mt-1 text-sm leading-relaxed text-[#29231E]">
                              {scene.uzNarration}
                            </p>
                          </div>
                        </div>
                        <p className="text-xs text-[#655240]">
                          Действие: {scene.action || scene.visualDirection}
                          {scene.soundEvent ? ` · Звук: ${scene.soundEvent}` : ""}
                        </p>

                        {(scene.shotPlan || scene.visualAssets) && (
                          <div className="space-y-3 rounded-lg border border-[#E6DDD0] bg-[#FAF7F0] p-3">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#655240]">
                              <span>
                                План: {scene.shotPlan?.shotSize ?? "medium"} ·{" "}
                                {scene.shotPlan?.locationId ?? scene.settingSheet} ·{" "}
                                {scene.visualMode === "wan_first_last"
                                  ? "Wan First/Last"
                                  : scene.visualMode === "animatic"
                                    ? "Аниматик"
                                    : "Wan Fast"}
                              </span>
                              {scene.visualAssets?.clip && (
                                <span className="font-mono text-[10px]">
                                  {scene.visualAssets.clip.originalWidth ?? scene.visualAssets.clip.width}×
                                  {scene.visualAssets.clip.originalHeight ?? scene.visualAssets.clip.height} → 1080×1920
                                </span>
                              )}
                            </div>

                            {scene.shotPlan && (
                              <div className="text-[11px] text-[#4A3E35]">
                                <span className="font-medium">Предмет:</span>{" "}
                                {scene.shotPlan.propStartState} → {scene.shotPlan.propEndState}
                                {scene.shotPlan.envMotion ? ` · Среда: ${scene.shotPlan.envMotion}` : ""}
                              </div>
                            )}

                            {(scene.visualAssets?.startFrame?.previewUrl ||
                              scene.visualAssets?.endFrame?.previewUrl ||
                              scene.visualAssets?.clip?.previewUrl ||
                              scene.visualAssets?.comparedFastClip?.previewUrl ||
                              scene.visualAssets?.comparedFirstLastClip?.previewUrl) && (
                              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                                {scene.visualAssets?.startFrame?.previewUrl && (
                                  <div className="space-y-1">
                                    <div className="text-[10px] font-medium text-[#655240]">
                                      Начальный кадр
                                    </div>
                                    <img
                                      src={withAuthToken(scene.visualAssets.startFrame.previewUrl)}
                                      alt={`Сцена ${scene.index + 1} старт`}
                                      className="aspect-[9/16] w-full rounded border border-[#D8CCBA] object-cover"
                                    />
                                  </div>
                                )}
                                {scene.visualAssets?.endFrame?.previewUrl && (
                                  <div className="space-y-1">
                                    <div className="text-[10px] font-medium text-[#655240]">
                                      Конечный кадр
                                    </div>
                                    <img
                                      src={withAuthToken(scene.visualAssets.endFrame.previewUrl)}
                                      alt={`Сцена ${scene.index + 1} финал`}
                                      className="aspect-[9/16] w-full rounded border border-[#D8CCBA] object-cover"
                                    />
                                  </div>
                                )}
                                {scene.visualAssets?.clip?.previewUrl && (
                                  <div className="space-y-1">
                                    <div className="text-[10px] font-medium text-[#655240]">
                                      Итоговый клип сцены
                                    </div>
                                    <video
                                      controls
                                      playsInline
                                      preload="metadata"
                                      src={withAuthToken(scene.visualAssets.clip.previewUrl)}
                                      className="aspect-[9/16] w-full rounded border border-[#D8CCBA] bg-black object-contain"
                                    />
                                  </div>
                                )}
                                {scene.visualAssets?.comparedFastClip?.previewUrl && (
                                  <div className="space-y-1">
                                    <div className="text-[10px] font-medium text-[#655240]">
                                      Клип Wan Fast
                                    </div>
                                    <video
                                      controls
                                      playsInline
                                      preload="metadata"
                                      src={withAuthToken(scene.visualAssets.comparedFastClip.previewUrl)}
                                      className="aspect-[9/16] w-full rounded border border-[#D8CCBA] bg-black object-contain"
                                    />
                                  </div>
                                )}
                                {scene.visualAssets?.comparedFirstLastClip?.previewUrl && (
                                  <div className="space-y-1">
                                    <div className="text-[10px] font-medium text-[#655240]">
                                      Клип Wan First/Last
                                    </div>
                                    <video
                                      controls
                                      playsInline
                                      preload="metadata"
                                      src={withAuthToken(scene.visualAssets.comparedFirstLastClip.previewUrl)}
                                      className="aspect-[9/16] w-full rounded border border-[#D8CCBA] bg-black object-contain"
                                    />
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {detailTab === "cost" && (
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
              <div className="space-y-4">
                <h3 className="font-display text-base font-semibold text-[#29231E]">
                  Себестоимость выпуска
                </h3>
                <dl className="divide-y divide-[#E6DDD0] border-y border-[#E6DDD0] text-sm">
                  <div className="flex items-center justify-between py-2.5">
                    <dt className="text-[#655240]">Итоговая стоимость</dt>
                    <dd className="font-mono font-semibold tabular-nums text-[#0D7377]">
                      ${order.cost.totalUsd.toFixed(2)} ({order.cost.tierLabel})
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2.5">
                    <dt className="text-[#655240]">Claude: фактчек, сценарий, проверки, аудит</dt>
                    <dd className="text-right font-mono tabular-nums text-[#29231E]">
                      ${(order.cost.thinkingUsd ?? 0).toFixed(2)} ·{" "}
                      {order.cost.inputTokens.toLocaleString("ru-RU")} вх /{" "}
                      {order.cost.outputTokens.toLocaleString("ru-RU")} вых
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2.5">
                    <dt className="text-[#655240]">Синтез речи RU / UZ</dt>
                    <dd className="font-mono tabular-nums text-[#29231E]">
                      {order.cost.ttsCharactersRu} / {order.cost.ttsCharactersUz} симв.
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2.5">
                    <dt className="text-[#655240]">Время серверной сборки</dt>
                    <dd className="font-mono tabular-nums text-[#29231E]">
                      {order.cost.renderSeconds} с
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2.5">
                    <dt className="text-[#655240]">Модели и сборщик</dt>
                    <dd className="font-mono text-xs text-[#655240]">
                      {order.cost.modelsUsed.join(" · ") || "—"} + ffmpeg
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2.5">
                    <dt className="text-[#655240]">
                      {order.visualProvider === "wavespeed"
                        ? "WaveSpeed · выделено на визуал"
                        : "Расход GPU-квоты HF"}
                    </dt>
                    <dd className="font-mono text-xs text-[#655240]">
                      {order.cost.gpuCostNote || "Квота ZeroGPU ($0.00, доп. кредиты выкл.)"}
                    </dd>
                  </div>
                  {order.cost.visualGenerationUsd !== undefined && (
                    <div className="flex items-center justify-between py-2.5">
                      <dt className="text-[#655240]">WaveSpeed · резерв/расход</dt>
                      <dd className="font-mono tabular-nums text-[#29231E]">
                        ${order.cost.visualGenerationUsd.toFixed(6)}
                      </dd>
                    </div>
                  )}
                  {order.visualTrackHash && (
                    <div className="flex items-center justify-between py-2.5">
                      <dt className="text-[#655240]">Хеш общего видеоряда</dt>
                      <dd className="font-mono text-xs text-[#655240]">
                        {order.visualTrackHash.slice(0, 16)}…
                      </dd>
                    </div>
                  )}
                </dl>
                {order.visualLogs && order.visualLogs.length > 0 && (
                  <div className="space-y-2 pt-2">
                    <div className="text-xs font-semibold text-[#29231E]">
                      Журнал генерации кадров и клипов
                    </div>
                    <ul className="max-h-48 space-y-1.5 overflow-y-auto rounded-lg border border-[#E6DDD0] bg-[#FAF7F0] p-3 text-[11px] text-[#4A3E35]">
                      {order.visualLogs.map((log, idx) => (
                        <li key={idx} className="leading-snug">
                          <span className="font-mono text-[10px] text-[#985E36]">
                            [{log.source}/{log.category}]
                          </span>{" "}
                          {log.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              <div className="space-y-4">
                <h3 className="font-display text-base font-semibold text-[#29231E]">
                  Отчёт проверки ОТК
                </h3>
                {!order.audit ? (
                  <p className="text-xs text-[#655240]">
                    Аудит выполнится после сборки обоих MP4.
                  </p>
                ) : (
                  <div className="space-y-3 text-sm">
                    <div className="flex items-center gap-2 font-medium text-[#29231E]">
                      {order.audit.passed ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-amber-600" />
                      )}
                      <span>
                        {order.audit.passed
                          ? "Выпуск прошёл проверку: действие видно, мысль считывается, факты сверены"
                          : "Есть замечания к выпуску"}
                      </span>
                    </div>
                    {order.audit.retelling && (
                      <p className="text-xs leading-relaxed text-[#4A3E35]">
                        <strong className="text-[#29231E]">
                          Что увидел аудитор ({order.audit.framesChecked ?? 0} кадров экспорта):
                        </strong>{" "}
                        {order.audit.retelling}
                        {order.audit.messageLanded === false ? " · мысль выпуска не считывается" : ""}
                      </p>
                    )}
                    {order.audit.shotNotes && order.audit.shotNotes.length > 0 && (
                      <ul className="space-y-0.5 text-[11px] text-[#655240]">
                        {order.audit.shotNotes.map((n, i) => (
                          <li key={i}>{n}</li>
                        ))}
                      </ul>
                    )}
                    <p className="text-xs leading-relaxed text-[#4A3E35]">
                      <strong className="text-[#29231E]">Факты:</strong>{" "}
                      {order.audit.factAlignmentNote}
                    </p>
                    <p className="text-xs leading-relaxed text-[#4A3E35]">
                      <strong className="text-[#29231E]">Узбекская речь:</strong>{" "}
                      {order.audit.uzbekNaturalnessNote}
                    </p>
                    <div className="font-mono text-xs text-[#655240]">
                      <div>RU: {order.audit.technicalCheckRu}</div>
                      <div>UZ: {order.audit.technicalCheckUz}</div>
                    </div>
                    {order.audit.warnings.length > 0 && (
                      <ul className="space-y-1 text-xs text-amber-800">
                        {order.audit.warnings.map((w, i) => (
                          <li key={i}>• {w}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
