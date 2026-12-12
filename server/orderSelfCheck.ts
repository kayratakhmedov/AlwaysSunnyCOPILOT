// What the studio checks about its own finished order. Free: it reads the
// order and the WaveSpeed ledger, nothing is called.
//
// These checks first lived only in the simulator's report
// (tools/simulate_episode.mts), so a live order never ran them: a shot drawn
// without its Blender blockout, or money spent past the estimate, went
// unnoticed. Now the studio runs them at the end of every order and puts what
// they find into the audit warnings the owner sees; the simulator calls the
// same function, so a rule cannot live in one place only again.
import type { VideoOrder } from "./types.js";

export type SelfCheckFinding = { kind: "previs" | "previs_off" | "previs_master" | "previs_unchecked" | "clip" | "overspend" | "outputs"; text: string };

export function selfCheckOrder(
  order: Pick<VideoOrder, "scenes" | "episodeVisualBible" | "costEstimate" | "visualProvider" | "outputs" | "status">,
  ctx: { previsOn: boolean; spentUsd?: number; final: boolean; previsOff?: boolean }
): SelfCheckFinding[] {
  const out: SelfCheckFinding[] = [];
  const paid = order.visualProvider === "wavespeed";
  // Blender missing on the machine (a fresh container) is not the owner's
  // choice: say so, unless STUDIO_PREVIS=off turned the blockout off on purpose.
  if (!ctx.previsOn && !ctx.previsOff && paid && order.scenes.some((s) => !s.editorialPanel && s.visualAssets?.startFrame))
    out.push({ kind: "previs_off", text: "Blender не установлен на этой машине: кадры рисовались без болванки и без сверки расстановки." });
  if (ctx.previsOn && paid) {
    const noPrevis = order.scenes.filter((s) => !s.editorialPanel && s.visualAssets?.startFrame && !s.visualAssets?.previs).map((s) => s.index + 1);
    if (noPrevis.length) out.push({ kind: "previs", text: `Планы без болванки Blender: ${noPrevis.join(", ")} — кадры рисовались без расстановки.` });
    const unchecked = order.scenes.filter((s) => s.visualAssets?.previs && s.visualAssets.previsCheckSkipped);
    if (unchecked.length)
      out.push({
        kind: "previs_unchecked",
        text: `Расстановка не сверялась с болванкой на планах ${unchecked.map((s) => s.index + 1).join(", ")}: ${unchecked[0].visualAssets!.previsCheckSkipped}.`,
      });
    const bible = order.episodeVisualBible;
    const places = [bible, ...Object.values(bible?.locations ?? {})].filter((p): p is NonNullable<typeof p> => Boolean(p?.masterAsset));
    const noMaster = places.filter((p) => !p.previsMaster).map((p) => p.locationId);
    if (noMaster.length) out.push({ kind: "previs_master", text: `Мастер-кадры без болванки Blender: ${noMaster.join(", ")}.` });
  }
  if (ctx.final && paid) {
    const noArt = order.scenes.filter(s => s.editorialPanel && !s.visualAssets?.startFrame);
    if (noArt.length) out.push({ kind: "clip", text: `Нет иллюстрации для планов: ${noArt.map(s => s.index + 1).join(", ")}.` });
    const noClip = order.scenes.filter((s) => (!s.editorialPanel || s.editorialPanel.cut === "motion") && !s.visualAssets?.clip).map((s) => s.index + 1);
    if (noClip.length) out.push({ kind: "clip", text: `Планы без клипа в готовом ролике: ${noClip.join(", ")}.` });
    if (order.status === "completed" && !(order.outputs?.ru?.ready && order.outputs?.uz?.ready)) out.push({ kind: "outputs", text: "Ролик помечен готовым, но RU или UZ файла нет." });
  }
  const cap = order.costEstimate?.withReserveUsd;
  if (paid && cap !== undefined && ctx.spentUsd !== undefined && ctx.spentUsd > cap + 0.01) {
    out.push({ kind: "overspend", text: `Потрачено на WaveSpeed $${ctx.spentUsd.toFixed(2)} — больше сметы с запасом $${cap.toFixed(2)}.` });
  }
  return out;
}
