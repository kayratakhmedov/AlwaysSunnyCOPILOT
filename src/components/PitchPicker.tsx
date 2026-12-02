import React, { useState } from "react";
import { CheckCircle2, Loader2, RefreshCw, Sparkles } from "lucide-react";
import type { VideoOrder } from "../types";

interface PitchPickerProps {
  order: VideoOrder;
  onChoose: (orderId: string, index: number, note?: string) => Promise<void>;
  onRegenerate: (orderId: string, note?: string) => Promise<void>;
}

const SCORE_RU: Record<string, string> = {
  story: "история",
  emotion: "эмоция",
  freshness: "свежесть",
  message: "мысль без морали",
  feasibility: "можно снять",
  format: "полный выпуск",
  culture: "правда жизни",
};

/**
 * The owner's only creative decision before the storyboard: which story to
 * make. Each card tells the story in plain words with the critic's verdict;
 * after the choice the script is written and checked without the owner.
 */
export const PitchPicker: React.FC<PitchPickerProps> = ({ order, onChoose, onRegenerate }) => {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [wish, setWish] = useState("");
  const pitches = order.storyPitches ?? [];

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

  return (
    <section className="space-y-5 rounded-xl border border-[#C9DCD8] bg-[#F4FAF9] p-4 sm:p-5">
      <div className="space-y-1.5">
        <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-[#29231E]">
          <Sparkles className="h-4 w-4 text-[#0D7377]" />
          Выберите сюжет
        </h2>
        <p className="text-xs leading-relaxed text-[#4E4033]">
          Сценаристы предложили сюжеты, критик оценил каждый, слабые уже переписаны. После выбора сценарий напишется и
          проверится сам; вы увидите его, только если остались спорные места. Деньги на видео тратятся после утверждения
          раскадровки.
        </p>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          {error}
        </p>
      )}

      <ol className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {pitches.map((p, i) => (
          <li key={`${p.titleRu}-${i}`} className="flex flex-col gap-3 rounded-lg border border-[#E6DDD0] bg-white p-4">
            <div className="space-y-1">
              <h3 className="font-display text-base font-semibold leading-snug text-[#29231E]">{p.titleRu}</h3>
              <p className="text-xs italic leading-snug text-[#655240]">{p.logline}</p>
            </div>
            <p className="text-sm leading-relaxed text-[#29231E]">{p.synopsisRu}</p>
            {p.beatsRu.length > 0 && (
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[#8A7660]">Ключевые моменты</p>
                <ol className="list-decimal space-y-1 pl-4 text-xs leading-snug text-[#4E4033]">
                  {p.beatsRu.map((b, k) => (
                    <li key={k}>{b}</li>
                  ))}
                </ol>
              </div>
            )}
            <dl className="space-y-1.5 text-xs leading-snug text-[#4E4033]">
              {p.heroesRu && (
                <div>
                  <dt className="inline font-semibold text-[#29231E]">Герои: </dt>
                  <dd className="inline">{p.heroesRu}</dd>
                </div>
              )}
              {p.placesRu && (
                <div>
                  <dt className="inline font-semibold text-[#29231E]">Где: </dt>
                  <dd className="inline">{p.placesRu}</dd>
                </div>
              )}
              {p.feelingRu && (
                <div>
                  <dt className="inline font-semibold text-[#29231E]">Что почувствует зритель: </dt>
                  <dd className="inline">{p.feelingRu}</dd>
                </div>
              )}
              {p.whyFreshRu && (
                <div>
                  <dt className="inline font-semibold text-[#29231E]">Почему не банально: </dt>
                  <dd className="inline">{p.whyFreshRu}</dd>
                </div>
              )}
            </dl>
            {p.review && (
              <div
                className={`space-y-1 rounded-md border px-2.5 py-2 text-[11px] leading-snug ${
                  p.review.passed ? "border-emerald-200 bg-emerald-50 text-emerald-950" : "border-amber-300 bg-amber-50 text-amber-950"
                }`}
              >
                <p className="flex items-center gap-1 font-semibold">
                  {p.review.passed && <CheckCircle2 className="h-3.5 w-3.5" />}
                  Критик: {p.review.passed ? "сильный сюжет" : "есть риски"}
                  {p.review.revised ? " · уже переписан по замечаниям" : ""}
                </p>
                <p>
                  {Object.entries(p.review.scores)
                    .map(([k, v]) => `${SCORE_RU[k] ?? k} ${v}/5`)
                    .join(" · ")}
                </p>
                {p.review.strengthsRu && <p>+ {p.review.strengthsRu}</p>}
                {p.review.risksRu && <p>− {p.review.risksRu}</p>}
              </div>
            )}
            <div className="mt-auto space-y-2">
              <label className="block">
                <span className="sr-only">Пожелание к сюжету «{p.titleRu}»</span>
                <textarea
                  rows={2}
                  value={notes[i] ?? ""}
                  onChange={(e) => setNotes((prev) => ({ ...prev, [i]: e.target.value }))}
                  placeholder="Пожелание к этому сюжету (необязательно)"
                  className="w-full resize-y rounded-md border border-[#E6DDD0] px-2 py-1.5 text-xs text-[#29231E] placeholder:text-[#A8977F] focus:border-[#0D7377] focus:outline-none"
                />
              </label>
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => run(`pick-${i}`, () => onChoose(order.id, i, (notes[i] ?? "").trim() || undefined))}
                className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg bg-[#0D7377] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0A5C5F] disabled:opacity-50"
              >
                {busy === `pick-${i}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                Выбрать этот сюжет
              </button>
            </div>
          </li>
        ))}
      </ol>

      <div className="space-y-2 rounded-lg border border-[#E6DDD0] bg-white p-3">
        <label htmlFor={`wish-${order.id}`} className="block text-xs font-semibold text-[#29231E]">
          Ни один не подходит? Скажите, что изменить, — сценаристы предложат новые
        </label>
        <textarea
          id={`wish-${order.id}`}
          rows={2}
          value={wish}
          onChange={(e) => setWish(e.target.value)}
          placeholder="Например: больше юмора, герой — отец, действие во дворе"
          className="w-full resize-y rounded-md border border-[#E6DDD0] px-2.5 py-2 text-xs text-[#29231E] placeholder:text-[#A8977F] focus:border-[#0D7377] focus:outline-none"
        />
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() => run("again", () => onRegenerate(order.id, wish.trim() || undefined))}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-[#0D7377] px-3 py-1.5 text-xs font-semibold text-[#0D7377] hover:bg-[#E5F2F1] disabled:opacity-50"
        >
          {busy === "again" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          Предложить другие сюжеты
        </button>
      </div>
    </section>
  );
};
