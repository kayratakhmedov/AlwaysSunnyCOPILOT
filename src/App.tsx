import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, ChevronDown, Clapperboard, Lock } from "lucide-react";
import { CastGallery } from "./components/CastGallery";
import { OrderWorkspace } from "./components/OrderWorkspace";
import { StudioStatusView } from "./components/StudioStatusView";
import { TopBar, type ActiveTab } from "./components/TopBar";
import type {
  AudienceType,
  CharacterCard,
  DurationMode,
  EditorialMode,
  HealthStatus,
  StyleSheetAsset,
  VideoOrder,
  WanMode,
  VisualProvider,
} from "./types";

const QUICK_TOPICS = [
  {
    topic: "Дворовый футбол и бутылки вместо ворот («Ворота забери»)",
    coreMessage: "Двор остаётся чистым, когда каждый забирает за собой своё — даже то, что «вроде ничьё».",
    theses:
      "Добрая игровая сценка во дворе махалли без нотаций: дети оставили две пустые бутылки на поле, а развязка показывает заботу о дворе через поступок.",
    editorialMode: "humorous" as EditorialMode,
  },
  {
    topic: "Как проверить, открыт ли ещё приём на образовательную программу",
    coreMessage: "Пересланное объявление — не источник: дату и условия проверяют у организатора.",
    theses:
      "Мини-расследование для студентов: в чате переслали старое объявление, Зилола и Нилуфар сверяют дату события, дату публикации и первоисточник.",
    editorialMode: "intriguing" as EditorialMode,
  },
  {
    topic: "Вечерний базар в Ташкенте: двойная оплата и честный чек",
    coreMessage: "Честность продавца видна в мелочи, которую никто бы не заметил.",
    theses:
      "Муборак замечает на прилавке два чека за один заказ и догоняет покупателя. Наблюдение за честной работой без лишних поучений.",
    editorialMode: "emotional" as EditorialMode,
  },
];

