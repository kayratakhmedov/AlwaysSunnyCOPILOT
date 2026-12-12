import React, { useEffect, useState } from "react";
import { Clapperboard, PencilLine, Wand2 } from "lucide-react";
import type { CharacterCard, VideoOrder } from "../types";

interface ScriptReviewProps {
  order: VideoOrder;
  cast: CharacterCard[];
  onApprove: (orderId: string) => Promise<void>;
  onRevise: (orderId: string, instruction: string) => Promise<void>;
  onEditLine: (
    orderId: string,
    index: number,
    patch: { ruNarration?: string; uzNarration?: string }
  ) => Promise<void>;
}

const CUT_RU = { hold: "один ракурс", wide_detail: "общий → деталь", detail_wide: "деталь → общий",
  reaction: "иллюстрация → реакция ведущей", motion: "анимированная вставка" };

const SHOT_SIZE_RU: Record<string, string> = {
  wide: "общий план",
  medium: "средний план",
  medium_closeup: "средний крупный",
  closeup: "крупный план",
};

const SPEECH_RU: Record<string, string> = {
  on_screen: "в кадре",
  off_screen: "за кадром",
  narration: "голос ведущей",
};

const SCORE_RU: Record<string, string> = {
  story: "история",
  messageWithoutMoral: "мысль без морали",
  characterTruth: "верность героям",
  dialogue: "реплики",
  filmability: "можно снять",
  facts: "факты",
  tone: "тон",
  continuity: "стыки",
  readability: "понятность",
  feasibility: "исполнимость",
};

/**
 * Script-first screen: the owner reads a detailed shot-by-shot script,
 * corrects it in plain words or edits lines directly, and only then starts
 * the paid production with "Создать видео".
 */
