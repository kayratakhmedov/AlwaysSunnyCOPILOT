/**
 * Journal of what the models got wrong: every failed check (master frame,
 * keyframe, clip, storyboard) leaves one line here. The writers' bible shows
 * the most recent distinct lessons, so the next script avoids them — the
 * system learns from its own defects instead of someone keeping a list of
 * forbidden things by hand.
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

export interface DefectEntry {
  at: string;
  orderId: string;
  /** master | start_frame | end_frame | clip | storyboard */
  stage: string;
  note: string;
}

function journalPath(): string {
  const root = process.env.STUDIO_DATA_DIR?.trim() || path.join(process.cwd(), "data");
  return path.join(root, "defect-journal.json");
}

let writeQueue: Promise<void> = Promise.resolve();
const MAX_ENTRIES = 400;

/** Adds one defect; never throws (the journal must not stop production). */
export function recordDefect(entry: Omit<DefectEntry, "at">): Promise<void> {
  const note = entry.note.replace(/\s+/g, " ").trim().slice(0, 300);
  if (!note) return writeQueue;
  writeQueue = writeQueue.then(async () => {
    try {
      const file = journalPath();
      const list = await fsp
        .readFile(file, "utf8")
        .then((t) => JSON.parse(t) as DefectEntry[])
        .catch(() => [] as DefectEntry[]);
      list.push({ ...entry, note, at: new Date().toISOString() });
      await fsp.mkdir(path.dirname(file), { recursive: true });
      await fsp.writeFile(file, JSON.stringify(list.slice(-MAX_ENTRIES), null, 2));
    } catch {
      // ignore
    }
  });
  return writeQueue;
}

const STAGE_RU: Record<string, string> = {
  master: "мастер-кадр",
  start_frame: "начальный кадр",
  end_frame: "конечный кадр",
  clip: "клип",
  storyboard: "раскадровка",
};

/**
 * The latest distinct lessons for the writers (newest first). Synchronous on
 * purpose: the bible is built in one place and the file is small.
 */
export function loadDefectLessons(limit = 12): string[] {
  try {
    const list = JSON.parse(fs.readFileSync(journalPath(), "utf8")) as DefectEntry[];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const e of [...list].reverse()) {
      const key = e.note.toLowerCase().slice(0, 80);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(`${STAGE_RU[e.stage] ?? e.stage}: ${e.note}`);
      if (out.length >= limit) break;
    }
    return out;
  } catch {
    return [];
  }
}