function formatOrderStatusShort(status: VideoOrder["status"]): string {
  switch (status) {
    case "queued":
      return "В очереди";
    case "fact_checking":
      return "Факты";
    case "scripting":
      return "Сценарий";
    case "voicing":
      return "Озвучка";
    case "visual_generating":
      return "Кадры и Wan";
    case "waiting_quota":
      return "Ждёт квоты";
    case "waiting_visual_review":
      return "Проверка клипа";
    case "rendering":
      return "Монтаж";
    case "auditing":
      return "Проверка";
    case "completed":
      return "Готово";
    case "failed":
      return "Ошибка";
  }
}

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<ActiveTab>("studio");
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [cast, setCast] = useState<CharacterCard[]>([]);
  const [styleSheets, setStyleSheets] = useState<StyleSheetAsset[]>([]);
  const [backdropUrl, setBackdropUrl] = useState<string>("/style/courtyard.png");
  const [orders, setOrders] = useState<VideoOrder[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [loadingInitial, setLoadingInitial] = useState(true);

  // Composer state (collapsed advanced settings per plan/04-platform.md)
  const [topic, setTopic] = useState("");
  const [theses, setTheses] = useState("");
  const [coreMessage, setCoreMessage] = useState("");
  const [durationMode, setDurationMode] = useState<DurationMode>("standard");
  const [audience, setAudience] = useState<AudienceType>("youth");
  const [editorialMode, setEditorialMode] = useState<EditorialMode>("auto");
  const [viewerGoal, setViewerGoal] = useState("");
  const [wanMode, setWanMode] = useState<WanMode>("auto");
  const [visualProvider, setVisualProvider] =
    useState<VisualProvider>("gradio");
  const [videoModel, setVideoModel] = useState("bytedance/seedance-v1.5-pro/image-to-video-fast");
  const [approveScriptFirst, setApproveScriptFirst] = useState(true);
  const [imageModel, setImageModel] = useState("google/nano-banana-2.1/edit");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Owner passcode state
  const [authToken, setAuthToken] = useState<string>(() => {
    try {
      return window.localStorage.getItem("sunny_owner_token") || "";
    } catch {
      return "";
    }
  });
  const [passcodeInput, setPasscodeInput] = useState("");
  const [passcodeError, setPasscodeError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);

  const topicInputRef = useRef<HTMLInputElement>(null);

  const saveToken = useCallback((token: string) => {
    setAuthToken(token);
    try {
      if (token) {
        window.localStorage.setItem("sunny_owner_token", token);
      } else {
        window.localStorage.removeItem("sunny_owner_token");
      }
    } catch {
      // Ignore storage restriction
    }
  }, []);

  const apiFetch = useCallback(
    async (
      url: string,
      options: RequestInit = {},
      overrideToken?: string
    ): Promise<Response> => {
      const tokenToUse = overrideToken !== undefined ? overrideToken : authToken;
      const headers = new Headers(options.headers);
      if (tokenToUse) {
        headers.set("Authorization", `Bearer ${tokenToUse}`);
      }
      return fetch(url, {
        ...options,
        headers,
        credentials: "include",
      });
    },
    [authToken]
  );

  const loadStudioData = useCallback(
    async (overrideToken?: string) => {
      try {
        const healthRes = await apiFetch("/api/health", {}, overrideToken);
        const healthJson = (await healthRes.json()) as HealthStatus;
        setHealth(healthJson);

        if (healthJson.passcodeProtected && !healthJson.authorized) {
          setLoadingInitial(false);
          return;
        }

        const [castRes, ordersRes] = await Promise.all([
          apiFetch("/api/cast", {}, overrideToken),
          apiFetch("/api/orders", {}, overrideToken),
        ]);

        if (castRes.ok) {
          const castJson = (await castRes.json()) as {
            cast: CharacterCard[];
            styleSheets: StyleSheetAsset[];
            backdropUrl: string;
          };
          setCast(castJson.cast);
          setStyleSheets(castJson.styleSheets ?? []);
          setBackdropUrl(castJson.backdropUrl || "/style/courtyard.png");
        }

        if (ordersRes.ok) {
          const ordersJson = (await ordersRes.json()) as { orders: VideoOrder[] };
          setOrders(ordersJson.orders);
          setSelectedOrderId((prev) => {
            if (prev && ordersJson.orders.some((o) => o.id === prev)) return prev;
            return ordersJson.orders[0]?.id ?? null;
          });
        }
      } finally {
        setLoadingInitial(false);
      }
    },
    [apiFetch]
  );

  useEffect(() => {
    void loadStudioData();
  }, [loadStudioData]);

  const hasFastActiveOrder = orders.some(
    (o) =>
      o.status !== "completed" &&
      o.status !== "failed" &&
      o.status !== "waiting_quota" &&
      o.status !== "waiting_visual_review"
  );
  const hasWaitingQuotaOrder = orders.some((o) => o.status === "waiting_quota");

  useEffect(() => {
    if (!hasFastActiveOrder && !hasWaitingQuotaOrder) return;
    const intervalMs = hasFastActiveOrder ? 2000 : 10000;
    const timer = window.setInterval(async () => {
      try {
        const res = await apiFetch("/api/orders");
        if (!res.ok) return;
        const json = (await res.json()) as { orders: VideoOrder[] };
        setOrders(json.orders);
      } catch {
        // Ignore transient poll hiccup
      }
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [hasFastActiveOrder, hasWaitingQuotaOrder, apiFetch]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (unlocking) return;
    setPasscodeError(null);
    setUnlocking(true);
    try {
      const res = await fetch("/api/auth/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ code: passcodeInput }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        token?: string;
        error?: string;
      };
      if (!res.ok) {
        setPasscodeError(data.error || "Неверный код доступа");
        return;
      }
      const nextToken = data.token ?? "";
      saveToken(nextToken);
      setPasscodeInput("");
      setLoadingInitial(true);
      await loadStudioData(nextToken);
    } catch {
      setPasscodeError("Не удалось связаться с сервером студии. Попробуйте ещё раз.");
    } finally {
      setUnlocking(false);
    }
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (topic.trim().length < 4 || creating) return;
    setCreating(true);
    setCreateError(null);
    try {
      const idempotencyKey = `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const res = await apiFetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic: topic.trim(),
          theses: theses.trim(),
          coreMessage: coreMessage.trim(),
          durationMode,
          audience,
          editorialMode,
          viewerGoal: viewerGoal.trim(),
          wanMode,
          visualProvider,
          videoModel: visualProvider === "wavespeed" ? videoModel : undefined,
          imageModel: visualProvider === "wavespeed" ? imageModel : undefined,
          approveScriptBeforeVisuals: visualProvider === "wavespeed" && approveScriptFirst,
          idempotencyKey,
        }),
      });
      const json = (await res.json()) as { order?: VideoOrder; error?: string };
      if (!res.ok || !json.order) {
        setCreateError(json.error || "Не удалось создать заказ");
        return;
      }
      setOrders((prev) =>
        prev.some((o) => o.id === json.order!.id) ? prev : [json.order!, ...prev]
      );
      setSelectedOrderId(json.order.id);
      setTopic("");
      setTheses("");
      setCoreMessage("");
      setViewerGoal("");
      setActiveTab("studio");
    } catch {
      setCreateError("Ошибка соединения с сервером студии");
    } finally {
      setCreating(false);
    }
  };

  const handleApplyEdit = async (orderId: string, instruction: string) => {
    const res = await apiFetch(`/api/orders/${orderId}/edit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ instruction }),
    });
    const json = (await res.json()) as { order?: VideoOrder; error?: string };
    if (!res.ok || !json.order) {
      throw new Error(json.error || "Не удалось применить правку");
    }
    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? json.order! : o))
    );
  };

  const handleRedrawFrame = async (orderId: string, sceneIndex: number, which: "start" | "end") => {
    const res = await apiFetch(`/api/orders/${orderId}/redraw-frame`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sceneIndex, which }),
    });
    const json = (await res.json()) as { order?: VideoOrder; error?: string };
    if (!res.ok || !json.order) {
      throw new Error(json.error || "Не удалось перерисовать кадр");
    }
    setOrders((prev) => prev.map((o) => (o.id === orderId ? json.order! : o)));
  };

  const handleUzReview = async (orderId: string, approved: boolean, note?: string) => {
    const res = await apiFetch(`/api/orders/${orderId}/uz-review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ approved, note }),
    });
    const json = (await res.json()) as { order?: VideoOrder; error?: string };
    if (!res.ok || !json.order) {
      throw new Error(json.error || "Не удалось сохранить проверку");
    }
    setOrders((prev) => prev.map((o) => (o.id === orderId ? json.order! : o)));
  };

  const handleDeleteOrder = async (orderId: string) => {
    const res = await apiFetch(`/api/orders/${orderId}`, { method: "DELETE" });
    if (!res.ok) return;
    setOrders((prev) => {
      const next = prev.filter((o) => o.id !== orderId);
      setSelectedOrderId((curr) =>
        curr === orderId ? (next[0]?.id ?? null) : curr
      );
      return next;
    });
  };

  const handleResumeOrder = async (orderId: string) => {
    const res = await apiFetch(`/api/orders/${orderId}/resume`, {
      method: "POST",
    });
    const json = (await res.json().catch(() => ({}))) as {
      order?: VideoOrder;
      error?: string;
    };
    if (!res.ok || !json.order) {
      throw new Error(json.error || "Не удалось возобновить сборку");
    }
    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? json.order! : o))
    );
  };

  const handleTogglePause = async (paused: boolean) => {
    const res = await apiFetch("/api/studio/pause", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paused }),
    });
    if (res.ok) {
      const json = (await res.json()) as { studioPaused: boolean };
      setHealth((prev) =>
        prev ? { ...prev, studioPaused: json.studioPaused } : prev
      );
    }
  };

  const handleFocusNewOrder = () => {
    setActiveTab("studio");
    window.setTimeout(() => {
      topicInputRef.current?.focus();
      topicInputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 40);
  };

  const selectedOrder =
    orders.find((o) => o.id === selectedOrderId) ?? orders[0] ?? null;

  if (loadingInitial && !health) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF7F0] text-sm text-[#655240]">
        Загрузка студии...
      </div>
    );
  }

  if (health?.passcodeProtected && !health.authorized) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF7F0] px-4">
        <form
          onSubmit={handleUnlock}
          className="w-full max-w-sm space-y-5 rounded-xl border border-[#E6DDD0] bg-white p-6"
        >
          <div className="flex items-center gap-2.5">
            <Lock className="h-5 w-5 text-[#0D7377]" />
            <h1 className="font-display text-lg font-bold text-[#29231E]">
              Sunny Studio
            </h1>
          </div>
          <p className="text-sm text-[#655240]">
            Введите код доступа владельца закрытой студии.
          </p>
          <input
            type="password"
            value={passcodeInput}
            onChange={(e) => setPasscodeInput(e.target.value)}
            placeholder="Код доступа"
            aria-label="Код доступа"
            className="min-h-[44px] w-full rounded-lg border border-[#D8CCBA] px-3.5 py-2 text-sm text-[#29231E] focus:border-[#0D7377] focus:outline-none"
            autoFocus
          />
          {passcodeError && (
            <p className="text-xs font-medium text-red-700">{passcodeError}</p>
          )}
          <button
            type="submit"
            disabled={unlocking}
            className="min-h-[44px] w-full rounded-lg bg-[#0D7377] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0A5C5F] disabled:opacity-60"
          >
            {unlocking ? "Проверка..." : "Войти в студию"}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FAF7F0] text-[#29231E]">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onNewOrder={handleFocusNewOrder}
        castCount={cast.length || 14}
      />

      <main className="mx-auto max-w-[1280px] px-4 py-6 sm:px-6 lg:py-8">
        {loadingInitial ? (
          <div className="py-16 text-center text-sm text-[#655240]">
            Загрузка студии...
          </div>
        ) : activeTab === "cast" ? (
          <CastGallery
            cast={cast}
            styleSheets={styleSheets}
            assetsVerified={health?.assetsVerified}
          />
        ) : activeTab === "status" ? (
          <StudioStatusView health={health} onTogglePause={handleTogglePause} />
        ) : (
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-start">
            {/* Left column: Single-screen composer + Saved orders */}
            <aside className="space-y-8 lg:col-span-4">
              <form
                onSubmit={handleCreateOrder}
                className="space-y-4 rounded-xl border border-[#E6DDD0] bg-white p-5"
              >
                <div>
                  <h2 className="font-display text-lg font-bold text-[#29231E]">
                    В Узбекистане всё солнечно
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-[#655240]">
                    Задайте тему или тезисы. Студия проверит факты, выберет героев из 14
                    карточек и соберёт два вертикальных MP4 (RU и UZ).
                  </p>
                </div>

                {health?.studioPaused && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
                    Приём новых заказов приостановлен в разделе «Регламент».
                  </div>
                )}

                {health && !health.geminiConfigured && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
                    Серверный ключ GEMINI_API_KEY не найден в Settings &gt; Secrets.
                  </div>
                )}

                <div className="space-y-1.5">
                  <label
                    htmlFor="topic-input"
                    className="block text-xs font-semibold text-[#29231E]"
                  >
                    Тема или тезисы
                  </label>
                  <input
                    ref={topicInputRef}
                    id="topic-input"
                    type="text"
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    placeholder="Например: Как проверить срок стипендии в чате"
                    className="min-h-[44px] w-full rounded-lg border border-[#D8CCBA] bg-white px-3.5 py-2 text-sm text-[#29231E] placeholder:text-[#9A8B7A] focus:border-[#0D7377] focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="message-input"
                    className="block text-xs font-semibold text-[#29231E]"
                  >
                    Какую мысль зритель должен вынести?
                  </label>
                  <input
                    id="message-input"
                    type="text"
                    value={coreMessage}
                    onChange={(e) => setCoreMessage(e.target.value)}
                    placeholder="Например: за пересланный слух отвечает тот, кто переслал"
                    className="min-h-[44px] w-full rounded-lg border border-[#D8CCBA] bg-white px-3.5 py-2 text-sm text-[#29231E] placeholder:text-[#9A8B7A] focus:border-[#0D7377] focus:outline-none"
                  />
                  <p className="text-[11px] leading-relaxed text-[#655240]">
                    Её не произнесут вслух: сценаристы ищут историю, в которой зритель придёт к ней сам.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="theses-input"
                    className="block text-xs font-semibold text-[#29231E]"
                  >
                    Детали сюжета или факты (необязательно)
                  </label>
                  <textarea
                    id="theses-input"
                    rows={3}
                    value={theses}
                    onChange={(e) => setTheses(e.target.value)}
                    placeholder="Кто из героев участвует, место действия или важная оговорка"
                    className="w-full rounded-lg border border-[#D8CCBA] bg-white px-3.5 py-2.5 text-sm text-[#29231E] placeholder:text-[#9A8B7A] focus:border-[#0D7377] focus:outline-none"
                  />
                </div>

                {/* Collapsed secondary settings per plan/04-platform.md */}
                <div className="border-t border-[#F0E8DC] pt-3">
                  <button
                    type="button"
                    aria-expanded={showAdvanced}
                    onClick={() => setShowAdvanced((v) => !v)}
                    className="flex w-full items-center justify-between text-xs font-medium text-[#0D7377] hover:underline"
                  >
                    <span>Настройки аудитории, подачи и длительности</span>
                    <ChevronDown
                      className={`h-4 w-4 transition-transform ${
                        showAdvanced ? "rotate-180" : ""
                      }`}
                    />
                  </button>

                  {showAdvanced && (
                    <div className="mt-3 space-y-3 pt-1">
                      <div className="space-y-1">
                        <label
                          htmlFor="audience-select"
                          className="block text-xs font-semibold text-[#29231E]"
                        >
                          Для кого
                        </label>
                        <select
                          id="audience-select"
                          value={audience}
                          onChange={(e) => setAudience(e.target.value as AudienceType)}
                          className="min-h-[40px] w-full rounded-lg border border-[#D8CCBA] bg-white px-3 py-1.5 text-xs text-[#29231E] focus:border-[#0D7377] focus:outline-none"
                        >
                          <option value="youth">Старшеклассники и студенты</option>
                          <option value="adults">Работающие взрослые</option>
                          <option value="elders">Родители 55+</option>
                        </select>
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="visual-provider-select"
                          className="block text-xs font-semibold text-[#29231E]"
                        >
                          Визуальный провайдер
                        </label>
                        <select
                          id="visual-provider-select"
                          value={visualProvider}
                          onChange={(e) =>
                            setVisualProvider(e.target.value as VisualProvider)
                          }
                          className="min-h-[40px] w-full rounded-lg border border-[#D8CCBA] bg-white px-3 py-1.5 text-xs text-[#29231E] focus:border-[#0D7377] focus:outline-none"
                        >
                          <option value="gradio">
                            Gradio / ZeroGPU · бесплатная квота
                          </option>
                          <option value="wavespeed">
                            WaveSpeed · платно, лимит задан на сервере
                          </option>
                        </select>
                        <p className="text-[11px] leading-relaxed text-[#655240]">
                          Кадры — Qwen Image Edit ($0.02), анимация — выбранная модель
                          с начальным и конечным кадром. Цена сверяется перед каждым
                          заданием; кадр проверяется до оплаты анимации.
                        </p>
                        {visualProvider === "wavespeed" && (
                          <div className="space-y-2 pt-1">
                            <label htmlFor="video-model-select" className="block text-xs font-semibold text-[#29231E]">
                              Видеомодель (цена за план 5 с)
                            </label>
                            <select
                              id="video-model-select"
                              value={videoModel}
                              onChange={(e) => setVideoModel(e.target.value)}
                              className="min-h-[40px] w-full rounded-lg border border-[#D8CCBA] bg-white px-3 py-1.5 text-xs text-[#29231E] focus:border-[#0D7377] focus:outline-none"
                            >
                              <option value="vidu/q2-pro/start-end-to-video-fast">Vidu Q2 Pro · $0.08</option>
                              <option value="wavespeed-ai/wan-2.2/i2v-720p-ultra-fast">Wan 2.2 720p ultra-fast · $0.10</option>
                              <option value="bytedance/seedance-v1.5-pro/image-to-video-fast">Seedance 1.5 Pro fast · $0.10</option>
                              <option value="wavespeed-ai/wan-2.2/i2v-480p">Wan 2.2 480p · $0.15</option>
                              <option value="minimax/h3-lite/image-to-video">MiniMax H3 lite · $0.20</option>
                              <option value="kwaivgi/kling-v3.0-std/image-to-video">Kling 3.0 Standard · $0.42</option>
                              <option value="wavespeed-ai/wan-2.2/i2v-5b-720p">Wan 2.2 5B · $0.05 (без конечного кадра)</option>
                            </select>
                            <label htmlFor="image-model-select" className="block text-xs font-semibold text-[#29231E]">
                              Модель ключевых кадров (цена за кадр)
                            </label>
                            <select
                              id="image-model-select"
                              value={imageModel}
                              onChange={(e) => setImageModel(e.target.value)}
                              className="min-h-[40px] w-full rounded-lg border border-[#D8CCBA] bg-white px-3 py-1.5 text-xs text-[#29231E] focus:border-[#0D7377] focus:outline-none"
                            >
                              <option value="google/nano-banana-2.1/edit">Nano Banana 2.1 · $0.04 (рекомендуется)</option>
                              <option value="bytedance/seedream-v5.5/edit">Seedream 5.5 · $0.034</option>
                              <option value="wavespeed-ai/qwen-image/edit-2511">Qwen Image Edit 2511 · $0.02</option>
                            </select>
                            <label className="flex items-center gap-2 text-xs text-[#29231E]">
                              <input
                                id="approve-script-first"
                                type="checkbox"
                                checked={approveScriptFirst}
                                onChange={(e) => setApproveScriptFirst(e.target.checked)}
                              />
                              Показать сценарий до платной анимации
                            </label>
                          </div>
                        )}
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="mode-select"
                          className="block text-xs font-semibold text-[#29231E]"
                        >
                          Как подать?
                        </label>
                        <select
                          id="mode-select"
                          value={editorialMode}
                          onChange={(e) =>
                            setEditorialMode(e.target.value as EditorialMode)
                          }
                          className="min-h-[40px] w-full rounded-lg border border-[#D8CCBA] bg-white px-3 py-1.5 text-xs text-[#29231E] focus:border-[#0D7377] focus:outline-none"
                        >
                          <option value="auto">Подобрать по теме</option>
                          <option value="educational">Познавательно</option>
                          <option value="emotional">Эмоционально</option>
                          <option value="humorous">С юмором</option>
                          <option value="intriguing">С интригой</option>
                          <option value="bold">Дерзко</option>
                          <option value="documentary">Документально</option>
                        </select>
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="goal-input"
                          className="block text-xs font-semibold text-[#29231E]"
                        >
                          Что зритель сможет сделать после просмотра?
                        </label>
                        <input
                          id="goal-input"
                          type="text"
                          value={viewerGoal}
                          onChange={(e) => setViewerGoal(e.target.value)}
                          placeholder="Необязательно — предложит сценарист"
                          className="min-h-[40px] w-full rounded-lg border border-[#D8CCBA] bg-white px-3 py-1.5 text-xs text-[#29231E] placeholder:text-[#9A8B7A] focus:border-[#0D7377] focus:outline-none"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <span className="block text-xs font-semibold text-[#29231E]">
                          Длительность ролика
                        </span>
                        <div className="grid grid-cols-2 gap-1 rounded-lg border border-[#E6DDD0] bg-[#F3ECE0] p-1">
                          <button
                            type="button"
                            onClick={() => setDurationMode("standard")}
                            className={`min-h-[38px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                              durationMode === "standard"
                                ? "bg-white text-[#29231E] shadow-sm"
                                : "text-[#655240] hover:text-[#29231E]"
                            }`}
                          >
                            40–60 сек
                          </button>
                          <button
                            type="button"
                            onClick={() => setDurationMode("pilot")}
                            className={`min-h-[38px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                              durationMode === "pilot"
                                ? "bg-white text-[#29231E] shadow-sm"
                                : "text-[#655240] hover:text-[#29231E]"
                            }`}
                          >
                            Проба 10–15 сек
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="wan-mode-select"
                          className="block text-xs font-semibold text-[#29231E]"
                        >
                          Режим движения (Wan)
                        </label>
                        <select
                          id="wan-mode-select"
                          value={wanMode}
                          onChange={(e) => setWanMode(e.target.value as WanMode)}
                          className="min-h-[40px] w-full rounded-lg border border-[#D8CCBA] bg-white px-3 py-1.5 text-xs text-[#29231E] focus:border-[#0D7377] focus:outline-none"
                        >
                          <option value="auto">Автовыбор по действию (1 режим на план)</option>
                          <option value="wan_fast">Wan Fast (взгляд, поворот, ткань)</option>
                          <option value="wan_first_last">Wan First/Last (действие с результатом)</option>
                          <option value="compare">Сравнить Fast и First/Last (пилот)</option>
                          <option value="animatic">Аниматик (без генерации движения)</option>
                        </select>
                      </div>
                    </div>
                  )}
                </div>

                {createError && (
                  <p className="text-xs font-medium text-red-700">{createError}</p>
                )}

                <button
                  type="submit"
                  disabled={
                    creating ||
                    topic.trim().length < 4 ||
                    Boolean(health?.studioPaused)
                  }
                  className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg bg-[#0D7377] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#0A5C5F] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Clapperboard className="h-4 w-4" />
                  <span>{creating ? "Отправка..." : "Создать видео"}</span>
                </button>
              </form>

              {/* Saved orders */}
              <div className="space-y-3">
                <div className="flex items-baseline justify-between">
                  <h2 className="font-display text-base font-semibold text-[#29231E]">
                    Выпуски студии
                  </h2>
                  <span className="font-mono text-xs tabular-nums text-[#655240]">
                    {orders.length}
                  </span>
                </div>

                {orders.length === 0 ? (
                  <p className="border-t border-[#E6DDD0] pt-3 text-xs text-[#655240]">
                    Заказов пока нет. Задайте первую тему выше.
                  </p>
                ) : (
                  <ul className="divide-y divide-[#E6DDD0] overflow-hidden rounded-xl border border-[#E6DDD0] bg-white">
                    {orders.map((ord) => {
                      const active = selectedOrder?.id === ord.id;
                      return (
                        <li key={ord.id}>
                          <button
                            type="button"
                            onClick={() => setSelectedOrderId(ord.id)}
                            className={`flex w-full flex-col gap-1 px-4 py-3.5 text-left transition-colors ${
                              active ? "bg-[#FAF5EB]" : "hover:bg-[#FAF7F0]"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`truncate text-sm font-semibold ${
                                  active ? "text-[#0D7377]" : "text-[#29231E]"
                                }`}
                              >
                                {ord.titleRu || ord.topic}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 text-xs text-[#655240]">
                              <span>{formatOrderStatusShort(ord.status)}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {ord.durationMode === "pilot" ? "10–15 с" : "40–60 с"}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                ${ord.cost.totalUsd.toFixed(2)}
                              </span>
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </aside>

            {/* Right column: Single-screen output & controls */}
            <section className="lg:col-span-8">
              {selectedOrder ? (
                <OrderWorkspace
                  order={selectedOrder}
                  cast={cast}
                  authToken={authToken}
                  onApplyEdit={handleApplyEdit}
                  onDeleteOrder={handleDeleteOrder}
                  onResumeOrder={handleResumeOrder}
                  onUzReview={handleUzReview}
                  onRedrawFrame={handleRedrawFrame}
                />
              ) : (
                <div className="grid grid-cols-1 items-stretch gap-6 rounded-xl border border-[#E6DDD0] bg-white p-6 md:grid-cols-12">
                  <div className="flex flex-col justify-between space-y-6 md:col-span-7">
                    <div className="space-y-3">
                      <h1
                        className="font-display text-2xl font-bold tracking-tight text-[#29231E]"
                        style={{ textWrap: "balance" }}
                      >
                        Один экран от идеи до двух готовых MP4
                      </h1>
                      <p className="text-sm leading-relaxed text-[#655240]">
                        Введите тему слева и нажмите «Создать видео». Можно закрыть
                        страницу — сервер завершит фактчекинг, подбор из 14 героев
                        (Маша, Мадина и P01–P12), озвучку на русском и узбекском, монтаж
                        1080×1920 и проверку ОТК.
                      </p>
                    </div>

                    <div className="space-y-2.5 border-t border-[#E6DDD0] pt-5">
                      <div className="text-xs font-semibold text-[#29231E]">
                        Примеры тем из редакции студии
                      </div>
                      <div className="space-y-2">
                        {QUICK_TOPICS.map((item) => (
                          <button
                            key={item.topic}
                            type="button"
                            onClick={() => {
                              setTopic(item.topic);
                              setTheses(item.theses);
                              setCoreMessage(item.coreMessage);
                              setEditorialMode(item.editorialMode);
                              topicInputRef.current?.focus();
                            }}
                            className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-lg border border-[#E6DDD0] bg-[#FAF7F0] px-3.5 py-2.5 text-left text-xs font-medium text-[#29231E] transition-colors hover:border-[#0D7377] hover:text-[#0D7377]"
                          >
                            <span>{item.topic}</span>
                            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#985E36]" />
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="md:col-span-5">
                    <div className="aspect-[9/16] h-full max-h-[480px] w-full overflow-hidden rounded-lg border border-[#E6DDD0] bg-[#FAF5EB]">
                      <img
                        src={backdropUrl}
                        alt="Маша и Мадина во дворе махалли — стиль студии Sunny Studio"
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    </div>
                  </div>
                </div>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
};

export default App;