export const ScriptReview: React.FC<ScriptReviewProps> = ({
  order,
  cast,
  onApprove,
  onRevise,
  onEditLine,
}) => {
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState<"approve" | "revise" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [draftRu, setDraftRu] = useState("");
  const [draftUz, setDraftUz] = useState("");

  const revising = order.status === "scripting";
  const concept = order.storyConcepts?.[order.chosenConceptIndex ?? 0];
  const estimate = order.costEstimate;
  const totalSeconds = order.scenes.reduce((acc, s) => acc + (s.targetSeconds || 0), 0);
  // Long-shot models make a pilot of 2–3 shots of up to ~8 s each.
  const [minSec, maxSec] = order.durationMode === "pilot" ? [10, 22] : [36, 62];
  const lengthWarning =
    totalSeconds < minSec || totalSeconds > maxSec
      ? `Длительность ≈ ${totalSeconds} с не попадает в формат ${order.durationMode === "pilot" ? "15–20" : "40–60"} с. Попросите сценаристов дописать или сократить историю.`
      : null;

  useEffect(() => {
    setEditing(null);
  }, [order.id]);

  const run = async (kind: "approve" | "revise", fn: () => Promise<void>) => {
    setBusy(kind);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось выполнить действие");
    } finally {
      setBusy(null);
    }
  };

  const nameOf = (id: string) => cast.find((c) => c.id === id)?.nameRu ?? id;

  return (
    <div className="space-y-5 rounded-xl border border-[#0D7377]/40 bg-white p-5">
      <div className="space-y-1">
        <h3 className="font-display text-lg font-semibold text-[#29231E]">
          Сценарий на утверждении
        </h3>
        <p className="text-xs leading-relaxed text-[#655240]">
          {revising
            ? order.stageMessage
            : "Прочитайте сценарий. Поправьте его словами или отредактируйте реплики (ручная правка реплик бесплатна). Кадры, анимация и звук создаются и оплачиваются только после кнопки «Создать видео»."}
        </p>
        {order.errorMessage && !revising && (
          <p className="text-xs text-red-700">{order.errorMessage}</p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 rounded-lg bg-[#FAF5EB] p-4 text-sm text-[#29231E] sm:grid-cols-2">
        <div className="space-y-1">
          <div className="text-xs font-semibold text-[#655240]">Мысль выпуска</div>
          <div>{order.coreMessage || "не задана — сценаристы вывели её из темы"}</div>
        </div>
        <div className="space-y-1">
          <div className="text-xs font-semibold text-[#655240]">История в одной фразе</div>
          <div>{concept?.logline ?? order.hookRu}</div>
        </div>
        {concept?.howViewerGetsMessage && (
          <div className="space-y-1 sm:col-span-2">
            <div className="text-xs font-semibold text-[#655240]">Как зритель поймёт мысль без морали</div>
            <div>{concept.howViewerGetsMessage}</div>
          </div>
        )}
        {order.logline?.conflictRu && (
          <div className="space-y-1 sm:col-span-2">
            <div className="text-xs font-semibold text-[#655240]">История одной фразой</div>
            <div>Конфликт: {order.logline.conflictRu}</div>
            <div>Развязка: {order.logline.payoffRu}</div>
          </div>
        )}
        <div className="text-xs text-[#655240] sm:col-span-2">
          «{order.titleRu}» · {order.scenes.length} план(ов) · ≈ {totalSeconds} с
          {order.scriptModel ? ` · писала модель ${order.scriptModel}` : ""}
        </div>
      </div>

      {lengthWarning && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {lengthWarning}
        </p>
      )}

      {order.extras && order.extras.length > 0 && (
        <p className="text-xs text-[#4A3E35]">
          <strong>Эпизодические персонажи:</strong>{" "}
          {order.extras.map((e) => `${e.nameRu} (${e.roleRu})`).join(", ")} — для каждого будет нарисован портрет, чтобы он выглядел одинаково во всех кадрах.
        </p>
      )}

      {order.scriptCritique && (
        <div className="space-y-1 text-xs text-[#4A3E35]">
          <div>
            <strong>Критик:</strong>{" "}
            {Object.entries(order.scriptCritique.scores)
              .map(([k, v]) => `${SCORE_RU[k] ?? k} ${v}/5`)
              .join(" · ")}
            {order.scriptCritique.revised
              ? ` · сценарий уже переписан по его замечаниям${order.scriptCritique.rounds && order.scriptCritique.rounds > 1 ? ` (${order.scriptCritique.rounds} круга проверки)` : ""}`
              : ""}
          </div>
          {order.scriptCritique.mustFix.length > 0 &&
            (!order.scriptCritique.revised || order.scriptCritique.verdict === "revise") && (
            <ul className="space-y-0.5 text-amber-800">
              {order.scriptCritique.mustFix.map((m, i) => (
                <li key={i}>• {m}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <ol className="space-y-4">
        {order.scenes.map((scene) => {
          const plan = scene.shotPlan;
          const isEditing = editing === scene.index;
          return (
            <li key={scene.index} className="space-y-2 border-l-4 border-[#0D7377] pl-4">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="font-display text-base font-semibold text-[#29231E]">
                  План {scene.index + 1}
                </span>
                <span className="text-xs text-[#655240]">
                  {scene.targetSeconds} с · {scene.editorialPanel ? CUT_RU[scene.editorialPanel.cut] : SHOT_SIZE_RU[plan?.shotSize ?? ""] ?? "план"} · в кадре:{" "}
                  {(scene.visibleIds ?? [scene.characterId]).map(nameOf).join(", ")}
                </span>
              </div>
              <p className="text-sm leading-relaxed text-[#29231E]">
                {scene.stagingRu || scene.action}
              </p>
              {scene.editorialPanel?.figure && <p className="text-xs">На экране: <strong>{scene.editorialPanel.figure}</strong></p>}
              {scene.editorialPanel && scene.editorialPanel.fact > 0 && (
                <p className="text-xs text-[#655240]">{order.verifiedFacts[scene.editorialPanel.fact - 1]}</p>
              )}
              {scene.emotionBefore && scene.emotionAfter && (
                <p className="text-xs text-[#655240]">
                  Состояние героя: {scene.emotionBefore} → {scene.emotionAfter}
                </p>
              )}
              {isEditing ? (
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-[#29231E]" htmlFor={`ru-${scene.index}`}>
                    Реплика RU (пусто — план без слов)
                  </label>
                  <input
                    id={`ru-${scene.index}`}
                    value={draftRu}
                    onChange={(e) => setDraftRu(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-[#D8CCBA] px-3 text-sm"
                  />
                  <label className="block text-xs font-semibold text-[#29231E]" htmlFor={`uz-${scene.index}`}>
                    Реплика UZ
                  </label>
                  <input
                    id={`uz-${scene.index}`}
                    value={draftUz}
                    onChange={(e) => setDraftUz(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-[#D8CCBA] px-3 text-sm"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void run("revise", async () => {
                          await onEditLine(order.id, scene.index, { ruNarration: draftRu, uzNarration: draftUz });
                          setEditing(null);
                        })
                      }
                      className="min-h-[36px] rounded-lg bg-[#0D7377] px-3 text-xs font-semibold text-white"
                    >
                      Сохранить реплики
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditing(null)}
                      className="min-h-[36px] rounded-lg border border-[#D8CCBA] px-3 text-xs"
                    >
                      Отмена
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-1 text-sm">
                  <div>
                    <span className="text-xs text-[#985E36]">
                      RU · {nameOf(scene.speakerRuId ?? scene.characterId)} ({SPEECH_RU[scene.speechType ?? "on_screen"]}):
                    </span>{" "}
                    {scene.ruNarration || <span className="text-[#9A8B7A]">без слов</span>}
                  </div>
                  {scene.replyRu && scene.replyCharacterId && (
                    <div>
                      <span className="text-xs text-[#985E36]">↳ отвечает {nameOf(scene.replyCharacterId)}:</span> {scene.replyRu}
                    </div>
                  )}
                  <div>
                    <span className="text-xs text-[#985E36]">UZ:</span>{" "}
                    {scene.uzNarration || <span className="text-[#9A8B7A]">so‘zsiz</span>}
                    {scene.replyUz ? <span className="text-[#655240]"> — {scene.replyUz}</span> : null}
                  </div>
                  {!revising && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditing(scene.index);
                        setDraftRu(scene.ruNarration ?? "");
                        setDraftUz(scene.uzNarration ?? "");
                      }}
                      className="inline-flex items-center gap-1 text-xs text-[#0D7377] hover:underline"
                    >
                      <PencilLine className="h-3 w-3" /> изменить реплики
                    </button>
                  )}
                </div>
              )}
              <p className="text-xs text-[#655240]">Звук: {scene.soundEvent || "тишина"}</p>
            </li>
          );
        })}
      </ol>

      <div className="space-y-2 border-t border-[#F0E8DC] pt-4">
        <label htmlFor="script-revision" className="block text-sm font-semibold text-[#29231E]">
          Что изменить в сценарии?
        </label>
        <textarea
          id="script-revision"
          rows={3}
          value={instruction}
          disabled={revising}
          onChange={(e) => setInstruction(e.target.value)}
          placeholder="Например: пусть во втором плане она сначала хочет выбросить пиалу, а реплику сделать смешнее"
          className="w-full rounded-lg border border-[#D8CCBA] px-3 py-2 text-sm placeholder:text-[#9A8B7A] disabled:opacity-60"
        />
        <button
          type="button"
          disabled={revising || busy !== null || instruction.trim().length < 3}
          onClick={() =>
            void run("revise", async () => {
              await onRevise(order.id, instruction.trim());
              setInstruction("");
            })
          }
          className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#0D7377] px-4 text-sm font-medium text-[#0D7377] disabled:opacity-50"
        >
          <Wand2 className="h-4 w-4" />
          {revising ? "Переписываем…" : "Переписать сценарий (Claude)"}
        </button>
      </div>

      <div className="flex flex-col gap-3 rounded-lg bg-[#F3ECE0] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="text-xs leading-relaxed text-[#4A3E35]">
          {estimate ? (
            <>
              <div className="text-sm font-semibold text-[#29231E]">
                {`Видео: ≈ $${estimate.baseUsd.toFixed(2)}, с запасом до $${estimate.withReserveUsd.toFixed(2)}`}
              </div>
              <div>{estimate.note}</div>
              {(order.cost.thinkingUsd ?? 0) > 0 && (
                <div className="mt-1">
                  Уже потрачено на фактчек и сценарий (Claude): ${(order.cost.thinkingUsd ?? 0).toFixed(2)}
                </div>
              )}
            </>
          ) : (
            "Оценка стоимости появится после сценария."
          )}
        </div>
        <button
          type="button"
          disabled={revising || busy !== null}
          onClick={() => void run("approve", () => onApprove(order.id))}
          className="inline-flex min-h-[48px] shrink-0 items-center justify-center gap-2 rounded-lg bg-[#0D7377] px-5 text-sm font-semibold text-white hover:bg-[#0A5C5F] disabled:opacity-50"
        >
          <Clapperboard className="h-4 w-4" />
          {busy === "approve" ? "Запуск…" : "Создать видео"}
        </button>
      </div>
      {error && <p className="text-xs text-red-700">{error}</p>}
    </div>
  );
};
