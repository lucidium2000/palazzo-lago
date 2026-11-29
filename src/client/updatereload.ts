/**
 * A page left open across an update asks for the old build's code chunks, which are gone after
 * the deploy ("Failed to fetch dynamically imported module"). Reload to the new build: at most once
 * a minute, so a real network outage can't loop. True if it's reloading.
 */
export function reloadForUpdate(): boolean {
  try {
    const last = Number(sessionStorage.getItem('palazzo-lago.updateReload') ?? 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem('palazzo-lago.updateReload', String(Date.now()));
  } catch {
    /* storage blocked: still reload */
  }
  location.reload();
  return true;
}

/** Is this error the browser failing to load one of the game's own code chunks? */
export function isStaleChunk(e: unknown): boolean {
  const m = String((e as Error)?.message ?? e);
  return /dynamically imported module|Importing a module script failed|error loading dynamically/i.test(m);
}
