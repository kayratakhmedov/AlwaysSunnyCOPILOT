import React, { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, PauseCircle, PlayCircle } from "lucide-react";
import type { HealthStatus } from "../types";

interface StudioStatusViewProps {
  health: HealthStatus | null;
  onTogglePause: (paused: boolean) => Promise<void>;
  onLoadTone?: () => Promise<{ text: string; isDefault: boolean }>;
  onSaveTone?: (text: string) => Promise<{ text: string; isDefault: boolean }>;
}

export const StudioStatusView: React.FC<StudioStatusViewProps> = ({
  health,
  onTogglePause,
  onLoadTone,
  onSaveTone,
}) => {
  const [toggling, setToggling] = useState(false);
  const [tone, setTone] = useState("");
  const [toneIsDefault, setToneIsDefault] = useState(true);
  const [toneState, setToneState] = useState<"idle" | "saving" | "saved" | "error">("idle");

  useEffect(() => {
    if (!onLoadTone) return;
    onLoadTone()
      .then((t) => {
        setTone(t.text);
        setToneIsDefault(t.isDefault);
      })
      .catch(() => setToneState("error"));
  }, [onLoadTone]);

  const saveTone = async (text: string) => {
    if (!onSaveTone) return;
    setToneState("saving");
    try {
      const t = await onSaveTone(text);
      setTone(t.text);
      setToneIsDefault(t.isDefault);
      setToneState("saved");
    } catch {
      setToneState("error");
    }
  };

  const handleToggle = async () => {
    if (!health || toggling) return;
    setToggling(true);
    try {
      await onTogglePause(!health.studioPaused);
    } finally {
      setToggling(false);
    }
  };

  return (
    <section className="space-y-8">
      <div className="flex flex-col gap-4 border-b border-[#E6DDD0] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1
            className="font-display text-2xl font-bold tracking-tight text-[#29231E] sm:text-3xl"
            style={{ textWrap: "balance" }}
          >
            Регламент студии
          </h1>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-[#655240]">
            Все «думающие» роли (фактчек с поиском в интернете, сценаристы, критик, редактор
            правок, музыкант, проверка кадров, клипов и раскадровки, аудитор) работают на Claude
            Haiku 5.5 с высоким уровнем рассуждения (effort high) и при перегрузке не подменяются
            другой моделью. Фактчек сначала ищет в Google (бесплатно), поиск Claude — запасной. Голоса — Gemini TTS. Кадры, анимация и шумы — WaveSpeed;
            монтаж — FFmpeg на сервере.
          </p>
        </div>

        {health && (
          <button
            type="button"
            onClick={() => void handleToggle()}
            disabled={toggling}
            className={`inline-flex min-h-[42px] shrink-0 items-center gap-2 rounded-lg border px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              health.studioPaused
                ? "border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800"
                : "border-[#985E36] bg-white text-[#985E36] hover:bg-[#FAF5EB]"
            }`}
          >
            {health.studioPaused ? (
              <>
                <PlayCircle className="h-4 w-4" />
                <span>Возобновить приём заказов</span>
              </>
            ) : (
              <>
                <PauseCircle className="h-4 w-4" />
                <span>Остановить новые заказы</span>
              </>
            )}
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        <div className="space-y-4">
          <h2 className="font-display text-lg font-semibold text-[#29231E]">
            Проверка серверных интеграций и комплекта
          </h2>
          <dl className="divide-y divide-[#E6DDD0] border-y border-[#E6DDD0] text-sm">
            <div className="flex items-center justify-between py-3">
              <dt className="text-[#4A3E35]">Пакет Sunny_Studio_Start</dt>
              <dd className="flex items-center gap-1.5 font-medium">
                {health?.assetsVerified ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                    <span className="font-mono text-xs text-emerald-800">
                      {health.assetsSummary?.characters ?? 14} героев ·{" "}
                      {health.assetsSummary?.portraits ?? 14} PNG ·{" "}
                      {health.assetsSummary?.styleSheets ?? 6} листов
                    </span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="h-4 w-4 text-amber-600" />
                    <span className="text-amber-800">Проверка SHA-256 не пройдена</span>
                  </>
                )}
              </dd>
            </div>
            <div className="flex items-center justify-between py-3">
              <dt className="text-[#4A3E35]">Ключ Claude (ANTHROPIC_API_KEY)</dt>
              <dd className="flex items-center gap-1.5 font-medium">
                {health?.claudeConfigured ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                    <span className="text-emerald-800">Подключён</span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="h-4 w-4 text-amber-600" />
                    <span className="text-amber-800">
                      Не задан в Settings &gt; Secrets
                    </span>
                  </>
                )}
              </dd>
            </div>
            <div className="flex items-center justify-between py-3">
              <dt className="text-[#4A3E35]">Ключ GEMINI_API_KEY (голоса)</dt>
              <dd className="flex items-center gap-1.5 font-medium">
                {health?.geminiConfigured ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                    <span className="text-emerald-800">Подключён</span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="h-4 w-4 text-amber-600" />
                    <span className="text-amber-800">
                      Не задан в Settings &gt; Secrets
                    </span>
                  </>
                )}
              </dd>
            </div>
            <div className="flex items-center justify-between py-3">
              <dt className="text-[#4A3E35]">Видеомонтаж FFmpeg + FFprobe</dt>
              <dd className="flex items-center gap-1.5 font-medium">
                {health?.ffmpegAvailable ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                    <span className="text-emerald-800">1080×1920 H.264 + AAC</span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="h-4 w-4 text-red-600" />
                    <span className="text-red-700">Не найден</span>
                  </>
                )}
              </dd>
            </div>
            <div className="flex items-center justify-between py-3">
              <dt className="text-[#4A3E35]">Приём новых заказов</dt>
              <dd className="font-medium text-[#29231E]">
                {health?.studioPaused ? "Приостановлен владельцем" : "Открыт"}
              </dd>
            </div>
            <div className="flex items-center justify-between py-3">
              <dt className="text-[#4A3E35]">Фактчек, сценарий, критик, проверки, аудит</dt>
              <dd className="font-mono text-xs text-[#655240]">
                claude-sonnet-5-5 (без подмены)
              </dd>
            </div>
            <div className="flex items-center justify-between py-3">
              <dt className="text-[#4A3E35]">Кадры · анимация · шумы</dt>
              <dd className="text-right font-mono text-xs text-[#655240]">
                Nano Banana 2.1 · Seedance 1.5 Pro · MMAudio
              </dd>
            </div>
            <div className="flex items-center justify-between py-3">
              <dt className="text-[#4A3E35]">Модель озвучки RU / UZ</dt>
              <dd className="font-mono text-xs text-[#655240]">
                gemini-3.8-flash-lite-tts (v1beta)
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 py-3">
              <dt className="text-[#4A3E35]">Серверный HF_TOKEN (ZeroGPU)</dt>
              <dd className="flex items-center gap-1.5 text-right font-medium">
                {health?.hfTokenConfigured ? (
                  health.hfAccount?.valid === false ? (
                    <>
                      <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
                      <span className="text-red-700">
                        {health.hfAccount.tierLabel}
                      </span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
                      <span className="text-emerald-800">
                        {health.hfAccount?.username
                          ? `@${health.hfAccount.username} · `
                          : ""}
                        {health.hfAccount?.tierLabel || "Подключён (доп. кредиты выкл.)"}
                      </span>
                    </>
                  )
                ) : (
                  <>
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                    <span className="text-amber-800">
                      Не задан в Settings &gt; Secrets (анонимная квота)
                    </span>
                  </>
                )}
              </dd>
            </div>
            <div className="flex items-start justify-between gap-4 py-3">
              <dt className="text-[#4A3E35]">Публичные Gradio Space</dt>
              <dd className="text-right font-mono text-[11px] text-[#655240]">
                {health?.gradioSpaces && health.gradioSpaces.length > 0 ? (
                  <ul className="space-y-0.5">
                    {health.gradioSpaces.map((sp) => (
                      <li key={sp.id}>
                        {sp.id} {sp.reachable ? `(${sp.sha?.slice(0, 7) || "ok"})` : "(недоступен)"}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <span>Qwen-Image-2.1 · Wan Fast · Wan First/Last</span>
                )}
              </dd>
            </div>
          </dl>
        </div>

        <div className="space-y-4">
          <h2 className="font-display text-lg font-semibold text-[#29231E]">
            Редакционный стандарт и конвейер
          </h2>
          <p className="text-sm leading-relaxed text-[#655240]">
            Каждый ролик строится по правилам <code>editorial/standard.txt</code>:
            живая ситуация из Узбекистана, 3 варианта первого кадра, проверенные факты с
            датой сверки, 14 официальных персонажей и два самостоятельных MP4.
          </p>
          <div className="border-t border-[#E6DDD0] pt-4">
            <h3 className="text-sm font-semibold text-[#29231E]">
              Этапы автоматического конвейера
            </h3>
            <ol className="mt-2.5 space-y-2 text-xs leading-relaxed text-[#655240]">
              <li>1. Фактчекинг темы поиском Claude в интернете с сохранением URL и даты.</li>
              <li>2. Подбор из 14 героев (Маша — RU, Мадина — UZ, P01–P12 в сценах).</li>
              <li>3. Генерация раздельных голосовых дорожек RU и UZ по каждой сцене.</li>
              <li>4. Общий видеоряд 1080×1920 на листах стиля + вшитые ASS/SRT субтитры.</li>
              <li>5. Проверка ОТК и точечная пересборка без лишних вызовов моделей.</li>
            </ol>
          </div>
        </div>
      </div>

      {onLoadTone && onSaveTone && (
        <div className="space-y-3 border-t border-[#E6DDD0] pt-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-display text-lg font-semibold text-[#29231E]">
              Тон и аудитория студии
            </h2>
            <span className="text-xs text-[#655240]">
              {toneIsDefault ? "стандартный текст студии" : "ваша редакция"}
            </span>
          </div>
          <p className="max-w-3xl text-sm leading-relaxed text-[#655240]">
            Этот текст входит в «студийную библию», которую получают сценаристы, критик и редактор правок в каждом выпуске.
            Критик ставит отдельную оценку «тон», а реплики-нотации («вот видишь», «запомни»,
            «важно помнить»…) автоматически возвращаются на доработку.
          </p>
          <textarea
            id="tone-guide"
            rows={16}
            value={tone}
            onChange={(e) => {
              setTone(e.target.value);
              setToneState("idle");
            }}
            className="w-full rounded-lg border border-[#D8CCBA] bg-white px-3 py-2 text-sm leading-relaxed text-[#29231E] focus:border-[#0D7377] focus:outline-none"
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={toneState === "saving" || tone.trim().length < 40}
              onClick={() => void saveTone(tone)}
              className="min-h-[40px] rounded-lg bg-[#0D7377] px-4 text-sm font-semibold text-white disabled:opacity-50"
            >
              Сохранить тон
            </button>
            {!toneIsDefault && (
              <button
                type="button"
                disabled={toneState === "saving"}
                onClick={() => void saveTone("")}
                className="min-h-[40px] rounded-lg border border-[#D8CCBA] px-4 text-sm text-[#29231E] disabled:opacity-50"
              >
                Вернуть стандартный
              </button>
            )}
            <span className="text-xs text-[#655240]">
              {toneState === "saving"
                ? "Сохраняем…"
                : toneState === "saved"
                  ? "Сохранено: действует для новых сценариев и правок."
                  : toneState === "error"
                    ? "Не удалось сохранить."
                    : ""}
            </span>
          </div>
        </div>
      )}
    </section>
  );
};
