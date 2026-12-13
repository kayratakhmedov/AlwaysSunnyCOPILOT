/**
 * The fact desk switch (owner, 2026-12-13: «фактчекинг слишком душный, потом
 * настроим»). Off by default: no search before the script, the writer leans on
 * the owner's theses and common knowledge without exact dates, laws or
 * statistics, the board is not held for ФАКТ lines, and the auditor does not
 * judge facts. STUDIO_FACTCHECK=on brings all of it back.
 */
export function factCheckOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return /^(on|1|true|yes)$/i.test(env.STUDIO_FACTCHECK?.trim() ?? "");
}

/** The owner's theses as the writer's material when the fact desk is off (never labelled ФАКТ). */
export function thesesAsNotes(theses: string | undefined, coreMessage?: string): string[] {
  const lines = (theses ?? "").split(/\n|;\s+/u).map((t) => t.trim()).filter(Boolean);
  const notes = lines.map((t) => `ТЕЗИС: ${t}`);
  if (!notes.length && coreMessage?.trim()) notes.push(`ТЕЗИС: ${coreMessage.trim()}`);
  return notes.length ? notes : ["ТЕЗИС: фактчек выключен, тезисов нет — только бытовые рассуждения и расчёты."];
}
