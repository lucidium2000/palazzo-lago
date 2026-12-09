import type * as THREE from 'three';
import type { BlackjackPlay } from '../blackjackplay';
import type { CrapsTable } from '../craps/table';
import type { SlotRows } from '../decor';
import type { PokerPlay } from '../pokerplay';
import type { RouletteTable } from '../roulette/table';
import { TableAuthority } from './authority';
import { BlackjackSync } from './bjsync';
import { PokerSync } from './pokersync';
import type { Session } from './session';
import { CrapsSync, RouletteSync, type CrapsSyncDeps } from './tablesync';

export interface CasinoNetDeps {
  session: Session;
  roulette: RouletteTable;
  craps: CrapsTable;
  blackjacks: BlackjackPlay[];
  poker: PokerPlay;
  /** The slot banks' regulars spin on the room clock. */
  slotRows?: SlotRows;
  feet(): THREE.Vector3;
  toast?(text: string): void;
  /** Anyone holding chips over the craps layout. */
  crapsPlacing?(): boolean;
  npcThrow?: CrapsSyncDeps['npcThrow'];
  onShooter?: CrapsSyncDeps['onShooter'];
  onRoomCall?: CrapsSyncDeps['onRoomCall'];
}

/**
 * The casino floor's shared games in one place: who runs them
 * (net/authority.ts), the wheel and the dice (net/tablesync.ts), the
 * blackjack and poker tables (net/bjsync.ts, net/pokersync.ts) and the room
 * clock the slot banks' regulars play by. main.ts makes one per room session.
 */
export class CasinoNet {
  readonly auth: TableAuthority;
  readonly roulette: RouletteSync;
  readonly craps: CrapsSync;
  readonly bj: BlackjackSync;
  readonly poker: PokerSync;

  constructor(private d: CasinoNetDeps) {
    const { session } = d;
    this.auth = new TableAuthority(session);
    this.roulette = new RouletteSync({ session, auth: this.auth, table: d.roulette, toast: d.toast });
    this.craps = new CrapsSync({ session, auth: this.auth, table: d.craps, feet: d.feet, placing: d.crapsPlacing, npcThrow: d.npcThrow, onShooter: d.onShooter, onRoomCall: d.onRoomCall, toast: d.toast });
    this.bj = new BlackjackSync(session, this.auth, d.blackjacks);
    this.poker = new PokerSync(session, this.auth, d.poker);
    if (d.slotRows) d.slotRows.roomTime = () => this.auth.clock.now;
    this.auth.onChange((mine, was) => {
      if (was !== null && mine) d.toast?.('Your machine is running the tables now');
    });
  }

  /** Per frame, after the session. */
  update(dt: number) {
    this.auth.update(dt);
    this.roulette.update(dt);
    this.craps.update(dt);
    this.bj.update(dt);
    this.poker.update(dt);
  }

  dispose() {
    this.roulette.dispose();
    this.craps.dispose();
    this.bj.dispose();
    this.poker.dispose();
    this.auth.dispose();
    if (this.d.slotRows) this.d.slotRows.roomTime = null;
  }
}
