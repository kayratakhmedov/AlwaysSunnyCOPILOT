import path from "node:path";

/**
 * Root of the studio's kept libraries: sound/library, cast/references_3d,
 * style/3d. Assets made once land there and every later episode reuses them,
 * so a simulation or a test must point it elsewhere (STUDIO_LIBRARY_ROOT):
 * a fake sound or portrait written here would be played in live episodes.
 */
export function studioLibraryRoot(): string {
  return path.resolve(process.env.STUDIO_LIBRARY_ROOT?.trim() || process.cwd());
}

/**
 * The studio's working data (orders, renders, the WaveSpeed ledger). Read at
 * every use, never captured when a module loads: the simulator once imported
 * the WaveSpeed module before pointing STUDIO_DATA_DIR at its scratch folder,
 * and its fake spend went into the real ledger.
 */
export function studioDataDir(): string {
  return path.resolve(process.env.STUDIO_DATA_DIR?.trim() || path.join(process.cwd(), "data"));
}
