import React from "react";

export type ActiveTab = "studio" | "cast" | "status";

interface TopBarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onNewOrder: () => void;
  castCount?: number;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  onSelectTab,
  onNewOrder,
  castCount = 14,
}) => {
  return (
    <header className="sticky top-0 z-30 border-b border-[#E6DDD0] bg-[#FAF7F0]/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5 sm:flex-nowrap sm:gap-8 sm:px-6 sm:py-3">
        <button
          type="button"
          onClick={() => onSelectTab("studio")}
          className="flex items-center gap-2 text-left font-display text-base font-bold tracking-tight text-[#29231E] whitespace-nowrap shrink-0 sm:text-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0D7377]"
        >
          <span
            aria-hidden="true"
            className="inline-block h-3 w-3 rounded-full bg-[#F4B41A] ring-2 ring-[#985E36]/30"
          />
          <span>Sunny Studio</span>
        </button>

        <nav
          aria-label="Основная навигация"
          className="order-last flex w-full items-center justify-between border-t border-[#E6DDD0] pt-1.5 text-sm font-medium sm:order-none sm:w-auto sm:justify-center sm:gap-7 sm:border-t-0 sm:pt-0"
        >
          <button
            type="button"
            onClick={() => onSelectTab("studio")}
            className={`min-h-[40px] px-2 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
              activeTab === "studio"
                ? "border-[#0D7377] text-[#29231E]"
                : "border-transparent text-[#655240] hover:text-[#29231E]"
            }`}
          >
            Студия
          </button>
          <button
            type="button"
            onClick={() => onSelectTab("cast")}
            className={`min-h-[40px] px-2 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
              activeTab === "cast"
                ? "border-[#0D7377] text-[#29231E]"
                : "border-transparent text-[#655240] hover:text-[#29231E]"
            }`}
          >
            Герои ({castCount})
          </button>
          <button
            type="button"
            onClick={() => onSelectTab("status")}
            className={`min-h-[40px] px-2 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
              activeTab === "status"
                ? "border-[#0D7377] text-[#29231E]"
                : "border-transparent text-[#655240] hover:text-[#29231E]"
            }`}
          >
            Регламент
          </button>
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            onClick={onNewOrder}
            className="min-h-[40px] rounded-lg bg-[#0D7377] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#0A5C5F] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0D7377]"
          >
            Новый ролик
          </button>
        </div>
      </div>
    </header>
  );
};
