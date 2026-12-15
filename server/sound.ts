// Room tones and object sounds of the series: a closed vocabulary the writer
// picks from, files in sound/library (made once on WaveSpeed when missing).
import fs from "node:fs";
import path from "node:path";

/** Room tone of a place → generation prompt (looped softly under the lines). */
export const AMBIENCE: Record<string, string> = {
  chaikhana: "quiet closed teahouse interior, faint wooden creaks, distant street outside, no voices",
  courtyard: "apartment block courtyard in Tashkent, distant children far away, birds, light breeze, no speech",
  street: "evening city avenue, cars passing, distant horns, no voices",
  car: "inside a parked car, muffled city traffic outside, soft engine idle",
  workshop: "car repair garage, distant tools, metal clinks, compressor hum, no speech",
  office: "quiet modern office, air conditioner hum, distant keyboard clicks, no speech",
  bank: "bank branch hall, soft ventilation, distant footsteps, quiet murmur without words",
  home: "quiet apartment room, clock ticking, distant city, no speech",
  bazaar: "busy bazaar background, rustling bags, distant crowd without clear words",
  cafe: "coffee shop, espresso machine hiss, cups clinking, soft background murmur without words",
  stadium: "distant stadium crowd roar, open air",
  hospital: "hospital corridor hum, distant beeps, footsteps",
};
export const AMBIENCE_TAGS = Object.keys(AMBIENCE);

/** Object sounds the viewer sees happen → generation prompt. */
export const SFX: Record<string, string> = {
  tea_pour: "green tea poured from a ceramic teapot into a small bowl",
  ceramic_tap: "ceramic tea bowl lightly tapped on a wooden table",
  ceramic_set_down: "ceramic bowl set down on a wooden table",
  fabric_slide: "heavy cloth robe sliding",
  footsteps: "a few calm footsteps on stone",
  door_open: "a wooden door opening with a creak",
  car_door: "a car door closing with a solid thud",
  engine_start: "a car engine starting and idling",
  keys_jingle: "a bunch of car keys jingling",
  phone_buzz: "a smartphone vibrating on a table",
  cash_register: "a shop cash register drawer opening",
  paper_rustle: "papers rustling as a folder is opened",
  wrench_clank: "a metal wrench put down on a steel workbench",
};
export const SFX_TAGS = Object.keys(SFX);

const EXT = [".wav", ".mp3", ".ogg", ".flac"];

export const libraryDir = (root = process.cwd()): string => path.join(root, "sound", "library");

/** File of a library sound ("ambience_street", "tea_pour"), if present. */
export function libraryFile(name: string, dir = libraryDir()): string | undefined {
  for (const e of EXT) {
    const f = path.join(dir, `${name}${e}`);
    if (fs.existsSync(f)) return f;
  }
  return undefined;
}

/** A place's room tone from its words when the writer named none. */
export function ambienceFromWords(text: string): string | undefined {
  const t = text.toLowerCase();
  if (/chaikhana|teahouse|choyxona|чайхан/.test(t)) return "chaikhana";
  if (/\bcar\b|inside a car|mashina|машин/.test(t) && !/repair|garage|workshop/.test(t)) return "car";
  if (/garage|workshop|repair|servis|автосервис/.test(t)) return "workshop";
  if (/bank|банк/.test(t)) return "bank";
  if (/office|офис/.test(t)) return "office";
  if (/coffee|cafe|кофе/.test(t)) return "cafe";
  if (/bazaar|market|bozor|базар|рын/.test(t)) return "bazaar";
  if (/courtyard|yard|hovli|двор|mahalla/.test(t)) return "courtyard";
  if (/street|avenue|road|ko'cha|улиц|проспект/.test(t)) return "street";
  if (/stadium|стадион/.test(t)) return "stadium";
  if (/hospital|clinic|больниц/.test(t)) return "hospital";
  if (/home|flat|apartment|kitchen|room|kvartira|квартир|кухн/.test(t)) return "home";
  return undefined;
}

/** Library names a board needs that sound/library does not hold yet. */
export function missingSounds(scenes: Array<{ ambience?: string; sfx?: string[] }>, dir = libraryDir()): string[] {
  const names = [...new Set([...scenes.map((s) => s.ambience && `ambience_${s.ambience}`), ...scenes.flatMap((s) => s.sfx ?? [])].filter(Boolean) as string[])];
  return names.filter((n) => !libraryFile(n, dir));
}
