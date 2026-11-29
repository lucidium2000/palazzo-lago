import type { Session } from './session';

/** The part of the suite this shares (suiteperks.ts). */
export interface SharedSpeaker {
  readonly playing: number;
  onTrack: ((track: number) => void) | null;
  play(track: number, quiet?: boolean): void;
}

/**
 * The suite's speaker is one speaker for the whole room: a friend touching it
 * changes the track for everyone (`spk`), and whoever walks in late hears
 * what's on (the host tells them, once they can hear the host).
 */
export class SuiteSync {
  private welcomed = new Set<string>();

  constructor(
    private session: Session,
    private speaker: SharedSpeaker,
    /** Are you in the suite (a friend's touch shows a toast only there)? */
    private here: () => boolean = () => true,
  ) {
    speaker.onTrack = (t) => session.emit('spk', { t });
    session.on('spk', (_f, d) => {
      if (Array.isArray(d.to) && !d.to.includes(session.selfId)) return;
      speaker.play(Math.round(Number(d.t)), !this.here());
    });
  }

  /** Host: whoever just arrived hears what's on (every frame or so is fine). */
  update() {
    const s = this.session;
    if (!s.host) return;
    const fresh = s.friendList().filter((f) => !this.welcomed.has(f.id) && s.hears(f.id));
    if (!fresh.length) return;
    for (const f of fresh) this.welcomed.add(f.id);
    if (this.speaker.playing >= 0) s.emit('spk', { t: this.speaker.playing, to: fresh.map((f) => f.id) });
  }

  dispose() {
    this.speaker.onTrack = null;
  }
}
