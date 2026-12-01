/**
 * One voice per person. Nobody can say two things at once: every line a
 * person says goes through their own mouth here (voices.ts talk keys it by the
 * speaker), so a new line cuts off the one they were saying (a very short fade,
 * no click) and drops anything they still had queued (a follow-up line waiting
 * on a timer from an older moment). Being interrupted (you start talking to
 * them: attention.ts) hushes them the same way.
 *
 * Pure bookkeeping, no audio: voices.ts hands it a `stop` for each playing
 * line. Unit tested in tests/mouths.test.ts.
 */

/** How long a cut-off line takes to fade out (s): short enough to feel instant, long enough not to click. */
export const MOUTH_FADE = 0.08;

/** A line someone is saying (or about to: its clip still loading). */
export interface MouthLine {
  /** Stop it, fading out over `fade` seconds. */
  stop(fade: number): void;
}

export interface MouthClock {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const realClock: MouthClock = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export class Mouths<K extends object = object> {
  private lines = new Map<K, MouthLine>();
  private pending = new Map<K, Set<unknown>>();
  /** Lines cut off before their end (superseded or interrupted): tests and debugging. */
  cut = 0;
  /** Queued lines dropped before they were said. */
  dropped = 0;

  constructor(private clock: MouthClock = realClock) {}

  /**
   * `who` starts a new line: whatever they were saying stops (a short fade)
   * and their queued lines are dropped. One line per person, always.
   */
  begin(who: K, line: MouthLine, fade = MOUTH_FADE) {
    this.hush(who, fade);
    this.lines.set(who, line);
  }

  /** Their line ended by itself (or was released): it's no longer theirs. */
  end(who: K, line: MouthLine) {
    if (this.lines.get(who) === line) this.lines.delete(who);
  }

  /** Are they saying something (or about to: a queued line)? */
  speaking(who: K): boolean {
    return this.lines.has(who);
  }

  /** How many lines they're saying right now (0 or 1). */
  active(who: K): number {
    return this.lines.has(who) ? 1 : 0;
  }

  /** How many lines they have queued. */
  queued(who: K): number {
    return this.pending.get(who)?.size ?? 0;
  }

  /**
   * They stop talking: the current line fades out over `fade` s and their
   * queued lines are dropped. True if there was anything to stop.
   */
  hush(who: K, fade = MOUTH_FADE): boolean {
    let any = false;
    const q = this.pending.get(who);
    if (q) {
      for (const h of q) this.clock.clear(h);
      this.dropped += q.size;
      any = q.size > 0;
      this.pending.delete(who);
    }
    const l = this.lines.get(who);
    if (l) {
      this.lines.delete(who);
      this.cut++;
      l.stop(fade);
      any = true;
    }
    return any;
  }

  /**
   * A line `who` will say in `seconds` (a follow-up after a pause). Dropped if
   * they start another line, or are hushed, before then. Returns a cancel.
   */
  later(who: K, seconds: number, say: () => void): () => void {
    let set = this.pending.get(who);
    if (!set) this.pending.set(who, (set = new Set()));
    const s = set;
    const h = this.clock.set(
      () => {
        s.delete(h);
        if (!s.size && this.pending.get(who) === s) this.pending.delete(who);
        say();
      },
      Math.max(0, seconds) * 1000,
    );
    s.add(h);
    return () => {
      if (!s.delete(h)) return;
      this.clock.clear(h);
      if (!s.size && this.pending.get(who) === s) this.pending.delete(who);
    };
  }
}
