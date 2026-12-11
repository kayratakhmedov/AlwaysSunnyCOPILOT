import React, { useState } from "react";
import { User } from "lucide-react";
import type { CharacterCard, StyleSheetAsset } from "../types";

interface CastGalleryProps {
  cast: CharacterCard[];
  styleSheets: StyleSheetAsset[];
  assetsVerified?: boolean;
}

type CastFilter = "all" | "lead" | "study" | "work" | "family" | "guest" | "background";

const PortraitImage: React.FC<{
  src: string;
  alt: string;
  name: string;
  mode?: "contain" | "cover";
}> = ({ src, alt, name, mode = "contain" }) => {
  const [failed, setFailed] = useState(false);
  if (failed || !src) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center bg-[#F3ECE0] p-4 text-center">
        <User className="h-8 w-8 text-[#985E36]" />
        <span className="mt-2 text-xs font-medium text-[#655240]">{name}</span>
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`h-full w-full ${mode === "contain" ? "object-contain p-2" : "object-cover"}`}
    />
  );
};

export const CastGallery: React.FC<CastGalleryProps> = ({
  cast,
  styleSheets,
  assetsVerified,
}) => {
  const [filter, setFilter] = useState<CastFilter>("all");

  const filteredCast = cast.filter((hero) => {
    if (filter === "all") return true;
    if (filter === "lead" || filter === "guest" || filter === "background") return hero.kind === filter;
    if (filter === "study") return ["P01", "P02", "P03", "P04"].includes(hero.id);
    if (filter === "work") return ["P05", "P06", "P07", "P08"].includes(hero.id);
    if (filter === "family") return ["P09", "P10", "P11", "P12"].includes(hero.id);
    return true;
  });

  return (
    <section className="space-y-10">
      <div className="flex flex-col gap-4 border-b border-[#E6DDD0] pb-6 xl:flex-row xl:items-end xl:justify-between">
        <div className="min-w-0">
          <h1
            className="font-display text-2xl font-bold tracking-tight text-[#29231E] sm:text-3xl"
            style={{ textWrap: "balance" }}
          >
            Герои и визуальный стиль студии
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#655240]">
            Утверждённая база «В Узбекистане всё солнечно»: 2 ведущих канала (Маша ведёт
            русскую версию, Мадина — узбекскую) и 12 постоянных героев P01–P12, 8 гостей и 20 персонажей массовки с карточками
            характера, жестов и озвучки.
          </p>
          {assetsVerified && (
            <p className="mt-2 font-mono text-xs text-[#0D7377]">
              Комплект проверен по SHA-256: {cast.length} карточки · {cast.length * 2} листа модели · {styleSheets.length} листов стиля
            </p>
          )}
        </div>

        <div className="inline-flex shrink-0 flex-wrap gap-1 self-start rounded-lg border border-[#E6DDD0] bg-[#F3ECE0] p-1">
          {(
            [
              ["all", `Все (${cast.length})`],
              ["lead", "Ведущие"],
              ["study", "Учёба P01–P04"],
              ["work", "Работа P05–P08"],
              ["family", "Семья P09–P12"],
              ["guest", "Гости"],
              ["background", "Массовка"],
            ] as Array<[CastFilter, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`min-h-[36px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                filter === key
                  ? "bg-white text-[#29231E] shadow-sm"
                  : "text-[#655240] hover:text-[#29231E]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {filteredCast.map((hero) => (
          <article
            key={hero.id}
            className="flex flex-col overflow-hidden rounded-xl border border-[#E6DDD0] bg-white"
          >
            <div className="aspect-[3/4] w-full overflow-hidden border-b border-[#E6DDD0] bg-[#F7EEDD]">
              <PortraitImage
                src={hero.imageUrl}
                alt={`${hero.id} · ${hero.nameRu}`}
                name={hero.nameRu}
                mode="contain"
              />
            </div>

            <div className="flex flex-1 flex-col justify-between space-y-3 p-4">
              <div className="space-y-2">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="font-display text-base font-bold text-[#29231E]">
                    {hero.nameRu}
                  </h2>
                  <span className="font-mono text-xs font-medium text-[#985E36]">
                    {hero.id}
                  </span>
                </div>
                <p className="text-xs text-[#655240]">
                  {hero.nameUz} · голос {hero.voiceName}
                </p>
                <p className="text-xs font-semibold text-[#0D7377]">{hero.roleRu}</p>
                <p className="text-xs leading-relaxed text-[#4A3E35]">
                  {hero.personality}
                </p>
              </div>

              <div className="space-y-2 border-t border-[#F0E8DC] pt-3 text-[11px] text-[#655240]">
                <div>
                  <span className="font-semibold text-[#29231E]">Когда брать:</span>{" "}
                  {hero.chooseWhen}
                </div>
                {hero.pack && (
                  <div className="flex gap-3">
                    <a href={hero.pack.turnaround} target="_blank" rel="noreferrer" className="underline">Четыре ракурса</a>
                    <a href={hero.pack.emotions} target="_blank" rel="noreferrer" className="underline">Эмоции и речь</a>
                  </div>
                )}
                <details className="group">
                  <summary className="cursor-pointer font-medium text-[#0D7377] hover:underline">
                    Детали для аниматора и звука
                  </summary>
                  <div className="mt-2 space-y-1.5 leading-relaxed text-[#4A3E35]">
                    <p>
                      <strong className="text-[#29231E]">Облик:</strong> {hero.wardrobe}
                    </p>
                    <p>
                      <strong className="text-[#29231E]">Жесты:</strong>{" "}
                      {hero.behaviorBeats}
                    </p>
                    <p>
                      <strong className="text-[#29231E]">Реплика:</strong> «
                      {hero.sampleLineRu}» / <em>«{hero.sampleLineUz}»</em>
                    </p>
                  </div>
                </details>
              </div>
            </div>
          </article>
        ))}
      </div>

      {/* 6 Official Style Sheets */}
      <div className="space-y-5 border-t border-[#E6DDD0] pt-8">
        <div>
          <h2 className="font-display text-xl font-bold text-[#29231E]">
            Листы стиля и утверждённые сцены (6)
          </h2>
          <p className="mt-1 text-sm text-[#655240]">
            Современный Узбекистан: тёплая 2D-графика с мягкой зернистостью бумаги и
            солнечно-жёлтым акцентом. Выпуск собирается в формате 1080×1920 (9:16), 30 к/с,
            -16 LUFS.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {styleSheets.map((sheet) => {
            const isVertical = sheet.id === "courtyard" || sheet.id === "bazaar";
            return (
              <div
                key={sheet.id}
                className="overflow-hidden rounded-xl border border-[#E6DDD0] bg-white"
              >
                <div
                  className={`w-full overflow-hidden border-b border-[#E6DDD0] bg-[#FAF5EB] ${
                    isVertical ? "aspect-[9/12]" : "aspect-[3/2]"
                  }`}
                >
                  <PortraitImage
                    src={sheet.imageUrl}
                    alt={sheet.titleRu}
                    name={sheet.titleRu}
                    mode="cover"
                  />
                </div>
                <div className="space-y-1.5 p-4">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="font-display text-sm font-bold text-[#29231E]">
                      {sheet.titleRu}
                    </h3>
                    <span className="font-mono text-[11px] text-[#985E36]">
                      style/{sheet.id}.png
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-[#655240]">
                    {sheet.descriptionRu}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};
