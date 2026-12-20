import * as THREE from 'three';
import { Bankroll, STARTING_BALANCE, type BankrollState } from '../rules/bankroll';
import { DIAMOND_SEVENS, LAGO_FORTUNA, ROYAL_CONSERVATORY } from '../rules/machines';
import { pocketColor, pocketLabel } from '../rules/roulette';
import { CryptoRng } from '../rules/rng';
import { Sound } from './audio';
import { buildCasino, envZoneAt, POSITIONS, registerHall, SLOTS_YAW, type EnvZone } from './casino';
import { preloadChips } from './chips';
import { CrapsTable, FELT_Y, makeCrapsStick, STICK_LEN } from './craps/table';
import { StickHold, STICK_GRIP_AT, stickAim } from './craps/stickgrip';
import { CALL_MENU, CALL_WORDS, callLabel, parseCrapsCall } from '../rules/crapscalls';
import { CALL_TIMING } from './craps/calldesk';
import { CALL_LINES, callAck } from './craps/calllines';
import { DiceCam } from './craps/dicecam';
import { THROWN } from './chiptray';
import { SuitePerks } from './suiteperks';
import { npcsRideTo, strangersIn } from './crewlift';
import { LieTrigger, lieSpot, SUITE_BED } from './bed';
import { corner } from './hudcorner';
import { PostFX } from './post';
import { Drunk } from './drunk';
import { nextDrunkFx } from './buzz';
import { luckHub } from './luckhub';
import { luckFor, luckFromWire, luckPct } from '../rules/luck';
import { Dialogue, voiceArbiter } from './dialogue';
import { AREA_NODES, buildAreas, PROMENADE_NODES, registerAreas } from './areas';
import { ARCADE_SLOTS, mountArcade } from './areas/promenade';
import { onPromenade } from './areas/promenadeplan';
import { arrivalSpot, onEntrance } from './areas/entranceplan';
import { theKeyCard } from './keycard';
import { NpcLifts } from './npclifts';
import { ArrivalGuide, VALET_SPEAKER } from './arrival';
import { drawGoalsCard, GoalsBoard } from './goalscard';
import { SIGNS } from './areas/lobbyplan';
import { onBowling } from './bowling/plan';
import { Boutique, FoodCourt, Wardrobe, WearView } from './promenadelife';
import { ShopMirror } from './shopmirror';
import { PromenadeSound } from './promenadeaudio';
import { DECK, POOL, WATER_Y } from './areas/pool';
import { BeachBalls } from './beachball';
import { Session } from './net/session';
import { MAX_PLAYERS, PLAYER_COLORS, signedMoney, type AreaId } from './net/party';
import { Mirror } from './net/mirror';
import { pickSeat, seatGame, seatsFullMessage } from './net/seats';
import { setupLobby } from './net/lobby';
import { connect, newCode, type Transport } from './net/transport';
import { VrMenu } from './vrmenu';
import { SelfBody } from './selfbody';
import { SwimFX } from './areas/swim';
import { isPointing, OPEN, type FingerPose } from './fingers';
import { FINGER, THUMB, curlFingers, makeMouth, setFingers, setOpen } from './net/embody';
import { bakeStatic } from './merge';
import { resortCuller } from './resortcull';
import { buildBlackjack } from './pit';
import { BlackjackPlay } from './blackjackplay';
import { CasinoNet } from './net/casinonet';
import { buildPokerRoom, RAIL_A, RAIL_B, registerPokerRoom, TABLE_AT as POKER_TABLE_AT } from './pokerroom';
import { PresenceBook, staffGreeter, tableVenue } from './presence';
import { PokerPlay } from './pokerplay';
import { SlotRows } from './decor';
import { money, type GameContext } from './game';
import { Hands, nearestFreeHand, type Grabbable, type Hand } from './hands';
import { Hud, type NavItem } from './hud';
import { Interaction } from './interaction';
import { Drink, Lounge } from './lounge';
import { WaiterTrays } from './waitertray';
import { Napkins } from './napkins';
import { MouthPlay } from './mouthplay';
import { showVersion } from './version';
import { holdSong, introProgress, introSong } from './intro';
import { Cutscene } from './cutscene';
import { SPEAKER as OPENING_SPEAKER } from './cutscene/script';
import { SEAT_TOP as OPENING_SEAT_TOP } from './cutscene/limo';
import { replyPrompt } from './replyhud';
import { OnboardView } from './onboardview';
import { BAR as POOL_BAR } from './areas/pool';
import { Crowd, POSE, randomLook, staffLook, type Person } from './people';
import { saveComfort, Player, type Viewpoint } from './player';
import type { FloorSpace } from './xrheight';
import { chooseTier, saveQuality, savedQuality, TIER_NAMES, type TierName } from './quality';
import { FrameGovernor } from './governor';
import { namedLookup } from './named';
import { fitFramebufferScale, ViewportScaler } from './xrperf';
import { WHEEL_CENTER } from './roulette/layout';
import { RouletteTable } from './roulette/table';
import { SlotMachineView } from './slots/machine';
import { PiggyMachineView } from './slots/piggy';
import { SEAT_R, World } from './world';
import { ColliderDebug } from './colliderdebug';
import { assets } from './assets';
import { Crew } from './crew';
import { LiftSync } from './net/liftsync';
import { PoolSync } from './net/poolsync';
import { Night } from './night';
import { LastNight } from './lastnight';
import { GOAL_IDS, GOALS, goalsDone, relaxedNote } from './lastnight/story';
import { BrainClient } from './brain/client';
import { brainMenuLabel, mountBrainSettings } from './brain/ui';
import { gameOver } from './bowling/score';
import { TouchControls } from './touch';
import type { Control } from './hud';
import { CHIP_COLORS, CHIP_DENOMS, chipLabel, type ChipDenom } from './textures';
import { CREW_DAP_LINES, CREW_LINES, CROUPIER_LINES, STAFF, rouletteCall } from './speech';
import { MissionFx } from './missionfx';
import { callSpot } from './areas/liftdispatch';
import { Finale } from './finale';
import { everythingDone, viewSpot } from './finale/plan';
import { Fader } from './net/fade';
import { mouthOf, voices } from './voices';
import { Attention, conversational, MicMeter } from './attention';
import { attend } from './gaze';
import { Faces } from './faces';
import { Throwables } from './throwables';
import { DrinkPhysics } from './drinkphysics';
import { Listener } from './listen';
import { NearListen } from './nearlisten';
import { NearMicDot, nearDebugOverlay } from './nearmic';
import { Watch } from './watch';
import { PhotoCams } from './photocam';
import { elVoice } from './cast';
import type { ReactKind } from './reactlines';
import { DrinkSync } from './net/drinksync';
import { PhotoSync } from './net/photosync';
import { LooseObjects } from './loose';
import { ChipSystem } from './chipsystem';
import { LooseSync } from './net/loosesync';
import { Party } from './party';
import { DJ } from './areas/pool';
import { Boxing } from './net/boxing';
import { NpcSync } from './net/npcsync';
import { MoodSync } from './net/moodsync';
import { bystanders, moodBand, speakers, type MoodEvent } from './mood';
import { MoodBody } from './moodbody';
import { MoodMarks } from './moodmark';
import { ChestMic, micTarget } from './chestmic';
import { thankForDrink } from './givelines';
import { Fights } from './fight/fights';
import { Bodies, friendShove } from './bodies';
import { VisitLatch } from './station';
import { SlapDetector, sampleHands } from './fight/slap';
import { avatarLook } from './net/avatars';
import { Piano } from './piano';
import { Hints, type HintArcade } from './hints';
import { XrLocoInput } from './xrlocoinput';
import { PianoSync } from './net/pianosync';
import { BandSync } from './net/bandsync';
import { BandPlay } from './party/bandplay';
import { CrewSync } from './net/crewsync';
import { SuiteSync } from './net/suitesync';
import { BowlSync } from './net/bowlsync';
import { Stock } from './stock';
import { Thefts } from './theftwatch';
import { setOutDisplays } from './stockdisplays';
import { concertSet, silent } from './party/partytalk';
import { reloadForUpdate } from './updatereload';
import { startVoiceUpgrade } from './upgrade';
import { understand as understandMeaning } from './meaning';
import { bareLine } from './talklines';
import { arcadeFacts, blackjackFacts, bowlFacts, Celebrations, crapsFacts, piggyFacts, piggyJackpotFacts, pokerFacts, rouletteFacts, slotFacts, tierRank } from './celebrate';
import { TOP as BJ_TOP } from './pit';
import { OPEN_SEAT as PK_OPEN_SEAT, PK_TOP } from './pokerroom';
import { Luggage } from './luggage';
import { BagSync } from './net/bagsync';
import { padHint, padShared } from './gamepad';
import { setupGamepad } from './padwire';
import { ChipRail } from './chiprail';
import { crapsPanelControls, handsFingerAim, PalmPanel, pointerControls, tablePointerActive } from './tablepointer';
import { bodySex } from './voiceprofile';
import { setupFirstPerson, type FirstPerson } from './fpwire';

// A page left open across an update asks for the old build's code chunks, which are gone after the
// deploy: load the new build instead (once a minute at most, so a real outage can't loop).
addEventListener('vite:preloadError', (e) => {
  e.preventDefault();
  reloadForUpdate();
});

const SAVE_KEY = 'palazzo-lago.bankroll.v1';

/** How the parts of the resort read on the room's scoreboard. */
const AREA_NAMES: Record<AreaId, string> = { casino: 'casino', pool: 'pool', hotel: 'hotel', suite: 'suite', promenade: 'promenade', entrance: 'front entrance', bowling: 'bowling alley' };

function loadBankroll(): Bankroll {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    // Every game starts with a fresh $2,000 (STARTING_BALANCE); your stats and the daily bonus carry over.
    if (raw) return new Bankroll({ ...(JSON.parse(raw) as BankrollState), balance: STARTING_BALANCE });
  } catch {
    /* private mode or corrupt save: start fresh */
  }
  return new Bankroll();
}

function saveBankroll(b: Bankroll) {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(b.snapshot()));
  } catch {
    /* ignore */
  }
}

async function main() {
  // The quality tier: detected (Quest, other standalone headsets and Android XR glasses, phones, desktop), or picked.
  // The debug handle (tests, the console): there from the start, so a session started early can hang its parts on it.
  (window as unknown as { casino: Record<string, unknown> }).casino ??= {};
  // The opening (cutscene/): the ride in with the boys. While it runs the game holds (no hints, no goals, no welcome).
  let cutscene: Cutscene | null = null;
  const inOpening = () => !!cutscene?.active;
  let onboard: OnboardView = null as unknown as OnboardView;
  /** The tables you bet at (the palm's chip tray works there). */
  const BET_STATION = /^(roulette|craps|bj\d+s\d+|pk\d+)/;
  const tier = await chooseTier();
  const quality = tier.quality;
  const renderer = new THREE.WebGLRenderer({ antialias: quality.antialias, powerPreference: 'high-performance' });
  renderer.setPixelRatio(quality.pixelRatio);
  renderer.setSize(innerWidth, innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.82;
  renderer.shadowMap.enabled = quality.shadows;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local-floor');
  renderer.xr.setFramebufferScaleFactor(quality.xrFramebufferScale);
  renderer.xr.setFoveation(quality.xrFoveation);
  // Dynamic VR resolution (the governor below turns it down when frames are missed).
  const viewportScaler = new ViewportScaler(renderer);
  // We update the XR camera ourselves at the top of each frame, so everything
  // that follows the head (vignette, held drinks, toasts) uses this frame's pose.
  renderer.xr.cameraAutoUpdate = false;
  document.getElementById('app')!.appendChild(renderer.domElement);

  // Photo textures, the HDRI and the people (all CC0). Falls back to procedural art if anything fails.
  // Loading progress: three steps (assets, building the resort, lighting each area). The loading screen
  // (intro.ts) shows the bar, the trip's stage and scene, what's loading, the time and tips.
  showVersion();
  const loadProgress = (k: number, label: string) => introProgress(k, label);
  /** A milestone while the resort is built, and a breath for the loading screen to draw it (a few ms). */
  const buildStep = (k: number, label: string) => {
    loadProgress(k, `Step 2 of 3 · ${label}`);
    return new Promise<void>((r) => setTimeout(r, 0));
  };
  await assets.load(renderer, (k) => loadProgress(k * 0.35, 'Step 1 of 3 · Unpacking the marble, the felt and the guests'));
  loadProgress(0.36, 'Step 2 of 3 · Building the resort');
  await new Promise((r) => setTimeout(r, 30));

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.03, 400);
  const world = new World();
  const player = new Player(camera, renderer, world);
  scene.add(player.rig);
  const interaction = new Interaction(renderer.domElement, camera, renderer, player.rig);
  player.attach(interaction);
  const hands = new Hands(renderer, player.rig, scene);
  hands.onHaptic = (hand, s, ms) => interaction.pulse(hand.ctrl, s, ms);

  await buildStep(0.37, "Pouring the marble floors");
  const casino = buildCasino(scene, renderer, quality);
  registerHall(world, casino);
  registerAreas(world);
  registerPokerRoom(world);
  const sound = new Sound(scene, camera);
  const bankroll = loadBankroll();
  let saveTimer = 0;
  bankroll.onChange(() => {
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => saveBankroll(bankroll), 400);
  });
  const hud = new Hud(bankroll, scene, renderer, interaction);
  voices.init(sound, hud, scene);
  preloadChips();

  const ctx: GameContext = { scene, interaction, sound, bankroll, hud, rng: new CryptoRng(), quality };
  await buildStep(0.4, "Dressing the guests");
  const crowd = new Crowd(scene, quality, world, assets.people);
  // A line's talking hands only move while its words are heard (voices.ts voiced).
  crowd.voiced = (p) => voices.voiced(p);
  // Faces up close: lips that follow the words, blinking, eyes that look at you.
  // (The headliner's face carries further, and her mouth and eyes follow her song: party/stage.ts.)
  const faces = new Faces(crowd.group, {
    radius: 6,
    max: quality.name === 'desktop' ? 10 : 6,
    level: (p) => party.mouthLevel(p) ?? voices.mouthLevel(p),
    // (Talking and laughing mouths only with a sound: voices.ts voiced.)
    voiced: (p) => voices.voiced(p),
    eyes: (p) => party.eyesClosed(p),
    star: () => party.stage.singer,
  });
  // Beyond the casino floor: hotel corridor, elevator lobby, pool deck, Suite 3201.
  // Where the players' roller bags stand (luggage.ts; set once they're made): the lobby's guests keep clear of them.
  const bagSpots = { get: (): { x: number; z: number; r: number }[] => [] };
  await buildStep(0.43, "Building the hotel, the pool deck and the Promenade");
  const areas = buildAreas({ scene, quality, interaction, sound, player, world, hands, dom: renderer.domElement, toast: (t) => hud.toast(t, 'info'), bags: () => bagSpots.get() });
  // The front desk hands you your key card (lobbydesk.ts): into your nearest free hand in VR (close it to hold
  // the card; open it again and it's pocketed), else it goes into your pocket (the key on screen).
  {
    const fwd = new THREE.Vector3(),
      camQ = new THREE.Quaternion();
    areas.entrance.cardReceiver = {
      target(from, out) {
        if (player.inXR) {
          // (Never the hand on your bag's handle: the card goes to the free one.)
          const h = nearestFreeHand(hands.hands, from, (x) => hands.reach(x));
          if (h) {
            out.copy(hands.reach(h));
            return;
          }
        }
        // (Desktop and phone: just in front of you, low and to the right, on its way into your pocket.)
        camera.getWorldPosition(out);
        out.add(fwd.set(0.08, -0.2, -0.4).applyQuaternion(camera.getWorldQuaternion(camQ)));
      },
      take(card) {
        if (!player.inXR) return false;
        const at = card.getWorldPosition(new THREE.Vector3());
        const near = nearestFreeHand(hands.hands, at, (x) => hands.reach(x));
        if (!near) return false;
        const grab: Grabbable = {
          at: () => card.getWorldPosition(new THREE.Vector3()),
          radius: 0.1,
          pinch: true,
          grab: () => card,
          // Let go of: into your pocket (it's already your key card).
          release: () => card.removeFromParent(),
        };
        if (!hands.give(card, grab, near.ctrl.userData.handedness as 'left' | 'right' | undefined)) return false;
        card.rotation.set(0, 0.3, 0);
        return true;
      },
    };
  }

  // --- Games -------------------------------------------------------------------
  await buildStep(0.465, "Spinning up roulette and craps");
  const roulette = new RouletteTable(ctx, POSITIONS.roulette);
  world.addLocalBox(roulette.group, -0.28, -0.02, 2.95, 1.15, 'table');
  world.addLocalBox(roulette.group, WHEEL_CENTER.x - 0.62, -0.25, 0.3, 0.3, 'table');
  // Its stools are seats: walk onto one and you sit (see world.addSeat).
  for (const x of [-0.75, 0.95]) world.addLocalSeat(roulette.group, x, 0.98, SEAT_R, 0.72, Math.PI, 'table stool');
  const themes = [
    { body: 0x7a0c14, accent: 0xff3a3a, screenBg: ['#2a0608', '#0c0203'] as [string, string], reelBg: ['#fffaf0', '#c9bfa8'] as [string, string] },
    { body: 0x0f2a5a, accent: 0x4ab0ff, screenBg: ['#0d2a52', '#050c1c'] as [string, string], reelBg: ['#13305e', '#0a1630'] as [string, string] },
    { body: 0x0c3d2a, accent: 0x5aff9a, screenBg: ['#0c3a26', '#03120a'] as [string, string], reelBg: ['#12442c', '#08200f'] as [string, string] },
  ];
  const machines = [DIAMOND_SEVENS, LAGO_FORTUNA, ROYAL_CONSERVATORY].map((m, i) => {
    const off = (i - 1) * 0.95;
    const yaw = SLOTS_YAW - off * 0.22;
    const right = new THREE.Vector3(Math.cos(SLOTS_YAW), 0, -Math.sin(SLOTS_YAW));
    const fwd = new THREE.Vector3(Math.sin(SLOTS_YAW), 0, Math.cos(SLOTS_YAW));
    const pos = POSITIONS.slots.clone().addScaledVector(right, off).addScaledVector(fwd, -Math.abs(off) * 0.12);
    const view = new SlotMachineView(ctx, m, pos, yaw, themes[i]);
    world.addLocalBox(view.group, 0, 0.0, 0.76, 0.72, 'slot machine');
    world.addLocalSeat(view.group, 0, 0.78, SEAT_R, 0.7, Math.PI, 'slot stool');
    return view;
  });
  // Porkbelly Payday: a premium cabinet at the end of the slot bank.
  const piggy = (() => {
    const off = 1.95;
    const right = new THREE.Vector3(Math.cos(SLOTS_YAW), 0, -Math.sin(SLOTS_YAW));
    const fwd = new THREE.Vector3(Math.sin(SLOTS_YAW), 0, Math.cos(SLOTS_YAW));
    const pos = POSITIONS.slots.clone().addScaledVector(right, off).addScaledVector(fwd, -off * 0.12);
    const view = new PiggyMachineView(ctx, pos, SLOTS_YAW - off * 0.22);
    world.addLocalBox(view.group, 0, 0.0, 0.86, 0.72, 'slot machine');
    world.addLocalSeat(view.group, 0, 0.86, SEAT_R, 0.7, Math.PI, 'slot stool');
    return view;
  })();
  const craps = new CrapsTable(ctx, POSITIONS.craps);
  world.addLocalBox(craps.group, 0, 0, 3.75, 1.7, 'table');

  /**
   * Where you are (presence.ts): each game table and bar is a place you walk up to and away from,
   * measured from its edge to where your body stands (not your leaning head). Its staff greet you
   * once when you arrive, and again only after you've really been away (main loop feeds it).
   */
  const presence = new PresenceBook();
  /** A table's footprint (as world.addLocalBox has it) as a place. */
  const tablePlace = (key: string, obj: THREE.Object3D, cx: number, cz: number, w: number, d: number) => {
    obj.updateWorldMatrix(true, false);
    const p = new THREE.Vector3(cx, 0, cz).applyMatrix4(obj.matrixWorld);
    const yaw = new THREE.Euler().setFromQuaternion(obj.getWorldQuaternion(new THREE.Quaternion()), 'YXZ').y;
    return presence.add({ ...tableVenue(key, p.x, p.z, w, d, yaw), area: 'casino' });
  };
  tablePlace('roulette', roulette.group, -0.28, -0.02, 2.95, 1.15);
  tablePlace('craps', craps.group, 0, 0, 3.75, 1.7);
  presence.add({ ...tableVenue('poker', POKER_TABLE_AT.x, POKER_TABLE_AT.z, RAIL_B * 2 - 0.12, RAIL_A * 2 - 0.5, 0, 1.1), area: 'casino' });

  // --- Places and people -------------------------------------------------------------
  // Throwing physics (glasses fly, land, break); your own body and hands are never a landing spot.
  const throwables = new Throwables({
    scene,
    world,
    sound,
    camera,
    isSelf: (o) => {
      for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p.userData.noLand) return true;
      return false;
    },
  });
  const lounge = new Lounge({ ...ctx, crowd, hands, player, world, throwables, presence });
  // Drinks obey physics: pour them, crash them together, splash people.
  const drinkPhysics = new DrinkPhysics({
    scene,
    camera,
    lounge,
    throwables,
    hands,
    crowd,
    sound,
    world,
    inXR: () => player.inXR,
    douse: (p, c) => drinkSync?.douse(p, c) ?? false,
    react: (p, kind) => {
      reactTo(p, kind);
      fights.provoke(p, kind === 'doused' ? 'doused' : 'hit');
    },
  });
  // Loose things to pick up and throw: chips, dice, bottles, fruit, napkins, menus, ashtrays, buckets.
  const hitBy = new WeakMap<object, Person>();
  // Napkins wipe up spills, your face, and (gently) the person you soaked.
  let napkins: Napkins | null = null;
  // Fingers, hands, food and drinks in people's mouths (mouthplay.ts): made on first use (everything it needs exists by then).
  let mouthPlay: MouthPlay | null = null;
  const mouths = (): MouthPlay =>
    (mouthPlay ??= new MouthPlay({
      hands, crowd, faces, loose, dialogue, sound, hud,
      inXR: () => player.inXR,
      feet: () => player.feet(),
      moodOf: (p) => moodOf(p),
      moodEvent: (p, ev) => moodEvent(p, ev),
      crewName: (p) => crew.buddies.find((b) => b.person === p)?.name ?? null,
      friends: () => session?.friendList() ?? [],
      spill: (at, c) => throwables.spill(at.setY(world.groundAt(at.x, at.z)), c, 0.04),
    }));
  // Debugging and the headless check: casino.mouth.poke(person, 'finger'), .log, .stats.
  Object.defineProperty((window as unknown as { casino: Record<string, unknown> }).casino, 'mouth', { get: mouths, configurable: true });
  // Your chips end to end (the wallet tray, the fingertip chip, the books): made once the tables exist.
  let chips: ChipSystem | null = null;
  const loose = new LooseObjects({ scene, camera, world, sound, hands, interaction, hud, player, lounge, throwables, drinkPhysics, roulette: roulette.group, craps: craps.group,
    // A chip set down on a betting spot plays, like cash on a real table (yours from the wallet, or one you found).
    onChipRest: (value, at, id) => chips?.chipRest(value, at, id) ?? false,
    // Let go over your wallet tray, your wrist or your rail: back into your wallet.
    absorbChip: (value, at, id) => chips?.absorbChip(value, at, id) ?? false,
    onChipGone: (id) => chips?.chipGone(id),
    isMine: (id) => !!chips?.ledger.loose.has(id),
    tapChip: (id) => chips?.tapChip(id) ?? false,
  });
  await buildStep(0.485, "Tuning the slot machines");
  const slotRows = new SlotRows(ctx, crowd, world);
  // The suite's speaker and minibar, and music in the lift cars.
  // Suite 3201's bed: walk onto it (or select it) and you lie down; walk (or select it again) and you get up.
  const lieTrigger = new LieTrigger();
  let lieFor: () => { hips: THREE.Vector3; yaw: number; top: number } | null = () => null;
  {
    const B = SUITE_BED;
    const xs = B.pillows.map((p) => p.head.x);
    const bedProxy = new THREE.Mesh(new THREE.BoxGeometry(Math.max(...xs) - Math.min(...xs) + 1.0, 0.3, 2.1), new THREE.MeshBasicMaterial({ visible: false }));
    bedProxy.position.set((Math.max(...xs) + Math.min(...xs)) / 2, B.top + 0.05, B.pillows[0].head.z - 0.95);
    bedProxy.name = 'suite-bed';
    scene.add(bedProxy);
    interaction.register({
      object: bedProxy,
      label: () => (player.lying ? 'Get up' : 'Lie down'),
      // (From beside the bed, not from across the room.)
      enabled: () => !!player.lying || player.feet().distanceTo(bedProxy.position.clone().setY(player.feet().y)) < 2.6,
      onSelect: (e) => {
        if (player.lying) player.getUp();
        else player.lieDown(lieSpot(B, e.hit.point));
      },
    });
    /** Lying on the bed: where your body lies (selfbody.ts). */
    lieFor = () => (player.lying ? { hips: new THREE.Vector3(player.lying.hips.x, player.floorY + player.lying.hipY, player.lying.hips.z), yaw: player.lying.yaw, top: player.floorY + player.lying.top } : null);
    player.onLie = (spot) => {
      if (spot) hud.toast(player.inXR ? 'Lying down · walk, or select the bed, to get up' : 'Lying down · walk (W) to get up', 'info');
    };
  }
  const suitePerks = new SuitePerks({ scene, sound, hud, interaction, lounge, feet: () => player.feet(), inLift: (x, z) => areas.elevators.inCab(x, z) });

  // Walking routes through the open floor; edges are found automatically.
  crowd.setGraph([
    ...AREA_NODES,
    [0, 12], [-4.5, 11.8], [4.5, 11.8], [0, 8.6], [-3.6, 7.6], [3.6, 7.6],
    [6.6, 2], [4.8, -2.8], [0, -4.6], [-4.8, -2.8], [-6.6, 2], [-4.4, 7.0], [4.4, 7.0],
    [-11, -2.5], [-11.2, 4.5], [-4.5, -10.5], [-10.5, -11], [3.8, -11.2], [0, -12.4],
    [9.2, -6.5], [9.4, -11.5], [9.4, -1.8], [14.6, -11.5], [14.6, -6], [14.6, -1.2],
    [10.5, 10.5], [14.5, 10], [12.5, 1.2], [-10.1, 9.8], [-13.3, 9.0], [-9, 12.4],
    [0, -15.6], [-5.5, -16], [5.5, -16], [-8.5, -15.2], [8.5, -15.2],
    // The Promenade (a floor of its own: its nodes only join each other).
    ...PROMENADE_NODES,
  ]);

  // Guests chatting round the rotunda fountain, first, so the middle of the floor is never empty.
  crowd.addGroup(2.7, -0.2, 3, { drinks: 0.7 });
  crowd.addGroup(-2.5, 4.3, 2, { drinks: 0.5 });
  // Croupier and the regulars around the roulette table.
  const spots = roulette.spots();
  const croupier = crowd.add('croupier', staffLook('dealer'), spots.croupier.pos, spots.croupier.yaw);
  const light = quality.name === 'quest2' || quality.name === 'mobile';
  for (const w of light ? spots.watchers.slice(0, 2) : spots.watchers) {
    const p = crowd.add(w.seated ? 'patron' : 'watch', randomLook(), w.pos, w.yaw);
    if (p && w.seated) p.seatY = 0.68;
  }
  const near = (p: THREE.Vector3, r: number) => player.feet().distanceTo(p) < r;

  // Craps crew: boxman and two base dealers across the table, the stickman on
  // the players' side, and a few regulars at the rail.
  const cs = craps.spots();
  const stickman = crowd.add('croupier', staffLook('dealer'), cs.stickman.pos, cs.stickman.yaw);
  const crapsDealers = [cs.boxman, ...cs.dealers].map((d) => crowd.add('croupier', staffLook('dealer'), d.pos, d.yaw));
  // The stickman works with a real stick, gripped in his fist (craps/stickgrip.ts): held out over the felt,
  // it sweeps in to the dice on each roll.
  if (stickman) {
    const stick = makeCrapsStick();
    const hold = new StickHold(stick, STICK_LEN - STICK_GRIP_AT);
    const aim = new THREE.Vector3(),
      grip = new THREE.Vector3(),
      toward = new THREE.Vector3(),
      pole = new THREE.Vector3();
    (window as unknown as { casino: Record<string, unknown> }).casino.stickHold = hold;
    stickman.onPose = (p) => {
      const rig = p.rig;
      if (!rig) {
        hold.drop();
        return;
      }
      const fx = Math.sin(p.yaw),
        fz = Math.cos(p.yaw);
      // His right (the character faces +z with his right to -x at yaw 0).
      const rx = -fz,
        rz = fx;
      // Out over the rail at rest; further in (and a little lower) as he rakes the dice on a roll.
      const act = p.action > 0 && p.actionKind === 'reach' ? Math.sin(Math.min(1, p.action) * Math.PI) : 0;
      grip.set(p.pos.x + fx * (0.28 + act * 0.1) + rx * 0.1, p.pos.y + 1.06 - act * 0.05, p.pos.z + fz * (0.28 + act * 0.1) + rz * 0.1);
      // The hook toward the middle of the layout, just above the felt.
      craps.group.localToWorld(toward.set(0.05, 0, 0.1 - act * 0.3));
      stickAim(grip, toward, craps.group.position.y + FELT_Y + 0.055, STICK_LEN - STICK_GRIP_AT, aim);
      // Elbow down, out to his right and a little behind.
      const up = rig.bones.UpperArmR;
      if (up) up.getWorldPosition(pole);
      else pole.copy(p.pos).setY(p.pos.y + 1.4);
      pole.set(pole.x + rx * 0.35 - fx * 0.3, pole.y - 0.6, pole.z + rz * 0.35 - fz * 0.3);
      if (!hold.pose(rig as never, grip, aim, pole)) hold.drop();
    };
  }
  // (The first few take their turn with the dice in a shared room: net/tablesync.ts.)
  const crapsRegulars = (light ? cs.players.slice(0, 3) : cs.players).map((w) => crowd.add('watch', randomLook(), w.pos, w.yaw));
  // Blackjack tables in the pit, each with a dealer and a few players.
  const blackjacks: BlackjackPlay[] = [];
  /** Their tables (where a win's celebration goes). */
  const bjTables: THREE.Object3D[] = [];
  /** Free stools at the blackjack tables: sit down (or walk onto one) and play. */
  const bjSeats: { table: number; k: number; vp: Viewpoint }[] = [];
  let casinoNet: CasinoNet | null = null;
  for (const spec of [
    { x: -11.1, z: -4.4, yaw: 0, felt: '#1d5a3a', min: 25, max: 5000 },
    { x: -3.95, z: -4.4, yaw: 0, felt: '#123f6a', min: 100, max: 10000 },
  ]) {
    const t = buildBlackjack(quality, spec);
    scene.add(t.group);
    bakeStatic(t.group, { shadows: quality.shadows });
    world.addLocalBox(t.group, 0, 0.37, 2.3, 1.36, 'table');
    tablePlace(`bj${blackjacks.length}`, t.group, 0, 0.37, 2.3, 1.36);
    for (const st of t.seats) world.addSeat(st.pos.x, st.pos.z, SEAT_R, 0.745, st.yaw, 'table stool');
    const dealer = crowd.add('croupier', staffLook('dealerF'), t.dealer.pos, t.dealer.yaw);
    const players: { seat: number; person: Person | null }[] = [];
    for (const k of quality.name === 'quest2' || quality.name === 'mobile' ? [1, 4] : [0, 2, 3, 5]) {
      const st = t.seats[k];
      const p = crowd.add('patron', randomLook(), st.pos, st.yaw);
      if (p) p.seatY = 0.72;
      players.push({ seat: k, person: p ?? null });
    }
    // The dealer deals real hands to them while you're nearby.
    const index = blackjacks.length;
    const bj = new BlackjackPlay(
      {
        sound,
        bankroll,
        toast: (text, kind) => hud.toast(text, kind ?? 'info'),
        haptic: (side, s, ms) => buzz(side, s, ms),
        interaction,
        name: () => me.name,
        leave: () => {
          // Up off the stool and a step back from the table (a screen's Stand alone leaves you at it).
          const vp = bjSeats.find((x) => x.table === index && x.k === bj.mySeat)?.vp;
          player.stand();
          if (vp) player.place({ ...vp, id: 'bjleave', position: vp.position.clone().add(new THREE.Vector3(Math.sin(vp.yaw), 0, Math.cos(vp.yaw)).multiplyScalar(1.3)), eye: 1.65, pitch: -0.2, portrait: undefined });
        },
        onResult: (staked, returned, natural) => {
          if (session && returned >= Math.max(staked * 2.5, 250)) session.bigWin('blackjack', returned);
          lastNight.event({ kind: 'result', game: 'blackjack', staked, returned });
          // Your win at this table: the tiered celebration (a paid natural goes big).
          celebrations.report(blackjackFacts(staked, returned, !!natural), t.group.localToWorld(new THREE.Vector3(0, BJ_TOP, 0.15)));
        },
      },
      t,
      dealer ?? null,
      players,
      spec.min,
      spec.max,
      index,
    );
    blackjacks.push(bj);
    bjTables.push(t.group);
    for (const k of bj.freeSeats) {
      const st = t.seats[k];
      const tableAt = new THREE.Vector3(spec.x, 0, spec.z);
      bjSeats.push({
        table: index,
        k,
        vp: {
          id: `bj${index}s${k}`,
          label: 'Blackjack',
          position: st.pos.clone(),
          yaw: st.yaw + Math.PI,
          pitch: -0.72,
          eye: 1.42,
          back: 0.05,
          portrait: { at: st.pos.clone().lerp(tableAt, 0.12), yaw: st.yaw + Math.PI, back: 0.35, eye: 2.15, pitch: -0.95 },
        },
      });
    }
  }
  // The poker room: a private card salon through the doorway in the west wall,
  // a dealer and six regulars at the Hold'em table (they give up a chair for you).
  await buildStep(0.5, "Shuffling the poker room's decks");
  const pokerRoom = buildPokerRoom(quality);
  scene.add(pokerRoom.shell);
  pokerRoom.interior.name = 'pokerroom';
  scene.add(pokerRoom.interior);
  bakeStatic(pokerRoom.shell, { shadows: quality.shadows });
  bakeStatic(pokerRoom.interior, { shadows: quality.shadows });
  const pokerDealer = crowd.add('croupier', staffLook('dealerF'), pokerRoom.dealer.pos, pokerRoom.dealer.yaw);
  // One chair (the near side, facing the dealer, the first you reach from the door) is kept open for you:
  // no regular sits there, so the poker mission can always be played (pokerplay.ts regular).
  const pokerGuests = pokerRoom.seats.map((s, k) => {
    if (k === PK_OPEN_SEAT) return { person: null, female: false, open: true };
    const look = randomLook();
    const p = crowd.add('patron', look, s.pos, s.yaw);
    if (p) {
      p.seatY = 0.62;
      // The card game seats and stands them itself (they give up a chair for you).
      p.keepSeat = true;
    }
    return { person: p ?? null, female: look.dress };
  });
  const poker = new PokerPlay(
    {
      sound,
      bankroll,
      rng: ctx.rng,
      toast: (text, kind) => hud.toast(text, kind ?? 'info'),
      say: (text) => hud.say('Dealer', text),
      haptic: (side, s, ms) => buzz(side, s, ms),
      name: () => me.name,
      head: () => camera.getWorldPosition(new THREE.Vector3()),
      velocity: (h) => hands.velocity(h),
      onResult: (staked, returned) => {
        if (session && returned >= Math.max(staked * 3, 500)) session.bigWin('poker', returned);
        celebrations.report(pokerFacts(staked, returned), pokerRoom.table.getWorldPosition(new THREE.Vector3()).setY(PK_TOP));
        // The Last Night: a pot won, or a hand played out to the showdown.
        const seat = poker.mySeat !== null ? poker.view.seats.get(poker.mySeat) : undefined;
        lastNight.event({ kind: 'result', game: 'poker', staked, returned, showdown: !!seat?.shown && !seat.folded });
      },
      leave: () => {
        player.stand();
        player.place(pokerView);
      },
    },
    pokerRoom,
    pokerDealer ?? null,
    pokerGuests,
  );
  /** Chairs at the poker table: sit down (or walk onto one) and play. */
  const pkSeats: { k: number; vp: Viewpoint }[] = pokerRoom.seats.map((st, k) => ({
    k,
    vp: {
      id: `pk${k}`,
      label: 'Poker',
      position: st.pos.clone(),
      yaw: st.yaw + Math.PI,
      pitch: -0.66,
      eye: 1.36,
      back: -0.12,
      portrait: { at: st.pos.clone().lerp(pokerRoom.table.position, 0.1), yaw: st.yaw + Math.PI, back: 0.4, eye: 1.95, pitch: -0.9 },
    },
  }));
  const pokerView: Viewpoint = { id: 'poker', label: 'Poker Room', position: new THREE.Vector3(-19.4, 0, 1.7), yaw: Math.atan2(2.9, 1.7), pitch: -0.2, eye: 1.65 };
  let crapsBetsTimer = 0;
  const stickSays = (text: string) => {
    const dur = voices.talk({ who: 'Stickman', text, voice: elVoice('stickman'), alt: STAFF.stickman, at: stickman ? mouthOf(stickman) : null, priority: true, group: 'stickman', fallback: { pitch: 1.05, rate: 1.05, voice: 1 } });
    if (stickman) crowd.speak(stickman, dur);
  };
  craps.onRoll = () => {
    if (stickman) {
      stickman.actionKind = 'reach';
      stickman.action = 1.0;
    }
    if (near(craps.group.position, 4)) crew.react('spin', { chance: 0.5 });
  };
  // The dice close-up (craps/dicecam.ts): the dice as they landed, the total and the call, for a few seconds.
  const diceCam = new DiceCam({ scene });
  craps.onResult = (r) => {
    if (near(craps.group.position, 7)) stickSays(r.call);
    diceCam.show(r, craps, { feet: player.feet(), head: camera.getWorldPosition(new THREE.Vector3()), xr: player.inXR, atTable: hud.station === 'craps' });
    for (const d of crapsDealers) {
      if (d && r.results.length) {
        d.actionKind = 'reach';
        d.action = 1.6;
      }
    }
    const facts = crapsFacts(r);
    const { staked, returned } = facts;
    night.result('craps', staked, returned, craps.group.position);
    // A bet of yours won (pass line, a point made, the field, …): the Last Night's craps win (and toward the $300).
    const profit = r.results.reduce((s, x) => s + (x.outcome === 'win' ? x.won : 0), 0);
    if (r.results.length) lastNight.event({ kind: 'result', game: 'craps', staked, returned, profit });
    if (profit > 0) brain.context.happened('the player just won at craps', crowd.now);
    // Your win: the tiered celebration (a point made pays medium, the hard way big). Its crowd replaces the table's.
    const tier = celebrations.report(facts, craps.group.localToWorld(new THREE.Vector3(0, FELT_Y, 0)));
    if (tierRank(tier) >= 2) {
      /* the celebration has the crowd */
    } else if (r.pointMade || (r.comeOut && (r.total === 7 || r.total === 11))) {
      crowd.react(craps.group.position, 4, 'cheer');
      sound.play('cheer', craps.group, { volume: r.pointMade ? 0.9 : 0.5 });
    } else if (r.sevenOut) {
      crowd.react(craps.group.position, 4, 'gasp');
      sound.play('gasp', craps.group, { volume: 0.6 });
    }
    crapsBetsTimer = r.sevenOut ? 5.5 : 0;
    // A new shooter: the dice are offered (and announced) again, by the game's rules.
    if (r.sevenOut) visit.again('dice');
  };
  let placeBetsTimer = 0;
  // No SPIN button: the croupier watches the layout, calls "No more bets" when you're ready, then spins.
  let rouletteCalledAt = -99;
  roulette.onCall = () => {
    rouletteCalledAt = performance.now() / 1000;
    if (croupier) {
      croupier.actionKind = 'reach';
      croupier.action = 0.8;
    }
    if (near(roulette.group.position, 5)) croupierSays(CROUPIER_LINES.noMore);
  };
  // Shared room: your friends' layouts and hands count too (the host's croupier decides for everyone).
  roulette.others = () => mirror?.rouletteOthers() ?? null;
  roulette.placing = () => (hud.station === 'roulette' && ((chips?.tray.carried ?? 0) > 0 || roulette.rail.held > 0)) || !!mirror?.rouletteOthers().placing;
  roulette.onSpin = () => {
    if (croupier) {
      croupier.actionKind = 'reach';
      croupier.action = 1.2;
    }
    // Said already as he called it (a spin with no call before it, e.g. catching up in a shared room, still gets the line).
    if (near(roulette.group.position, 5) && performance.now() / 1000 - rouletteCalledAt > 6) croupierSays(CROUPIER_LINES.noMore);
    if (near(roulette.group.position, 4)) crew.react('spin', { chance: 0.35 });
  };
  // Your bets as the ball went in (settling clears them): a straight-up win is the Last Night's roulette moment.
  let spinBets = new Map<string, number>();
  {
    const onSpin = roulette.onSpin;
    roulette.onSpin = () => {
      spinBets = new Map(roulette.game.bets as Map<string, number>);
      onSpin?.();
    };
  }
  roulette.onResult = (pocket, staked, returned) => {
    const straight = staked > 0 && returned > 0 && spinBets.has(`straight:${pocketLabel(pocket)}`);
    if (staked > 0 && returned > staked) brain.context.happened('the player just won at roulette', crowd.now);
    // The Last Night's roulette moment: a spin won (or a number hit).
    if (staked > 0) lastNight.event({ kind: 'result', game: 'roulette', staked, returned, straight });
    const call = rouletteCall(pocketLabel(pocket), pocketColor(pocket));
    if (near(roulette.group.position, 6)) croupierSays(call);
    night.result('roulette', staked, returned, roulette.group.position);
    // Your win: the tiered celebration (a straight-up number goes big). Less than even money back: just a quiet chime.
    const tier = celebrations.report(rouletteFacts(staked, returned, spinBets, pocketLabel(pocket)), roulette.group.localToWorld(new THREE.Vector3(0.15, 0.8, -0.05)));
    if (tier === 'none' && returned > 0) sound.play('winSmall', roulette.group, { volume: 0.3 });
    if (returned === 0 && staked >= 100) {
      crowd.react(roulette.group.position, 3.5, 'gasp');
      sound.play('gasp', roulette.group, { volume: 0.6 });
    }
    placeBetsTimer = 4.5;
  };

  // Waiters with trays of champagne.
  const waiters: Person[] = [];
  let lastOffer = -60;
  for (let i = 0; i < 2; i++) {
    const w = crowd.add('waiter', staffLook('waiter'), crowd.randomNode((x) => !onPromenade(x)));
    if (!w) continue;
    waiters.push(w);
    const proxy = new THREE.Mesh(new THREE.BoxGeometry(0.6, 2, 0.6), new THREE.MeshBasicMaterial({ visible: false }));
    w.proxy = proxy;
    scene.add(proxy);
    interaction.register({
      object: proxy,
      label: () => (waiterTrays.glasses(w) > 0 ? 'Take a glass of champagne' : 'Her tray is empty (back from the bar soon)'),
      enabled: () => !w.tray || waiterTrays.glasses(w) > 0,
      onSelect: () => {
        // A glass off her tray (no rig, no tray: one appears in your hand as before).
        if (w.tray) waiterTrays.serve(w);
        else lounge.offerChampagne();
        w.pause = Math.max(w.pause, 1.5);
        lastOffer = performance.now() / 1000;
      },
    });
  }
  // Their trays hold real glasses: reach out and take one.
  const waiterTrays = new WaiterTrays({ crowd, lounge, hands, inXR: () => player.inXR, feet: () => player.feet() }, waiters);
  // Your crew for the night, and the shape of the night.
  await buildStep(0.515, "Calling in the dealers and the bar staff");
  const crew = new Crew(crowd, world, player, hud, sound, randomLook);
  let npcLifts: NpcLifts | null = null;
  // Elevators: NPCs standing in a cab ride along (never up to your room); your crew, if they're with
  // you when you step into a car, walk in after you and ride (crewlift.ts): only those in the cab come.
  {
    const lifts = areas.elevators;
    const toastRide = lifts.onRide;
    lifts.passengers = () => crowd.people.filter((p) => !p.driven && !crew.buddies.some((b) => b.person === p));
    // Guests take the lifts too, like anyone: call, wait, in, their floor, out (npclifts.ts).
    // (Out of sight: behind you or well off, and well away from every friend.)
    const eye = new THREE.Vector3(),
      look = new THREE.Vector3();
    const unseen = (at: { x: number; z: number }) => {
      camera.getWorldPosition(eye);
      camera.getWorldDirection(look);
      const dx = at.x - eye.x,
        dz = at.z - eye.z;
      const d = Math.hypot(dx, dz);
      const ahead = (dx * look.x + dz * look.z) / (Math.max(d, 1e-3) * Math.max(Math.hypot(look.x, look.z), 1e-3));
      return (d > 16 || ahead < 0.2) && lifts.others().every((q) => Math.hypot(q.x - at.x, q.z - at.z) > 12);
    };
    npcLifts = new NpcLifts({ crowd, lifts, world, players: () => [player.feet(), ...lifts.others()], keep: (p) => crew.buddies.some((b) => b.person === p), max: light ? 2 : undefined, unseen });
    const riders = npcLifts;
    (window as unknown as { casino: Record<string, unknown> }).casino.npcLifts = riders;
    // The guests who've checked in at the Lobby's front desk ride up too: to the call button, in when the doors open, up.
    areas.entrance.deskLifts = {
      ride: (p, i, dest, done) => {
        const car = lifts.cars.find((c) => c.landing === 'entrance' && c.index === i);
        return !!car && riders.ride(p, car.slot, dest, done);
      },
      riding: (p) => riders.riding(p),
      aboard: (p) => riders.aboard(p),
      cancel: (p) => riders.cancel(p),
    };
    lifts.holders = () => [...crew.inTransit(), ...riders.inTransit()];
    lifts.boarders = (car) => [...crew.boarding(car), ...riders.boarding(car)];
    crew.lift = () => lifts.carAt(player.feet());
    // Floors past the lobby and the casino / pool need your room key card (the front desk's, keycard.ts), or a friend with one in the car.
    const keyCard = theKeyCard();
    lifts.hasKey = () => keyCard.has;
    lifts.onRide = (dest, info) => {
      toastRide?.(dest, info);
      if (dest === 'suite') keyCard.used();
      const along = crew.rideAlong(info.from, info.to);
      if (!npcsRideTo(dest)) clearPrivate(dest, along.map((b) => b.person));
    };
  }
  /**
   * Your room is yours: arriving, nobody's there but whoever rode up with you
   * (`along`) and friends (where they really are, with the crews that came up
   * with them). Guests never ride up, so this is a safety net; your boys left
   * up here last time went back down to the casino's lifts while you were away.
   */
  function clearPrivate(dest: ReturnType<typeof areas.where>, along: readonly Person[]) {
    for (const p of strangersIn(crowd.people, (q) => areas.where(new THREE.Vector3(q.x, 0, q.z)) === dest, along)) {
      if (crew.buddies.some((b) => b.person === p)) {
        const v = areas.elevators.viewpoint('casino');
        crew.relocate(p, new THREE.Vector3(v.x, 0, v.z));
        continue;
      }
      p.pos.copy(crowd.randomNode((x) => !onPromenade(x)));
      p.target = null;
      p.route = [];
    }
  }
  // People are solid: you squeeze past them, and push them if you keep going.
  let pushFriend: ((dx: number, dz: number) => void) | null = null;
  /** Someone you got physical with says so (see Dialogue.react). */
  const reactTo = (p: Person, kind: ReactKind): number => {
    const b = crew.buddies.find((x) => x.person === p);
    return dialogue.react(p, kind, b ? { name: b.name, voice: b.voiceId } : undefined);
  };
  // Hands on faces (fight/slap.ts): fed each frame below, read by bodies (guests) and boxing (friends).
  const faceHits = new SlapDetector();
  /** A fist: the grip squeezed, or (hand tracking) the fingers curled. */
  const handIsFist = (h: Hand) => {
    const side = h.ctrl.userData.handedness === 'left' ? 'left' : 'right';
    if (hands.tracked(side)) {
      const f = hands.fingerPose(side, undefined);
      return (f[1] + f[2] + f[3] + f[4]) / 4 > 0.6;
    }
    const g = gripValues();
    return (side === 'left' ? g.l : g.r) > 0.55;
  };
  const bodies = new Bodies({
    crowd,
    world,
    player,
    hands,
    faces: faceHits,
    onBump: (p, k, say) => {
      // They notice: a word (in their own voice, now and then across the crowd), or at least a breath.
      if (k > 0.2) fights.provoke(p, 'pushed', k);
      // Walked into them: a point off their mood (once per 2 s each: mood.ts).
      moodEvent(p, 'bump');
      if (say === 'line' && reactTo(p, 'pushed') > 0) return;
      if (say !== 'none' && k > 0.1 && !silent(p)) sound.play('gasp', p.pos, { volume: 0.1 + 0.3 * Math.min(k, 0.6), rate: 1.2 + Math.random() * 0.25 });
    },
    // A thud you feel, a stumble, a loud ouch, and maybe a fight (fight/fights.ts).
    // (Its damage from the fist's speed and where it met them: fight/impact.ts.)
    onPunch: (p, power, at, zone, v) => fights.hitPerson(p, power, zone, v, false, undefined, { speed: v.length(), at }),
    // An open hand (palm or back) fast into the face: a slap.
    onSlap: (p, power, _at, v, hit) => fights.hitPerson(p, power, 'head', v, true, hit?.side),
    // Too gentle to be a slap: a flinch, a glance, maybe a word.
    onFaceTouch: (p, hit) => fights.touchFace(p, hit),
    fighting: (p) => fights.fighting(p),
    isFist: handIsFist,
    onPushFriend: (_p, dx, dz) => pushFriend?.(dx, dz),
    onUnseat: (p, ux, uz, power) => piano?.knocked(p, ux, uz, power),
    onReseat: (p) => piano?.reseated(p),
    seatTaken: (x, z) => !!piano?.benchTaken(x, z),
    // A shove into one of her band: they're off their spot (party/band.ts), and it's yours to take.
    onShoved: (p, ux, uz) => void (p.performer === 'band' && bandPlay?.shoved(p, ux, uz)),
  });
  // Her band's instruments on the pool stage, playable (party/bandplay.ts: made once the party is).
  let bandPlay: BandPlay | null = null;
  // The grand piano: 88 keys you can play (fingertips in VR, the keyboard or a tap on a screen).
  let piano: Piano | null = null;
  piano = new Piano({
    group: lounge.piano,
    keyFrame: lounge.keyFrame,
    soundboard: lounge.soundboard,
    pianist: lounge.pianist,
    loop: lounge.pianoLoop,
    scene,
    camera,
    dom: renderer.domElement,
    player,
    hands,
    interaction,
    bodies,
    sound,
    hud,
    light: quality.name === 'quest2' || quality.name === 'mobile' || quality.name === 'quest3',
    haptic: (side, s, ms) => buzz(side, s, ms),
    fingerPoses: () => fingerPoses(),
    gamepads: () => interaction.gamepads(),
    react: (p, kind) => reactTo(p, kind),
  });
  const night = new Night(scene, hud, sound, crew, crowd, bankroll);
  // A mission (or a keepsake) done (missionfx.ts): a chime and fanfare, a small gold card / the VR strip, confetti
  // VR: the watch celebrates (a left-controller buzz, a chime from the wrist, the face and a sparkle puff), the boys cheer (recorded lines only).
  const missionFx = new MissionFx({
    scene,
    camera,
    presenting: () => renderer.xr.isPresenting,
    wrist: () => (watch.group.visible ? watch.group.position.clone() : (hands.wristPose('left')?.p ?? null)),
    play: (name, volume) => sound.play(name as never, undefined, { volume }),
    playAt: (name, at, volume, rate) => sound.play(name as never, at, { volume, rate, ref: 0.4 }),
    haptic: (side, s, ms) => buzz(side, s, ms),
    vrLine: (text, win) => (win ? hud.toast(text, 'win') : hud.vrInfo(text)),
    cheer: (line) => {
      if (line) crew.hypeRecorded([...CREW_LINES.goal, ...CREW_LINES.win]);
      else for (const b of crew.buddies) b.person.cheer = 1.4 + Math.random() * 0.5;
    },
    tickWatch: (c) => watch.celebrate(c),
  });
  // Tiered win celebrations (celebrate.ts): they throw the confetti and bring the crowd now, not Night.
  night.ownFx = false;
  let tableLights: THREE.PointLight[] | null = null;
  const celebrations = new Celebrations({
    scene,
    quality,
    sound,
    crowdReact: (at, r) => crowd.react(at, r, 'cheer'),
    // The boys' lines are recorded (crew.ts); a forced line from Night's BIG WIN still wins the cooldown.
    crewReact: () => crew.react('bigwin'),
    haptic: (side, st, ms) => buzz(side, st, ms),
    lights: () => (tableLights ??= scene.children.filter((o): o is THREE.PointLight => (o as THREE.PointLight).isPointLight)),
    head: () => camera.getWorldPosition(new THREE.Vector3()),
    // Friends nearby see it too (session 'cel'; main.ts startSession hands theirs over).
    broadcast: (e) => session?.emit('cel', e),
  });
  /** Where a slot machine's celebration goes: on top of the cabinet, the glow ring on the floor round it. */
  const slotAt = (g: THREE.Object3D, top: number) => ({ at: g.localToWorld(new THREE.Vector3(0, top, -0.05)), ring: { y: 0.02, r: 0.8 } });
  /** In front of you, above your eye line (bowling, the arcade: no table to put it on). */
  const aheadOfYou = () => {
    const head = camera.getWorldPosition(new THREE.Vector3());
    const fw = camera.getWorldDirection(new THREE.Vector3()).setY(0);
    if (fw.lengthSq() < 1e-6) fw.set(0, 0, -1);
    fw.normalize();
    const at = head.addScaledVector(fw, 2.4);
    at.y = Math.max(0.9, head.y - 0.6);
    return at;
  };
  // Your goals checklist (goals.ts, goalscard.ts): made further down, once the watch and the hints are.
  let goalsBoard: GoalsBoard | null = null;
  // Out front for the ending (finale/): your place behind the police line across the boulevard, facing the tower
  // (finale/plan.ts viewSpot). A cut, not a glide: a glide stops at the first nudge from the crowd.
  const viewFinale = (z?: number, pitch?: number) => {
    const v = viewSpot();
    player.place({ id: 'finale', label: 'Out front', position: new THREE.Vector3(v.x, 0, z ?? v.z), yaw: v.yaw, pitch: pitch ?? v.pitch, eye: 1.65 });
  };
  /** A goal was just ticked off (the onboarding's moment to point at the watch, once). */
  let goalJustDone = false;
  // The Last Night (lastnight/): the whole game, from the moment you arrive. One list of goodbyes; each one done
  // hands over its keepsake and pays its chips, once. The sky follows; the ending's out front (finale/).
  const lastNight = new LastNight({
    hud,
    sound,
    crew,
    feet: () => player.feet(),
    inXR: () => player.inXR,
    where: (f) => areas.where(f),
    lightDawn: (k) => casino.setDawn(k),
    hasKey: () => theKeyCard().has,
    // Your bag in the suite is what counts for your room (luggage.ts).
    bagZone: () => luggage.zone(),
    // Bought and on (trying them on in the shop doesn't count).
    wearing: () => ({ shades: wardrobe.worn.eyes?.key === 'sunglasses' && !!wardrobe.worn.eyes.paid, hat: wardrobe.worn.head?.key === 'hat' && !!wardrobe.worn.head.paid }),
    pianoNotes: () => piano?.stats.local ?? 0,
    atPiano: () => !!piano?.mine,
    swimming: () => player.swimming,
    concertLive: () => party.onAir === 'live',
    atDecks: () => party.decks.atDecks,
    busy: () => fights.active,
    started: () => (document.getElementById('enter')?.classList.contains('done') ?? true) && !inOpening(),
    refreshGoals: () => {
      night.refresh();
      goalsBoard?.refresh();
    },
    celebrate: (c) => {
      if (c.kind === 'keepsake' || c.kind === 'milestone') goalJustDone = true;
      missionFx.celebrate(c);
    },
    reward: (amount) => bankroll.credit(amount, 'mission'),
    relaxed: (g) => {
      watch.pulse();
      hud.toast(relaxedNote(g), 'info');
    },
    introDone: () => watch.pulse(),
  });
  (window as unknown as { casino: Record<string, unknown> }).casino.lastNight = lastNight;
  // The ending (finale/): the demolition moved up once you've done everything, or "Watch it come down" out front.
  let finale: Finale | null = null;
  let finaleFrame: ((dt: number) => void) | null = null;
  const fightStats = { fights: 0, won: 0 };
  lastNight.runFinale = () => finale?.request();
  night.goalsOverride = () => lastNight.goals();
  night.refresh();
  craps.onThrow = () => lastNight.event({ kind: 'throw' });
  // Guests talk among themselves, and to you when you stop and look at them.
  const startChips = bankroll.balance;
  // Answer people out loud (voice replies): browser speech recognition, or offline Vosk on Quest.
  const listener = new Listener();
  // In an immersive session Web Speech is unreliable (Quest Browser, Android XR): Vosk there (listen.ts).
  listener.setImmersive(() => renderer.xr.isPresenting);
  // Voice is for VR only: in a browser (phone, desktop) nothing listens and the mic stays closed (reply buttons instead).
  listener.vrOnly = true;
  renderer.xr.addEventListener('sessionend', () => listener.releaseMic());
  let listenHint = 0;
  listener.onState = (st) => {
    document.body.classList.toggle('listening', st === 'listening');
    // (Not in a conversation where the mic works: its own brief "Speak now" cue says it, speakcue.ts.)
    if (st === 'listening' && performance.now() - listenHint > 20000 && dialogue.replyMode !== 'voice') {
      listenHint = performance.now();
      hud.toast('🎤 Listening… say your answer out loud', 'info');
    }
  };
  lounge.listener = listener;
  // Asking to check in ("check in", "key card", "my room") near the front desk: the desk answers it, knowing
  // whose turn it is and whether you're at the counter (lobbydesk.ts ask), not whoever happens to be nearest.
  const deskAsk = (heard: string) => {
    const f = player.feet();
    return onEntrance(f.x) && !!areas.entrance.desk?.ask(heard, f);
  };
  // How happy each person is with you (mood.ts): the host's book is the room's (net/moodsync.ts). Fresh every load.
  const moods = new MoodSync(() => crowd.now);
  // AI conversations (beta, brain/): off unless turned on with your own endpoint (settings). Only you ask it; friends hear the line.
  const brain = new BrainClient();
  brain.context.story = () => (lastNight.started ? `the player is on the Palazzo's last night: ${goalsDone(lastNight.state)} of ${GOALS.length} goodbyes done` : null);
  const PLACE_NAMES: Record<string, string> = { casino: 'the casino floor', hotel: 'the hotel', pool: 'the pool deck', suite: 'a hotel suite', promenade: 'the Promenade (food court, shops)', entrance: 'the hotel lobby', bowling: 'the bowling alley' };
  (window as unknown as { casino: Record<string, unknown> }).casino.brain = brain;
  // Its shortlist leans on the local matcher (meaning.ts): the intent with the semantic vote, and their lines that best answer it.
  brain.understand = (utterance, ctx) => {
    const u = understandMeaning(utterance, { speaker: ctx.speakerId, n: 12 });
    return { text: u.text, intent: u.intent?.id ?? null, candidates: u.candidates.map((c) => bareLine(c.line)) };
  };
  /** Their mood, or null for anyone who doesn't keep one (your crew, friends, performers on stage). */
  const moodOf = (p: Person): number | null => (p.uid >= 0 && !p.driven && !p.performer && p.role !== 'buddy' ? moods.get(p.uid) : null);
  /** A change that's this player's doing (their slap, their words): they're the one who hears about it. */
  let moodMine = false;
  const moodEvent = (p: Person, ev: MoodEvent) => {
    if (moodOf(p) === null) return;
    moodMine = true;
    try {
      moods.report(p.uid, ev);
    } finally {
      moodMine = false;
    }
  };
  // "Show mood changes" (comfort setting): a tiny face over someone's head for a moment when their mood changes (moodmark.ts).
  const moodMarks = new MoodMarks<Person>(scene);
  moodMarks.enabled = player.comfort.moodMarks;
  moods.onValue = (uid, v, c) => {
    const p = crowd.people.find((q) => q.uid === uid);
    if (!p) return;
    p.mood = v;
    if (moodMine && c.ev !== 'drift' && c.ev !== 'set') brain.context.person(uid, c.ev, crowd.now);
    if (c.ev === 'drift' || moodOf(p) === null) return;
    const d = Math.hypot(p.pos.x - player.feet().x, p.pos.z - player.feet().z);
    moodMarks.changed(p, c.from, c.to, d);
    // Crossing into another band, near you: the moment shows (a glare and "Get away from me.", or a beaming
    // smile and a warm word). Their line only on the machine whose player did it (friends hear it through npcsync).
    if (d < 8) dialogue.moodShift(p, c.from, c.to, moodMine);
  };
  let moodSyncT = 0;
  const dialogue = new Dialogue({
    listener,
    mood: moodOf,
    onMood: (p, ev) => moodEvent(p, ev),
    // A happy person bought you a drink: a real glass, handed over (stock.ts).
    giftDrink: (p) => stock.gift(p),
    brain,
    place: (p) => (p.role === 'bartender' ? 'Bar Lago' : PLACE_NAMES[areas.where(p.pos)] ?? 'the resort'),
    intercept: deskAsk,
    // What people know of your night: the goals still left (your crew's "what's next?" is the next one; reason.ts).
    world: () => ({ left: GOALS.filter((g) => !lastNight.state.done.includes(g.id)).map((g) => g.id) }),
    // Your crew react in their own voices; "excuse me" makes someone step out of your way.
    crewOf: (p) => {
      const b = crew.buddies.find((x) => x.person === p);
      return b ? { name: b.name, voice: b.voiceId } : null;
    },
    makeWay: (p) => {
      const f = player.feet();
      const fw = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.getWorldQuaternion(new THREE.Quaternion()));
      bodies.makeWay(p, f.x, f.z, fw.x, fw.z, 0, true);
    },
    // Naming a drink to the bartender orders it (she's behind the bar, so you're at it).
    orderDrink: (heard) => lounge.voiceOrder(heard),
    // "Let's take a selfie": they pose, and a moment later a photo of what you see (photocam.ts; it lands on the photo board).
    selfie: () => {
      setTimeout(() => photoCams.shootView(), 700);
      return true;
    },
    hands,
    scene,
    camera,
    crowd,
    sound,
    hud,
    interaction,
    feet: () => player.feet(),
    inXR: () => player.inXR,
    // At a game or a bar, its staff greet you once when you walk up (presence.ts), a nod if you're back soon;
    // the craps crew don't strike up a chat while your chip waits in the middle for its call (the mic is for the call).
    ...((g) => ({ ...g, mayGreet: (p: Person) => !(craps.awaitingCall && (p === stickman || crapsDealers.includes(p))) && g.mayGreet(p) }))(
      staffGreeter<Person>(
        (p) => (p.role === 'croupier' || p.role === 'bartender' ? lounge.presenceOf(p) ?? presence.staffVenue(p.pos.x, p.pos.z) : null),
        (p) => {
          p.nodT = Math.max(p.nodT, 0.9);
          p.attendUntil = Math.max(p.attendUntil, crowd.now + 1.5);
        },
      ),
    ),
    playerFemale: () => {
      const l = avatarLook(me.avatar);
      return bodySex(l) === 'female';
    },
    ctx: () => ({ chips: bankroll.balance, up: bankroll.balance - startChips, drink: lounge.holdingDrink, name: me.name }),
  });
  // Shout big wins to your friend in a two-player game.
  const nightResult = night.result.bind(night);
  night.result = (game, staked, returned, at) => {
    nightResult(game, staked, returned, at);
    if (returned > 0 && returned >= Math.max(staked * 5, 100)) setTimeout(() => dialogue.overheard(at), 1800);
    if (session && returned > 0 && returned >= Math.max(staked * 10, 250)) session.bigWin(game === 'slots' ? 'the slots' : game, returned);
  };
  const croupierSays = (text: string) => {
    const dur = voices.talk({ who: 'Croupier', text, voice: elVoice('croupier'), alt: STAFF.croupier, at: croupier ? mouthOf(croupier) : null, priority: true, group: 'croupier', fallback: { pitch: 0.9, rate: 0.95, voice: 0 } });
    if (croupier) crowd.speak(croupier, dur);
    voiceArbiter.claim(dur);
  };
  machines.forEach((m) => {
    m.onResult = (staked, won, feature) => {
      night.result('slots', staked, won, m.group.position);
      lastNight.event({ kind: 'result', game: 'slots', staked, returned: won });
      {
        const { at, ring } = slotAt(m.group, 2.18);
        celebrations.report(slotFacts(staked, won, m.game.bet), at, { ownJingle: true, ring });
      }
      if (feature) {
        night.complete('bonus');
        crew.react('bonus', { force: true, cheer: true });
      }
    };
    m.onPick = (_won, done, total) => {
      if (done) {
        night.result('slots', 0, total, m.group.position);
        lastNight.event({ kind: 'result', game: 'slots', staked: 0, returned: total });
        const { at, ring } = slotAt(m.group, 2.18);
        celebrations.report(slotFacts(0, total, m.game.bet), at, { ownJingle: true, ring });
      }
    };
  });
  piggy.onResult = (staked, won, feature) => {
    night.result('slots', staked, won, piggy.group.position);
    lastNight.event({ kind: 'result', game: 'piggy', staked, returned: won, bet: staked, bonus: !!feature });
    {
      const { at, ring } = slotAt(piggy.group, 2.62);
      celebrations.report(piggyFacts(staked, won, piggy.game.bet), at, { ownJingle: true, ring });
    }
    if (feature) {
      night.complete('bonus');
      crew.react('bonus', { force: true, cheer: true });
    }
  };
  piggy.onBonusEnd = (won, features) => {
    night.result('slots', 0, won, piggy.group.position);
    lastNight.event({ kind: 'result', game: 'piggy', staked: 0, returned: won, bet: piggy.bonusBet });
    const { at, ring } = slotAt(piggy.group, 2.62);
    const tier = celebrations.report(piggyFacts(0, won, piggy.bonusBet), at, { ownJingle: true, ring });
    if (tierRank(tier) < 2 && features.length > 1) crowd.react(piggy.group.position, 4, 'cheer');
  };
  // A Pig jackpot: its own spectacle (the pigs party, the siren on top, the floor goes up).
  piggy.onJackpot = (_jp, amount, bet) => {
    piggy.jackpotParty(3.8);
    const { at, ring } = slotAt(piggy.group, 2.62);
    celebrations.report(piggyJackpotFacts(amount, bet), at, { ownJingle: true, ring });
  };
  lounge.onOrder = () => crew.react('order', { chance: 0.7 });
  lounge.onTip = () => {
    night.complete('tip');
    lastNight.event({ kind: 'pianoTip' });
    crew.react('tip', { force: true });
  };
  // A round for the boys: bought at the bar (the tent card), or a drink you bought handed to one of them (stock.ts give).
  const roundBought = () => {
    night.complete('round');
    lastNight.event({ kind: 'round' });
    crew.react('round', { force: true });
  };
  lounge.onRound = roundBought;
  setTimeout(() => crew.react('arrive', { force: true }), 2500);

  // The pool party has its own share of the crowd (see Crowd: it's out of sight of the floor and vice versa).
  areas.populate(crowd);
  // The pool bar serves drinks too (her poolside menu, her counter): lounge.ts runs both bars.
  lounge.addPoolBar(
    POOL_BAR,
    crowd.people.find((p) => p.role === 'bartender' && Math.hypot(p.pos.x - POOL_BAR.x, p.pos.z - POOL_BAR.z) < POOL_BAR.r) ?? null,
  );
  // The DJ's set, the beat, the lights and the dancing (party/index.ts).
  await buildStep(0.53, "Wiring up the pool party");
  const party = new Party({
    scene,
    renderer,
    camera,
    sound,
    crowd,
    dj: DJ,
    lights: areas.pool.party,
    poles: [
      [42, -34],
      [58, -34],
    ],
    dancers: areas.dancers,
    performers: areas.performers,
    where: (p) => areas.where(p),
    toast: (t) => hud.toast(t, 'info'),
    hands,
    interaction,
    travel: (v) => player.travel(v),
    isFree: (x, z) => world.isFree(x, z, 0.24, true),
    // (The party only says the MC's countdown call this way: critical in the VR info strip.)
    say: (who, text) => hud.say(who, text, { priority: 'critical' }),
    status: (text) => hud.setStatus(text),
    listener,
  });
  if (party.band)
    bandPlay = new BandPlay({
      band: party.band,
      people: areas.performers?.band ?? [],
      scene,
      camera,
      dom: renderer.domElement,
      player,
      hands,
      interaction,
      listener: sound.listener,
      muted: () => sound.muted,
      hud,
      light: quality.name === 'quest2' || quality.name === 'mobile' || quality.name === 'quest3',
      haptic: (side, s, ms) => buzz(side, s, ms),
      fingerPoses: () => fingerPoses(),
      gamepads: () => interaction.gamepads(),
      song: () => party.songNow,
    });
  // Out on the deck everyone talks about the show (and she says nothing while she's on): party/partytalk.ts.
  dialogue.party = party.talk;
  crew.party = party.talk;
  dialogue.whoop = (at, female, volume) => party.hype.whoop(at, female, volume);
  lounge.partyToast = (p) => (party.talk.at(p.pos.x, p.pos.z) && !p.performer ? (concertSet(dialogue.character(p).id)?.cheers ?? null) : null);

  // A living floor: friends chatting in circles (drinks in hand), people snapping
  // photos of the glass ceiling and the fountains, and pairs strolling together.
  // Groups are added most-visible first, so smaller tiers keep the best ones.
  const groups: [number, number, number, number][] = [
    [-2.7, 9.7, 3, 0.7], // lobby, by the entrance
    [-12.6, 10.6, 3, 1], // Bar Lago regulars
    [3.1, 10.4, 2, 0.5],
    [6.9, 0.4, 2, 0.5], // by the slots
    [-5.4, -16.0, 3, 0.8], // terrace
    [-3.9, 1.4, 2, 0.6], // edge of the pit
    [5.8, -15.8, 2, 0.8],
    [9.9, 9.3, 3, 0.6],
    [-11.4, 4.6, 2, 0.7],
    [4.2, -6.2, 3, 0.5],
  ];
  for (const [x, z, n, drinks] of groups) {
    if (crowd.capacity - crowd.people.length < n + 7) break;
    crowd.addGroup(x, z, n, { drinks });
  }
  const glass = new THREE.Vector3(0, 7, 2);
  crowd.addPhotographer(new THREE.Vector3(1.3, 0, 3.4), glass);
  crowd.addPhotographer(new THREE.Vector3(-0.4, 0, -14.8), new THREE.Vector3(0, 0, -40));
  if (crowd.capacity - crowd.people.length > 10) crowd.addPhotographer(new THREE.Vector3(-1.6, 0, 1.2), glass);
  const pairs = Math.max(1, Math.min(3, Math.floor((crowd.capacity - crowd.people.length - 3) / 4)));
  for (let i = 0; i < pairs; i++) crowd.addPair(crowd.randomNode((x) => !onPromenade(x)));

  // Guests wandering the floor fill the rest of the crowd.
  const wanderers = crowd.capacity - crowd.people.length - 1;
  // (The Promenade's strollers are its own: the floor's wanderers start on the floor.)
  for (let i = 0; i < wanderers; i++) crowd.add('wander', randomLook(), crowd.randomNode((x) => !onPromenade(x)));
  // Fights: anger, punches and slaps, health bars, knockouts, security (after the crowd: the guards take their own slots).
  const fights = new Fights({
    crowd,
    world,
    player,
    hands,
    camera,
    scene,
    sound,
    hud,
    dialogue,
    crew,
    react: (p, kind) => reactTo(p, kind),
    haptic: (side, strength, ms) => buzz(side, strength, ms),
    handsBusy: () => lounge.holdingDrink || loose.holding,
    canvas: renderer.domElement,
    playerFemale: () => {
      const l = avatarLook(me.avatar);
      return bodySex(l) === 'female';
    },
    myName: () => me.name,
  });
  // Moods (mood.ts): a slap -2, a punch -3 (each that lands); win a fight and they're down to 1, lose and they're back to 5.
  // Anyone right beside the one you hurt (about three feet) flinches, steps back, glares, -1; one or two say so.
  let witnessLineAt = -99;
  fights.onLanded = (p, slap) => {
    moodEvent(p, slap ? 'slap' : 'punch');
    const near = bystanders(crowd.people, p);
    if (!near.length) return;
    const now = crowd.now;
    const say = now - witnessLineAt > 4 ? speakers(near, p, near.length > 2 ? 2 : 1) : [];
    let spoke = 0;
    for (const q of near) {
      moodEvent(q, 'witness');
      const ux = q.pos.x - p.pos.x,
        uz = q.pos.z - p.pos.z;
      const l = Math.hypot(ux, uz) || 1;
      if (!fights.fighting(q)) bodies.shove(q, ux / l, uz / l, 0.25, 0.3, p.pos, true);
      if (dialogue.witnessed(q, p.pos, say.includes(q) && (spoke === 0 || Math.random() < 0.5)) > 0) spoke++;
    }
    if (spoke) witnessLineAt = now;
  };
  fights.onOutcome = (p, winner) => moodEvent(p, winner === 'you' ? 'fightWin' : 'fightLoss');
  // Debugging: casino.mood.get(uid | 'nearest'), .set(uid | 'nearest', 1..10), .near() (who's around and how they feel).
  {
    const pick = (q: number | string): Person | null => {
      if (typeof q === 'number') return crowd.people.find((p) => p.uid === q) ?? null;
      const f = player.feet();
      let best: Person | null = null,
        bd = 1e9;
      for (const p of crowd.people) {
        if (moodOf(p) === null) continue;
        const d = Math.hypot(p.pos.x - f.x, p.pos.z - f.z);
        if (d < bd) (bd = d), (best = p);
      }
      return best;
    };
    const info = (p: Person) => ({ uid: p.uid, who: dialogue.title(p), mood: moods.get(p.uid), band: moodBand(moods.get(p.uid)), d: Math.round(p.pos.distanceTo(player.feet()) * 10) / 10 });
    (window as unknown as { casino: Record<string, unknown> }).casino.mood = {
      sync: moods,
      get: (q: number | string = 'nearest') => {
        const p = pick(q);
        return p ? info(p) : null;
      },
      set: (q: number | string, v: number) => {
        const p = pick(q);
        if (!p) return null;
        moodMine = true;
        try {
          moods.set(p.uid, v);
        } finally {
          moodMine = false;
        }
        p.mood = moods.get(p.uid);
        return info(p);
      },
      event: (q: number | string, ev: MoodEvent) => {
        const p = pick(q);
        if (p) moodEvent(p, ev);
        return p ? info(p) : null;
      },
      near: (r = 6) =>
        crowd.people
          .filter((p) => moodOf(p) !== null && p.pos.distanceTo(player.feet()) < r)
          .map(info)
          .sort((a, b) => a.d - b.d),
      offers: dialogue.offers,
      marks: moodMarks,
      body: () => moodBody,
    };
  }
  // The Last Night's secret: win a fight (wrapped: Fights owns onCall).
  {
    const onCall = fights.mode.onCall;
    fights.mode.onCall = (k, snap, fighter) => {
      onCall?.(k, snap, fighter);
      if (k === 'result' && fighter && snap.win === (snap.a.id === fights.mode.me() ? 0 : 1)) lastNight.event({ kind: 'fightWon' });
      if (k === 'result' && fighter) {
        fightStats.fights++;
        if (snap.win === (snap.a.id === fights.mode.me() ? 0 : 1)) fightStats.won++;
      }
    };
  }
  // Insulting a hot-head (Sal, Vinnie) out loud winds them up, a little at a time.
  dialogue.onProvoke = (p, power = 0.6) => fights.provoke(p, 'pushed', power);
  // Beach balls at the pool party: one floating in the shallow end, one on the deck.
  const beachBalls = new BeachBalls({
    scene,
    world,
    crowd,
    player,
    hands,
    interaction,
    camera,
    sound,
    spawns: [new THREE.Vector3(POOL.x - 3, WATER_Y + 0.3, POOL.z - 1.2), new THREE.Vector3(34.2, 0.3, -11.6)],
    home: DECK,
  });

  // VR hands: chips from the rack, the slot lever.
  for (const g of roulette.grabbables) hands.register(g);
  for (const g of craps.grabbables) hands.register(g);
  for (const b of blackjacks) {
    for (const g of b.grabbables) hands.register(g);
    interaction.register(b.target);
  }
  for (const g of poker.grabbables) hands.register(g);
  for (const tg of poker.targets) interaction.register(tg);
  const lever = machines[0].leverGrab();
  if (lever) hands.register(lever);

  // Teleport / walk by selecting the floor.
  interaction.register({ object: roulette.group, kind: 'surface' });
  interaction.register({ object: craps.group, kind: 'surface' });
  for (const m of machines) interaction.register({ object: m.group, kind: 'surface' });
  interaction.register({ object: piggy.group, kind: 'surface' });
  interaction.register({ object: casino.floor, kind: 'floor', onSelect: (e) => player.teleportTo(e.hit.point) });

  // --- Navigation -------------------------------------------------------------
  const lobby: Viewpoint = { id: 'lobby', label: 'Lobby', position: POSITIONS.start.clone(), yaw: -0.08, pitch: -0.04, eye: 1.65 };
  const terrace: Viewpoint = { id: 'terrace', label: 'Terrace', position: new THREE.Vector3(0, 0, -16.2), yaw: 0, pitch: 0.02, eye: 1.65 };
  const bar: Viewpoint = { id: 'bar', label: 'Bar Lago', position: new THREE.Vector3(-13.6, 0, 9.3), yaw: Math.PI / 2, pitch: -0.12, eye: 1.65 };
  const slotsOverview: Viewpoint = {
    id: 'slots',
    label: 'Slots',
    position: POSITIONS.slots.clone().add(new THREE.Vector3(Math.sin(SLOTS_YAW), 0, Math.cos(SLOTS_YAW)).multiplyScalar(2.6)),
    yaw: SLOTS_YAW,
    pitch: -0.08,
    eye: 1.65,
  };
  const nav: NavItem[] = [
    { id: 'lobby', label: 'Lobby', viewpoint: lobby },
    { id: 'roulette', label: 'Roulette', viewpoint: roulette.viewpoint },
    { id: 'slots', label: 'Slots', viewpoint: slotsOverview },
    ...machines.map((m) => ({ id: m.machine.id, label: m.machine.name, viewpoint: m.viewpoint })),
    { id: piggy.machine.id, label: piggy.machine.name, viewpoint: piggy.viewpoint },
    { id: 'bar', label: 'Bar Lago', viewpoint: bar },
    { id: 'terrace', label: 'Terrace', viewpoint: terrace },
    { id: 'craps', label: 'Craps', viewpoint: craps.viewpoint },
    { id: 'poker', label: 'Poker Room', viewpoint: pokerView },
    ...areas.nav,
  ];
  hud.setNav(nav);
  // Tables count as 'at the game' anywhere around them (walk up and play); machines when you stand at one.
  const seatable: { vp: Viewpoint; label: string; center?: THREE.Vector3; reach?: number; ok?: () => boolean }[] = [{ vp: piano.viewpoint, label: 'Play the piano', center: piano.viewpoint.position, reach: 0.95, ok: () => !lounge.pianist?.seated }, { vp: roulette.viewpoint, label: 'Sit at roulette', center: roulette.group.position.clone().add(new THREE.Vector3(0.2, 0, 0.1)), reach: 2.6 }, { vp: craps.viewpoint, label: 'Shoot dice', center: craps.group.position.clone(), reach: 2.9 }, ...machines.map((m) => ({ vp: m.viewpoint, label: `Play ${m.machine.name}` })), { vp: piggy.viewpoint, label: `Play ${piggy.machine.name}` }, ...lounge.seats.map((vp) => ({ vp, label: 'Sit at the bar' })), ...bjSeats.map((s) => ({ vp: s.vp, label: 'Sit at blackjack', center: s.vp.position, reach: 0.85 })), ...pkSeats.map((s) => ({ vp: s.vp, label: 'Sit at poker', center: s.vp.position, reach: 0.75 }))];
  hud.onNavigate = (item) => {
    if (!item.viewpoint) return;
    const seat = seatable.find((s) => s.vp === item.viewpoint);
    if (seat && !player.inXR) player.sit(seat.vp);
    else {
      if (player.seated) player.stand();
      // Far places (the suite, up the tower) are a cut, not a glide through walls.
      if (item.viewpoint.position.distanceTo(player.feet()) > 40) {
        player.place(item.viewpoint);
        // (Straight to your room: alone, so it's empty.)
        if (areas.where(item.viewpoint.position) === 'suite') clearPrivate('suite', []);
      }
      else player.travel(item.viewpoint);
    }
  };
  // You arrive by taxi: on the curb out front, looking up at the hotel (a spot of your own along it, so
  // friends don't land in each other). `?start=casino` starts in the casino lobby as before.
  const arrive = (i: number): Viewpoint => {
    const a = arrivalSpot(i);
    return { id: 'arrival', label: 'Arrival', position: new THREE.Vector3(a.x, 0, a.z), yaw: a.yaw, pitch: -0.02, eye: 1.65 };
  };
  const arrival = arrive(Math.floor(Math.random() * 6));
  player.place(new URLSearchParams(location.search).get('start') === 'casino' ? lobby : arrival);
  player.current = null;

  /**
   * Your visit to a game or a bar (station.ts): the staff greet you once when
   * you arrive, the stickman offers the dice once, however long you play.
   */
  const visit = new VisitLatch();
  // Locking in at a station: a soft click you feel (controllers) or hear (hands).
  player.onStation = (ev) => {
    if (ev !== 'engage' || !player.inXR) return;
    buzz('left', 0.12, 18);
    buzz('right', 0.12, 18);
    if (hands.tracked('left') || hands.tracked('right')) sound.play('chip', player.standPoint().setY(player.floorY + 0.9), { volume: 0.08, rate: 1.9 });
  };
  /** The game you are at: the one you are sitting at, or one you are standing close to (`f`: where you stand). */
  const nearestSeat = (r: number, f = player.feet()) => {
    let best: (typeof seatable)[number] | null = null,
      bd = 1;
    for (const s of seatable) {
      if (s.ok && !s.ok()) continue;
      // Distance as a fraction of how close you need to be (tables are big).
      const d = (s.center ? s.center.distanceTo(f) : s.vp.position.distanceTo(f)) / (s.reach ?? r);
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    return best;
  };

  // --- Keyboard, entry screen, map --------------------------------------------------

  const enter = document.getElementById('enter')!;
  // A headset browser (Quest) can run immersive VR: there we never grab the mouse
  // pointer, which would swallow every click (including Enter VR).
  const xr = (navigator as Navigator & { xr?: XRSystem }).xr;
  // VR where the browser offers it; otherwise immersive AR (Android XR glasses can offer only that):
  // the casino is a closed room, so it fills the view the same way.
  // (Headsets and glasses only: on a phone, AR would be a handheld camera view.)
  const xrMode: XRSessionMode | null = tier.signals.xrVR ? 'immersive-vr' : tier.standalone && tier.signals.xrAR ? 'immersive-ar' : null;
  const vrCapable = !!xr && !!xrMode;

  // --- Walking without a thumbstick (the left thumb with hand tracking, pointers, a DOM trackpad): xrlocoinput.ts.
  const headTmp = new THREE.Vector3();
  const xrLoco = new XrLocoInput({
    renderer,
    interaction,
    hands,
    rig: player.rig,
    camera,
    fighting: () => fights.active,
    // The opening cutscene, or playing the piano or one of the band's instruments: your hands are busy.
    busy: () => (inOpening() ? 'cutscene' : piano?.mine ? 'piano' : bandPlay && [0, 1, 2].some((k) => bandPlay!.mine(k)) ? 'instrument' : null),
    // Within reach of somebody's head or a friend's hand: slaps, punches, fist bumps, high fives and handshakes, not a walk.
    nearHead: (p) => {
      if (session?.friendHandNear(p, 0.3)) return true;
      for (const person of crowd.people) {
        const hb = person.rig?.bones.Head;
        if (hb) hb.getWorldPosition(headTmp);
        else headTmp.set(person.pos.x, person.pos.y + 1.6, person.pos.z);
        if (headTmp.distanceToSquared(p) < 0.45 * 0.45) return true;
      }
      return false;
    },
  });
  player.xrLoco = xrLoco;
  // Embedded in another page (the claude.ai viewer frames it): browsers block VR and the
  // microphone there unless the frame allows them. Offer to open the game on its own page.
  const framed = (() => {
    try {
      return window.top !== window.self;
    } catch {
      return true;
    }
  })();
  if (framed) {
    const note = document.getElementById('frame-note')!;
    const ua = navigator.userAgent;
    const headset = /OculusBrowser|Quest|Pico|Vive/i.test(ua) || !!xr;
    if (headset && !vrCapable) note.hidden = false;
    document.getElementById('frame-open')!.addEventListener('click', () => {
      const w = window.open(location.href, '_blank', 'noopener');
      if (!w) hud.toast('Your browser blocked the new tab — open this page from its own link instead', 'warn');
    });
  }
  const lock = () => {
    if (!vrCapable) player.lockPointer();
  };
  const touch = new TouchControls(player);
  const isTouch = touch.enabled;
  /** Screens: tilt-look, your hands in view, the phone's action buttons (fpwire.ts; set up below). */
  let firstPerson: FirstPerson | null = null;
  // iOS asks for the motion sensor only from a tap: any button on the entry screen will do.
  enter.addEventListener(
    'click',
    (e) => {
      if ((e.target as HTMLElement | null)?.closest?.('button')) firstPerson?.requestTilt();
    },
    true,
  );
  // Once faded, remove the entry screen entirely so it can never catch a tap.
  new MutationObserver(() => {
    if (enter.classList.contains('done')) setTimeout(() => enter.classList.add('gone'), 450);
  }).observe(enter, { attributes: true, attributeFilter: ['class'] });
  // Typing in a text box (name, room code, chat) must not walk, sit or bet.
  addEventListener(
    'keydown',
    (e) => {
      if (e.target instanceof HTMLInputElement) e.stopImmediatePropagation();
    },
    true,
  );
  // --- Start screen: solo, host a room (up to eight), or join one --------------------------
  let session: Session | null = null;
  // A friend's luck from drinks (their state's lk, never past the cap): the tables run here deal their cards with it.
  luckHub.friend = (id) => luckFromWire(session?.friendList().find((f) => f.id === id)?.state.lk);
  /** Splashes and swimmers' rings shared with the room (net/poolsync.ts). */
  let poolSync: PoolSync | null = null;
  /** Your friends' chips and slot spins shown on your screen. */
  let mirror: Mirror | null = null;
  // Numbered seats (blackjack stools, poker chairs) in a full room: never on top of a friend.
  // Sitting where a friend is moves you to the next free seat, or says the table is full (net/seats.ts).
  {
    const numbered = [...bjSeats, ...pkSeats].map((x) => x.vp);
    const sitRaw = player.sit.bind(player);
    player.sit = (v: Viewpoint) => {
      const g = seatGame(v.id);
      if (!g || !session) return sitRaw(v);
      const taken = new Set<string>();
      for (const { state } of session.friendStates()) {
        if (state.seat) taken.add(state.seat);
        // On a stool they walked onto (no seat id): the seat under them.
        else if (Number(state.st) > 0) for (const s of numbered) if (Math.hypot(s.position.x - Number(state.x), s.position.z - Number(state.z)) < 0.2) taken.add(s.id);
      }
      const all = numbered.filter((s) => seatGame(s.id)?.game === g.game).map((s) => s.id);
      const pick = pickSeat(v.id, taken, all);
      if (!pick) {
        hud.toast(seatsFullMessage(v.id, all.length), 'warn');
        return;
      }
      if (pick !== v.id) hud.toast(g.game === 'pk' ? 'That chair is taken: you sit in the next free one' : 'That seat is taken: you take the next free one', 'info');
      sitRaw(numbered.find((s) => s.id === pick) ?? v);
    };
  }
  const roomPill = document.getElementById('room-pill') as HTMLButtonElement;
  const chatForm = document.getElementById('chat') as HTMLFormElement;
  const chatInput = document.getElementById('chat-input') as HTMLInputElement;
  const voiceBtn = document.getElementById('voice-btn') as HTMLButtonElement;
  const showVoice = () => {
    const v = session?.voice;
    voiceBtn.hidden = !session;
    if (!v) return;
    voiceBtn.textContent = !v.enabled ? 'Voice off' : v.muted ? 'Muted (V)' : v.connectedCount ? 'Voice live (V)' : 'Voice on…';
    voiceBtn.classList.toggle('live', v.enabled && !v.muted);
  };
  /** Voice chat is on by default; it stays off only if you turned it off yourself. */
  const voicePref = (v?: 'on' | 'off'): 'on' | 'off' => {
    try {
      if (v) localStorage.setItem('palazzo-lago.voiceChat', v);
      return localStorage.getItem('palazzo-lago.voiceChat') === 'off' ? 'off' : 'on';
    } catch {
      return v ?? 'on';
    }
  };
  const autoVoice = async () => {
    const s = session;
    if (!s || s.voice.enabled || voicePref() === 'off') return;
    const err = await s.enableVoice();
    if (err) hud.toast(err, 'warn');
    else hud.toast('Voice chat on · V to mute', 'win');
    showVoice();
  };
  const toggleVoice = async () => {
    const s = session;
    if (!s) return;
    if (s.voice.enabled) voicePref(s.voice.muted ? 'on' : 'off');
    else voicePref('on');
    if (!s.voice.enabled) {
      voiceBtn.textContent = 'Allow the mic…';
      const err = await s.enableVoice();
      if (err) hud.toast(err, 'warn');
      else hud.toast('Voice chat on · V to mute', 'win');
    } else s.voice.setMuted(!s.voice.muted);
    showVoice();
  };
  voiceBtn.addEventListener('click', () => void toggleVoice());
  addEventListener('keydown', (e) => {
    if (e.code === 'KeyV' && session?.voice.enabled && !player.inXR) session.voice.setMuted(!session.voice.muted);
  });
  const roomBoard = document.getElementById('room-board') as HTMLDivElement;
  let boardKey = '';
  /** The night's scoreboard under the room pill: everyone's chips won or lost tonight, where each friend is, and a Go button. */
  const showBoard = () => {
    const s = session;
    if (!s || !s.friends.length) {
      roomBoard.hidden = true;
      roomBoard.replaceChildren();
      boardKey = '';
      return;
    }
    roomBoard.hidden = false;
    const dirs = new Map(s.friendDirections().map((f) => [f.id, f]));
    const board = s.scoreboard();
    // Only rebuild when something shown changed (so a click on Go never lands mid-rebuild).
    const key = JSON.stringify(board.map((r) => {
      const f = dirs.get(r.id);
      return [r.id, r.name, r.color, r.net, f?.area, f ? Math.round(f.distance) : 0, f?.talking];
    }));
    if (key === boardKey) return;
    boardKey = key;
    const rows = board.map((r) => {
      const row = document.createElement('div');
      row.className = 'row' + (r.me ? ' me' : '');
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.background = Session.css(r.color);
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = r.me ? `${r.name} (you)` : r.name;
      const where = document.createElement('span');
      where.className = 'where';
      const f = dirs.get(r.id);
      where.textContent = f ? `${AREA_NAMES[f.area]} · ${Math.round(f.distance)} m${f.talking ? ' · talking' : ''}` : '';
      const net = document.createElement('span');
      net.className = 'net ' + (r.net > 0 ? 'up' : r.net < 0 ? 'down' : '');
      net.textContent = signedMoney(r.net);
      row.append(dot, name, where, net);
      if (!r.me) {
        const go = document.createElement('button');
        go.textContent = 'Go';
        go.title = `Go to ${r.name}`;
        go.dataset.go = r.id;
        row.append(go);
      } else row.append(document.createElement('span'));
      return row;
    });
    roomBoard.replaceChildren(...rows);
  };
  roomBoard.addEventListener('click', (e) => {
    const id = (e.target as HTMLElement).closest<HTMLElement>('[data-go]')?.dataset.go;
    if (!id || !session) return;
    const err = session.goToFriend(id);
    if (err) hud.toast(err, 'warn');
  });
  const showRoom = (friends: string[]) => {
    if (!session) return;
    roomPill.hidden = false;
    showVoice();
    // Who's here is on the scoreboard below: the pill stays short.
    roomPill.textContent = `Room LAGO-${session.code} · ${friends.length ? `${friends.length + 1}/${MAX_PLAYERS}` : 'waiting for friends'} · Chat`;
    roomPill.title = friends.length ? `With ${friends.join(', ')}` : '';
    showBoard();
  };
  const openChat = () => {
    if (!session) return;
    chatForm.hidden = false;
    if (document.pointerLockElement) document.exitPointerLock();
    chatInput.focus();
  };
  const closeChat = () => {
    chatForm.hidden = true;
    chatInput.blur();
  };
  roomPill.addEventListener('click', () => (chatForm.hidden ? openChat() : closeChat()));
  // Proximity listening (nearlisten.ts): near someone, the mic listens in the background for things you
  // say to them (keywords.ts), and the nearest person reacts. Only with voice on (not off or muted) and the
  // mic already allowed; it runs only while someone's near, never during a conversation or on the stage mic.
  // `?debug=near`: every step of it (recognizer, what it heard, the match, each gate, the reaction) on screen and in the console.
  const nearDebug = (new URLSearchParams(location.search).get('debug') ?? '').split(',').includes('near');
  const nearMic = new NearMicDot(scene, hud.info);
  const nearTrace = nearDebug ? nearDebugOverlay() : null;
  if (nearTrace) listener.debug = (m) => nearTrace('rec', m);
  try {
    nearMic.showAll = nearDebug || localStorage.getItem('palazzo-lago.nearHeard') === 'on';
  } catch {
    nearMic.showAll = nearDebug;
  }
  /** Something said at the craps table that's a bet called into the middle (set up with the chips, below). */
  let crapsHeard: (heard: string) => boolean = () => false;
  const nearListen = new NearListen({
    listener,
    people: () => crowd.people,
    eligible: (p) => dialogue.nearEligible(p),
    feet: () => player.feet(),
    forward: () => new THREE.Vector3(0, 0, -1).applyQuaternion(camera.getWorldQuaternion(new THREE.Quaternion())),
    friends: () =>
      (session?.friendList() ?? []).flatMap((f) => (f.person ? [{ pos: f.person.pos, talking: (session?.voice.remoteLevel(f.id)?.level ?? 0) > 0.08 }] : [])),
    voiceOn: () => voicePref() !== 'off' && !(session?.voice.enabled && session.voice.muted),
    micOk: () => listener.micAllowed() || !!session?.voice.enabled,
    // A conversation or the stage mic: not now (the recognizer is theirs). A line playing nearby only holds off the
    // next listen: in the casino someone's always talking, and the echo filter keeps the game's own voices out.
    busy: () => dialogue.inConversation || party.mic.onMic,
    speaking: () => voiceArbiter.busy() || voices.priorityBusy,
    // Her live set (the PA's loud and she's singing): not a word of it is for anyone near you.
    noisy: () => {
      const f = player.feet();
      return party.talk.at(f.x, f.z) && party.talk.phase() === 'live';
    },
    recentLines: () => voices.recentLines(),
    // An answer to a happy person's offer of a drink goes to them (whoever's nearest); asking to check in, to the desk.
    intercept: (heard) => crapsHeard(heard) || dialogue.answerOffer(heard) || deskAsk(heard),
    react: (p, hit, heard) => {
      const ok = dialogue.nearReact(p, hit, heard);
      const n = dialogue.lastNear;
      if (n) nearTrace?.('near', `${n.who}: ${n.line ? `line "${n.line}"` : 'no recorded line'} + ${n.gesture}`);
      return ok;
    },
    now: () => performance.now() / 1000,
    debug: nearTrace ? (m) => nearTrace('near', m) : undefined,
    onHeard: (text, out, source) => source === 'voice' && nearMic.heard(text, out.did === 'react', player.inXR),
  });
  (window as unknown as { casino: Record<string, unknown> }).casino.nearListen = nearListen;
  // Talking to someone (attention.ts): your voice, held, at the person you're close to and facing (or in a
  // conversation with): they look at you, and stop mid-line to listen. One voice per person (voices.ts).
  const micMeter = new MicMeter(() => sound.listener.context as AudioContext);
  const attention = new Attention<Person>({
    addressee: () => dialogue.talkingWith ?? nearListen.addressee(),
    speaking: (p) => voices.speaking(p),
    interruptible: (p) => conversational(p, voices.lineGroup(p)),
    interrupt: (p, why) => dialogue.interrupt(p, why),
    attend: (p, s) => attend(p, crowd.now, s),
    now: () => performance.now() / 1000,
  });
  dialogue.onInterrupted = (p) => nearListen.engage(p);
  voices.onHush = (p) => crowd.speak(p as Person, 0);
  (window as unknown as { casino: Record<string, unknown> }).casino.attention = attention;
  (window as unknown as { casino: Record<string, unknown> }).casino.nearMic = nearMic;
  // The mic cue on the chest of whoever's hearing you now (chestmic.ts): your conversation's partner, or the one near you who'd answer.
  const chestMic = new ChestMic<Person>(scene);
  (window as unknown as { casino: Record<string, unknown> }).casino.chestMic = chestMic;
  // Their mood in their body (moodbody.ts): crossed arms, a shoulder away and a step back when fed up; a wave, nods and laughs when happy.
  const moodBody = new MoodBody({
    people: () => crowd.people,
    mood: moodOf,
    // Where your body stands (not your head: a lean in VR isn't walking up or away).
    feet: () => player.standPoint(),
    forward: () => new THREE.Vector3(0, 0, -1).applyQuaternion(camera.getWorldQuaternion(new THREE.Quaternion())),
    now: () => crowd.now,
    talkingWith: (p) => dialogue.talkingWith === p || dialogue.answeredLately(p),
    speaking: (p) => voices.speaking(p) || voices.mouths.queued(p) > 0,
    stepBack: (p, x, z, dist) => bodies.stepBack(p, x, z, dist),
    laugh: (p) => dialogue.laugh(p),
  });
  chatForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = chatInput.value;
    chatInput.value = '';
    closeChat();
    session?.say(text);
    // Typed near someone: the same keywords get the same reactions.
    // (In a conversation, it's your answer, as if you'd said it: the same path the recognizer's words take.)
    if (text.trim()) {
      // (Its meaning first, as for the recognizer's words: meaning.ts, a few tens of ms once its model is ready.)
      await listener.beforeResolve?.(text).catch(() => {});
      if (dialogue.replyState.answering) dialogue.heard(text);
      else nearListen.typed(text);
    }
  });
  for (const b of chatForm.querySelectorAll('.quick button')) {
    b.addEventListener('click', () => {
      const k = (b as HTMLElement).dataset.gesture;
      if (k === 'dap') {
        if (session && !session.dap()) hud.toast('Get close to a friend to dab up', 'info');
      } else if (k === 'dab') {
        if (session && !session.dab()) hud.toast('Get close to a friend to dab', 'info');
      } else if (k) {
        session?.offer(k as 'highfive' | 'fistbump' | 'handshake' | 'wave');
        firstPerson?.gesture(k as 'highfive' | 'fistbump' | 'handshake' | 'wave');
      } else session?.say(b.textContent ?? '');
      closeChat();
    });
  }
  chatInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeChat();
  });
  // G: dab up (dap) the friend next to you; Shift+G: the dance dab together.
  // (G is also "clink glasses" when you hold a drink by a guest's: that wins.)
  addEventListener('keydown', (e) => {
    if (e.code !== 'KeyG' || e.repeat || !session || player.inXR || e.target instanceof HTMLInputElement) return;
    if (lounge.holdingDrink && lounge.clinkable()) return;
    if (e.shiftKey) session.dab();
    else if (!session.dap() && !session.dapping && session.friends.length) hud.toast('Get close to a friend to dab up', 'info');
  });
  addEventListener('keydown', (e) => {
    if (e.code === 'KeyT' && session && chatForm.hidden && !player.inXR) {
      e.preventDefault();
      openChat();
    }
  });
  // --- The Promenade: the food court's counters, the boutique's register, what you wear, the arcade ---
  const promenade = areas.promenade;
  const foodCourt = new FoodCourt({ scene, interaction, sound, hud, bankroll, crowd, loose, player, area: promenade, cast: () => areas.promenadeCast, listener, presence });
  const wardrobe = new Wardrobe({ scene, camera, loose, hands, hud, player, sound });
  loose.onAte = (it) => lastNight.ate(it.kind.key);
  const boutique = new Boutique({ scene, interaction, sound, hud, bankroll, crowd, loose, player, area: promenade, cast: () => areas.promenadeCast, wardrobe, presence });
  const wearView = new WearView(scene, loose);
  const promSound = new PromenadeSound(sound, promenade.root);
  // Every bit of food and drink on show is takeable: the food court's counters and tables, the
  // back bar's shelves, the pool bar's column, the drinks in guests' hands (stock.ts).
  const stock = new Stock({
    hands,
    interaction,
    loose,
    lounge,
    crowd,
    sound,
    inXR: () => player.inXR,
    feet: () => player.feet(),
    // Taking someone's dinner or their drink: they let you know (and the hot-headed take it badly: theftwatch.ts).
    onSnatch: (p, obj) => thefts.snatched(p, obj),
    // Handing someone a drink: they're glad of it (a 'nice' +1), thank you, and one for the boys is the round.
    onGive: (p) => {
      // (Theirs, taken a moment ago: they calm down.)
      thefts.gave(p);
      brain.context.person(p.uid, 'gave', crowd.now);
      moodEvent(p, 'nice');
      if (crew.buddies.some((x) => x.person === p)) roundBought();
      else thankForDrink(p, dialogue, crowd);
    },
  });
  // Their drink or their money from in front of them (theft.ts): carried off, drunk or pocketed, and noticed, it's stolen.
  const thefts = new Thefts({
    people: () => crowd.people,
    isMine: (id) => !!chips?.ledger.loose.has(id),
    free: (o) => stock.promoted(o),
    moodEvent,
    provoke: (p, kind, power) => fights.provoke(p, kind, power),
    calm: (p) => fights.calm(p),
    summonSecurity: (p) => fights.summonSecurity(p),
    crew: (p) => !!crew.buddies.find((x) => x.person === p) && (reactTo(p, 'pushed'), true),
    stolenFrom: (p, loot) => dialogue.stolenFrom(p, loot),
    witnessed: (p, v, speak) => dialogue.witnessed(p, v, speak),
  });
  lounge.onTake = (d, yours) => thefts.tookDrink(d, yours);
  loose.onTake = (it) => thefts.tookItem(it);
  (window as unknown as { casino: Record<string, unknown> }).casino.thefts = thefts;
  // Let go of a glass held out to someone (VR), or Q facing them (desktop): it's theirs.
  lounge.giveTo = (_drink, at, reach) => !!stock.give(at, reach);
  setOutDisplays({ stock, loose, lounge, promenade, cast: () => areas.promenadeCast, pool: areas.pool });
  {
    // The clerk wears the shop's gold-rimmed shades.
    const clerk = areas.promenadeCast?.clerk;
    if (clerk) wardrobe.dress(clerk, 'sunglasses', 0xc9a050);
  }
  // The arcade's games (src/client/arcade/), when this build has them: they fill the bays.
  const arcade = mountArcade
    ? mountArcade(scene, ARCADE_SLOTS, {
        scene,
        camera,
        quality,
        world,
        interaction,
        hands,
        player,
        sound,
        hud,
        bankroll,
        feet: () => player.feet(),
        here: () => onPromenade(player.feet().x),
        session: () => session,
        root: promenade.arcadeRoom,
        loose,
      })
    : null;
  if (arcade) {
    arcade.onScore = () => {
      lastNight.event({ kind: 'highScore' });
      celebrations.report(arcadeFacts(), aheadOfYou());
    };
    arcade.onClawWin = () => lastNight.event({ kind: 'claw' });
  }
  areas.bowling.game.onRoll = (res, mine) => {
    if (!mine) return;
    celebrations.report(bowlFacts(res.kind), aheadOfYou());
    if (res.kind === 'strike' || res.kind === 'double' || res.kind === 'turkey') lastNight.event({ kind: 'strike' });
    if (gameOver(res.player.rolls)) lastNight.event({ kind: 'bowlGame' });
  };
  let drinkSync: DrinkSync | null = null;
  let looseSync: LooseSync | null = null;
  let liftSync: LiftSync | null = null;
  let bowlSync: BowlSync | null = null;
  let photoSync: PhotoSync | null = null;
  let boxing: Boxing | null = null;
  let npcSync: NpcSync | null = null;
  let pianoSync: PianoSync | null = null;
  let bandSync: BandSync | null = null;
  let crewSync: CrewSync | null = null;
  let suiteSync: SuiteSync | null = null;
  let bagSync: BagSync | null = null;
  const buzz = (side: 'left' | 'right', strength: number, ms: number) => {
    for (const { handedness, gamepad } of interaction.gamepads()) {
      if (handedness !== side) continue;
      const g = gamepad as Gamepad & { hapticActuators?: { pulse(v: number, ms: number): void }[]; vibrationActuator?: { playEffect(t: string, o: object): void } };
      g.hapticActuators?.[0]?.pulse(strength, ms);
    }
    // A game controller in use (gamepad.ts): its rumble motors, weighted to the side.
    padShared.input?.rumble(strength, ms, side);
  };
  const startSession = (net: { transport: Transport; host: boolean }, name: string, avatar: number) => {
    mirror?.dispose();
    mirror = null;
    session?.leave();
    session = new Session({
      transport: net.transport,
      host: net.host,
      name,
      avatar,
      crowd,
      player,
      hud,
      scene,
      bankroll,
      listener: sound.listener,
      // (On a screen: your hand while it acts something out, fphands.ts, so friends see the arm swing.)
      hands: () => (player.inXR ? { l: hands.wrist('left'), r: hands.wrist('right') } : (firstPerson?.syncHands() ?? null)),
      wrists: () => (player.inXR ? { l: hands.wristPose('left'), r: hands.wristPose('right') } : (firstPerson?.syncWrists() ?? null)),
      grip: () => gripValues(),
      fingers: () => (player.inXR ? fingerPoses() : (firstPerson?.syncFingers() ?? fingerPoses())),
      knock: (at) => {
        sound.play('chips', at, { volume: 0.6, rate: 0.5 });
        sound.play('ballDrop', at, { volume: 0.9, rate: 0.35 });
      },
      pat: (at) => sound.play('chip', at, { volume: 0.6, rate: 0.45 }),
      // A dab with a friend: the whoosh and the "ayyy", your own body strikes it, the crew whoops.
      dab: (at) => {
        sound.play('dab', at, { volume: 1 });
        selfBody.dab();
        crowd.react(at, 2.5, 'cheer');
        crew.react('win', { chance: 0.7, cheer: true });
      },
      // The dap (dap.ts): a clap on the clasp, a thud for the shoulder bump, pats on the back, the snap or the
      // knuckles, then the "ayyy" (wordless) and, if you're in it, one of the boys on a recorded take.
      dapCue: (cue, at, mine) => {
        if (cue === 'clasp') {
          sound.play('slap', at, { volume: 1, rate: 0.85 });
          sound.play('block', at, { volume: 0.35, rate: 1.2 });
        } else if (cue === 'bump') sound.play('block', at, { volume: 0.6, rate: 0.7 });
        else if (cue === 'pat') {
          sound.play('block', at, { volume: 0.5, rate: 1.1 });
          sound.play('slap', at, { volume: 0.25, rate: 0.6 });
        } else if (cue === 'snap') sound.play('slap', at, { volume: 0.7, rate: 1.9 });
        else if (cue === 'knock') {
          sound.play('chips', at, { volume: 0.6, rate: 0.5 });
          sound.play('ballDrop', at, { volume: 0.9, rate: 0.35 });
        } else if (cue === 'ayy') {
          // (The swoosh-and-"ayyy" of friends' voices: synthesized and wordless.)
          sound.play('dab', at, { volume: mine ? 0.8 : 0.6 });
          crowd.react(at, 2.5, 'cheer');
          if (mine) crew.hypeRecorded(CREW_DAP_LINES);
        }
      },
      haptic: buzz,
      slap: (at) => {
        sound.play('ballDrop', at, { volume: 1, rate: 0.45 });
        sound.play('chip', at, { volume: 0.8, rate: 0.6 });
      },
      cheer: (at) => {
        crowd.react(at, 3, 'cheer');
        sound.play('cheer', at, { volume: 0.7 });
      },
      onRoster: (f) => showRoom(f),
      night: () => night.net(),
      where: (p) => areas.where(p),
      ground: {
        free: (x, z, r) => world.isFree(x, z, r),
        inside: (x, z) => world.isInside(x, z),
        water: (x, z) => world.waterAt(x, z) !== null,
        cab: (x, z) => areas.elevators.inCab(x, z),
      },
      liftBusy: () => areas.elevators.riding,
      onAvatar: (i) => {
        me.avatar = i;
        selfBody.setAvatar(i);
        vrMenu.redraw();
      },
    });
    beachBalls.connect(session);
    drinkSync?.dispose();
    drinkSync = new DrinkSync(session, lounge, scene, (c) => drinkPhysics.soaked(c));
    // How drunk you are: your avatar sways, hunches over when you're sick (drunk.ts).
    drinkSync.drunk = () => drunk.wire();
    drinkSync.onFriendSick = (at) => sound.play('retch', at, { volume: 0.5 });
    // A friend's win celebration at a table near you (celebrate.ts).
    session.on('cel', (f, d) => void celebrations.fromFriend(f.name, d));
    // A friend's camera flash.
    session.on('flash', (_f, d) => {
      const p = d.p as number[];
      if (Array.isArray(p) && p.length === 3 && p.every(Number.isFinite)) photoCams.flash(new THREE.Vector3().fromArray(p));
    });
    looseSync?.dispose();
    looseSync = new LooseSync(session, loose, scene, (at, r, k) => void throwables.wipe(at, r, k));
    // What you wear (sunglasses, a hat) rides along in your state; friends see it on your avatar.
    {
      const prev = session.extraState;
      session.extraState = () => ({ ...(prev?.() ?? {}), wa: wardrobe.state() });
    }
    // A glass off a waiter's tray: it's gone from her tray for everyone.
    // (With how many are left on it, so her tray shows the same count everywhere.)
    waiterTrays.onTaken = (p) => session?.emit('tray', { u: p.uid, n: waiterTrays.glasses(p) });
    session.on('tray', (_f, d) => {
      const w = crowd.people.find((p) => p.role === 'waiter' && p.uid === Number(d.u));
      if (!w) return;
      const n = Number(d.n);
      if (!Number.isInteger(n)) waiterTrays.takeRemote(w);
      else while (waiterTrays.glasses(w) > Math.max(0, n) && waiterTrays.takeRemote(w));
    });
    liftSync?.dispose();
    liftSync = new LiftSync(session, areas.elevators);
    // Still standing where you arrived: move to your own spot on the curb once the room's given you a slot.
    {
      const s0 = session;
      const t0 = performance.now();
      const spread = setInterval(() => {
        if (session !== s0 || performance.now() - t0 > 20000) return clearInterval(spread);
        if (s0.slot < 0) return;
        clearInterval(spread);
        // (In the opening's limo: your spot's taken now, and the ride drops you there.)
        const riding = !!cutscene?.inCar;
        if (!riding && (player.feet().distanceTo(arrival.position) > 0.3 || player.seated)) return;
        const mine = arrive(s0.slot);
        arrival.position.copy(mine.position);
        arrival.yaw = mine.yaw;
        if (!riding) player.place(arrival);
      }, 500);
    }
    // Palazzo Lanes: friends on your lane, the ball and the pins streamed from whoever's bowling.
    bowlSync?.dispose();
    bowlSync = new BowlSync(session, areas.bowling.game);
    // The car doors out front (a friend opening one).
    areas.entrance.connect(session);
    photoSync?.dispose();
    photoSync = new PhotoSync(session, photoCams);
    (window as unknown as { casino: Record<string, unknown> }).casino.photoSync = photoSync;
    party.connect(session);
    poolSync = new PoolSync({
      session,
      // (A friend's splash: the same droplets, rings and sound as yours.)
      splash: (at, k) => {
        sound.play('splash', at, { volume: 0.5 + k * 0.6, rate: 1.1 - k * 0.25 });
        swim.splash(at, k);
      },
      ripple: (at, size) => swim.ripple(at, size),
      feet: () => player.feet(),
      waterAt: (x, z) => world.waterAt(x, z),
    });
    // The casino's games, shared: whoever runs them (the host, or who took over), the wheel, the dice and the shooter, the card tables, the slot banks.
    casinoNet?.dispose();
    casinoNet = new CasinoNet({
      session,
      roulette,
      craps,
      blackjacks,
      poker,
      slotRows,
      feet: () => player.feet(),
      toast: (t) => hud.toast(t, 'info'),
      crapsPlacing: () => (hud.station === 'craps' && ((chips?.tray.carried ?? 0) > 0 || craps.rail.held > 0)) || !!session?.friendList().some((f) => Array.isArray(f.state.hc) && Number(f.state.hc[0]) > 0),
      npcThrow: (k) => {
        const p = crapsRegulars[k];
        if (p) {
          p.actionKind = 'reach';
          p.action = 1.0;
        }
      },
      // A friend called a bet into the middle (the runner booked it): you see it go on their layout; a word on screen too.
      onRoomCall: (name, call, r) => {
        if (typeof r !== 'string' && near(craps.group.position, 6)) hud.toast(`${name}: ${callLabel(call)}`, 'info');
      },
      onShooter: (name, mine) => {
        if (near(craps.group.position, 7)) stickSays(mine ? 'New shooter! Your dice, shooter: bet the line and let them fly.' : `New shooter coming out: ${name} has the dice!`);
        if (mine) visit.again('dice');
      },
    });
    (window as unknown as { casino: Record<string, unknown> }).casino.casinoNet = casinoNet;
    (window as unknown as { casino: Record<string, unknown> }).casino.bjSync = casinoNet.bj;
    (window as unknown as { casino: Record<string, unknown> }).casino.pokerSync = casinoNet.poker;
    boxing?.dispose();
    boxing = new Boxing({
      session,
      hands,
      player,
      sound,
      hud,
      camera,
      grip: () => gripValues(),
      haptic: (side, strength, ms) => {
        for (const { handedness, gamepad } of interaction.gamepads()) {
          if (handedness !== side) continue;
          (gamepad as Gamepad & { hapticActuators?: { pulse(v: number, ms: number): void }[] }).hapticActuators?.[0]?.pulse(strength, ms);
        }
      },
      you: fights.you,
      faces: faceHits,
    });
    fights.boxing = boxing;
    // Fight mode: punches between friends become a match (rounds, power bars, the announcer).
    boxing.gate = (id) => fights.gate(id);
    boxing.onExchange = (id, name) => fights.pvpExchange(id, name);
    boxing.guardUp = () => fights.guardUp();
    boxing.onImpact = (k) => fights.mode.impact(k);
    boxing.armFinisher = (x) => fights.armFinisher(x);
    boxing.callUppercut = () => fights.callUppercut(null);
    boxing.finalOpen = (id) => fights.finalOpenFor(id);
    boxing.finalOnMe = (by, dir) => fights.finalOnMe(by, dir);
    (window as unknown as { casino: Record<string, unknown> }).casino.boxing = boxing;
    pianoSync?.dispose();
    pianoSync = piano ? new PianoSync(session, piano) : null;
    bandSync?.dispose();
    bandSync = bandPlay ? new BandSync(session, bandPlay) : null;
    // Everyone's crew on everyone's machine, and one speaker in the suite for the whole room.
    crewSync?.dispose();
    crewSync = new CrewSync(session, crew, crowd);
    // Everyone's roller bag (yours in your state; friends' rolling along behind their avatars).
    bagSync?.dispose();
    bagSync = new BagSync(session, scene, () => luggage.bag, bagWorld);
    suiteSync?.dispose();
    suiteSync = new SuiteSync(session, suitePerks, () => areas.where(player.feet()) === 'suite');
    npcSync?.dispose();
    npcSync = new NpcSync({
      session,
      dialogue,
      crowd,
      bodies,
      sound,
      feet: () => player.feet(),
      fights,
      // A friend soaked them: it drips at their feet here too.
      splash: (p) => throwables.spill(new THREE.Vector3(p.pos.x, world.groundAt(p.pos.x, p.pos.z), p.pos.z), 0xd8a040, 0.05),
    });
    // Whatever you do to a guest (a shove, a soaking, a thrown thing), the room sees them take it.
    fights.onProvoke = (p, kind, power) => npcSync?.provoked(p, kind, power);
    (window as unknown as { casino: Record<string, unknown> }).casino.npcSync = npcSync;
    lounge.onLine = (p, l) => npcSync?.share(p, l);
    foodCourt.onLine = boutique.onLine = (p, l) => npcSync?.share(p, l);
    pushFriend = friendShove(session, player, buzz);
    // After the drinks and loose things: fights add to what you publish (extraState chains).
    fights.connect(session);
    moods.connect(session);
    mouths().connect(session);
    session.onCheers = (at, name) => {
      lounge.cheers(at, undefined, true);
      hud.toast(`Cheers with ${name}!`, 'win');
    };
    session.onChange = () => {
      showRoom(session?.friends ?? []);
      vrMenu.redraw();
    };
    mirror = new Mirror({
      session,
      roulette,
      craps,
      machines,
      piggy,
      hud,
      shadows: quality.shadows,
      chip: (at) => sound.play('chip', at, { volume: 0.5, rate: 0.95 + Math.random() * 0.1 }),
      inHand: () => chips?.tray.inHand() ?? null,
      cheer: (at, big) => {
        crowd.react(at, big ? 4 : 3, 'cheer');
        if (near(at, 8)) sound.play('cheer', at, { volume: big ? 0.8 : 0.5 });
      },
    });
    (window as unknown as { casino: Record<string, unknown> }).casino.mirror = mirror;
    showRoom([]);
    hud.toast(net.host ? `Room LAGO-${session.code} is open · press T to chat` : `Joined room LAGO-${session.code}`, 'win');
    // Voice chat starts on (the browser asks for the mic once).
    void autoVoice();
    (window as unknown as { casino: Record<string, unknown> }).casino.session = session;
    {
      // The ending, shared (finale/sync.ts): the host's [alarm, fire] times, where everyone is.
      const s = session;
      const prev = s.extraState;
      s.extraState = () => ({ ...(prev?.() ?? {}), ...(finale?.net.fields(s.host) ?? {}), ...openingState() });
    }
    (window as unknown as { casino: Record<string, unknown> }).casino.drinkSync = drinkSync;
    (window as unknown as { casino: Record<string, unknown> }).casino.looseSync = looseSync;
    vrMenu.redraw();
  };
  let me = { name: 'Guest', avatar: 0 };
  // The opening (cutscene/): wanted unless the address says not (?opening=off, ?start=casino), or a test
  // browser drives the page (?opening=on plays it there too).
  const openingWanted = () => {
    const q = new URLSearchParams(location.search);
    const o = q.get('opening');
    if (o === 'off' || q.get('start') === 'casino') return false;
    return o === 'on' || !(navigator as Navigator & { webdriver?: boolean }).webdriver;
  };
  let openingPending: { joining: boolean } | null = null;
  /** Joining a friend's room: for the first few seconds, watch for a night already under way (then: straight to the curb). */
  let joinWatch = 0;
  let touchTip = false;
  /** When your opening ended (performance.now() s); -1 while it runs. Friends read it (`pt`). */
  let playingSince = -1;
  const openingState = () => ({
    pt: cutscene?.active ? -1 : playingSince < 0 ? 0 : Math.round(performance.now() / 1000 - playingSince),
    // In the limo (yours alone): friends see you waiting at the curb, not gliding down the Strip; your crew and hands stay put.
    ...(cutscene?.inCar ? { x: arrival.position.x, y: 0, z: arrival.position.z, seat: null, cw: null, lh: null, rh: null, lw: null, rw: null } : {}),
  });
  areas.bowling.game.name = () => me.name;
  let boardT = 0,
    wristT = 0;
  // Clink glasses with your friend: if they're close, they hear it and see it too.
  lounge.onCheers = () => {
    if (session?.friendNear(2.5)) session.emit('cheers');
  };
  setupLobby(
    (choice) => {
      enter.classList.add('done');
      me = { name: choice.name, avatar: choice.avatar };
      selfBody.setAvatar(choice.avatar);
      // The opening first (unless it's off), then the game: the mouse is caught once it's over.
      const opening = openingWanted();
      if (opening) openingPending = { joining: !!choice.net && !choice.net.host };
      if (!isTouch && !opening) lock();
      else if (isTouch && !opening) setTimeout(() => hud.toast('Drag to look · left stick to walk · tap to play', 'info'), 1600);
      else if (isTouch) touchTip = true;
      if (choice.net) startSession(choice.net, choice.name, choice.avatar);
      if (choice.vr) void enterVR();
    },
    { vr: vrCapable },
  );
  // --- Your own body in VR ------------------------------------------------------
  // Your watch (left wrist, VR): time, chips, friends; tap it for the menu.
  const watch = new Watch({
    scene,
    camera,
    hands,
    interaction,
    chips: () => bankroll.balance,
    buzz: () => ({ level: lounge.buzz.level, sick: lounge.buzz.phase !== 'ok', luck: luckPct(luckFor(lounge.buzz.level)) }),
    // Bearings from the session: 0 ahead, positive to your right (clockwise, like a watch hand).
    friends: () => (session ? session.friendDirections().map((f) => ({ name: f.name, color: typeof f.color === 'number' ? '#' + f.color.toString(16).padStart(6, '0') : String(f.color), bearing: -f.bearing, distance: f.distance, area: f.area, talking: f.talking })) : []),
    note: () => (player.inXR ? hud.watchLine() : null),
    // Your goals, on a card beside the dial while you look at it (not while the wrist menu's open: it sits there).
    goals: () => goalsBoard?.current ?? null,
    menuOpen: () => hud.wristMenuOpen,
    // Worn on your body's left forearm as drawn (selfbody.ts), so it stays on the arm as your wrist bends.
    forearm: () => selfBody.forearm('l'),
    onTap: () => hud.toggleWrist(),
  });
  // Arriving (arrival.ts): the valet welcomes you at the curb, and a marker over the check-in line until you've
  // checked in. (What you do from there is the Last Night's one list, lastnight/.)
  const valetVoice = elVoice(VALET_SPEAKER);
  const arrivalGuide = new ArrivalGuide({
    keyCard: theKeyCard(),
    feet: () => player.feet(),
    onEntrance,
    started: () => (document.getElementById('enter')?.classList.contains('done') ?? true) && !inOpening(),
    valets: () => areas.entrance.cast?.valets ?? [],
    crowdNow: () => crowd.now,
    speak: (p, sec) => crowd.speak(p as never, sec),
    say: (p, text) => voices.talk({ who: 'Valet', text, voice: valetVoice, at: mouthOf(p), speaker: p, priority: true, group: 'valet', recordedOnly: true, captionFallback: true }),
    recorded: (text) => voices.has(valetVoice, text),
    marker: SIGNS.checkin,
    scene,
  });
  (window as unknown as { casino: Record<string, unknown> }).casino.arrival = arrivalGuide;
  // The roller bag you arrive with (luggage.ts): in your right hand in VR, rolling along behind you on a screen.
  const bagWorld = {
    floor: (x: number, z: number) => world.groundAt(x, z),
    free: (x: number, z: number, r: number) => world.isFree(x, z, r) && world.waterAt(x, z) === null,
  };
  const luggage = new Luggage({
    scene,
    world,
    player,
    hands,
    interaction,
    people: (x, z) => {
      const out: { x: number; z: number }[] = [];
      for (const p of crowd.people) if (Math.abs(p.pos.x - x) < 1.5 && Math.abs(p.pos.z - z) < 1.5 && Math.abs(p.pos.y - player.feetY) < 1.5) out.push(p.pos);
      return out;
    },
    where: (p) => areas.where(p),
    toast: (t) => hud.toast(t, 'info'),
    roomWanted: () => !lastNight.state.done.includes('room') && !lastNight.state.skipped.includes('room'),
    roomDone: () => lastNight.state.done.includes('room'),
    fighting: () => fights.active,
    haptic: (h, s, ms) => hands.onHaptic?.(h, s, ms),
    vrHint: (t) => hud.vrInfo(t),
    sound: (kind, at) => sound.play('chip', at.clone().setY(at.y + 0.4), { volume: 0.12, rate: kind === 'take' ? 0.55 : 0.45 }),
  });
  bagSpots.get = () => [luggage.spot(), ...(bagSync?.spots() ?? [])];
  (window as unknown as { casino: Record<string, unknown> }).casino.luggage = luggage;
  // The opening (cutscene/): the ride in with the boys, the premise, the essentials on your left hand; then the curb.
  {
    // The driver (he says nothing: that's the joke), seated only while it runs. (His place is kept: people.ts ROOM_SHARE.)
    const driver = crowd.add('watch', { ...staffLook('bar'), kind: 'male_suit', dress: false, main: 0x0e0e10, second: 0xf2f0ea, accent: 0x0e0e10, height: 1.8 }, new THREE.Vector3(300, 0, -4000), 0, { room: true });
    if (driver) driver.away = true;
    cutscene = new Cutscene({
      root: areas.entrance.root,
      rig: player.rig,
      camera,
      listener: sound.listener,
      inXR: () => player.inXR,
      crowdNow: () => crowd.now,
      crew: () => crew.buddies.map((b) => ({ name: b.name, person: b.person })),
      seatCrew: (fn) => {
        crew.seat = fn;
      },
      settleCrew: () => crew.resettle(),
      driver,
      valet: (at) => {
        let best: Person | null = null,
          bd = 16;
        for (const v of areas.entrance.cast?.valets ?? []) {
          const d = Math.hypot(v.pos.x - at.x, v.pos.z - at.z);
          if (d < bd) {
            bd = d;
            best = v;
          }
        }
        return best;
      },
      say: (who, name, p, text) => {
        const b = crew.buddies.find((x) => x.person === p);
        const dur = voices.talk({ who: name, text, voice: elVoice(OPENING_SPEAKER[who]), alt: b?.voiceId, at: p ? mouthOf(p) : null, speaker: p ?? undefined, priority: true, group: who === 'Valet' ? 'valet' : 'crew', captionFallback: false });
        if (p) crowd.speak(p, dur);
        voiceArbiter.claim(dur);
        return dur;
      },
      take: (who, text) => voices.duration(elVoice(OPENING_SPEAKER[who]), text),
      caption: (name, text, _s, p) => hud.say(name, text, { direct: true, at: p ? mouthOf(p) : null }),
      hush: () => {
        voices.stop('crew');
        voices.stop('valet');
      },
      pulseWatch: () => watch.pulse(),
      toCurb: () => player.place(arrival),
      hold: (on) => {
        player.held = on;
        luggage.mesh.visible = !on;
        if (on && document.pointerLockElement) document.exitPointerLock?.();
      },
      song: { duck: (level, s) => introSong()?.duck(level, s), leave: () => {} },
      doorSound: (at, kind) => areas.entrance.sound.door(kind, at),
      gamepads: () => interaction.gamepads(),
      register: (item) => interaction.register(item),
      onDone: (r) => {
        playingSince = performance.now() / 1000;
        // The premise told in the limo: no lobby intro; the valet welcomed you from the curb already.
        if (r.heard.includes('premise')) lastNight.introSeen();
        if (r.heard.includes('welcome')) arrivalGuide.welcomed = true;
        if (touchTip) setTimeout(() => hud.toast('Drag to look · left stick to walk · tap to play', 'info'), 1600);
      },
    });
    holdSong(() => !!cutscene?.inCar);
    // Your left hand's essentials, taught once each after the opening (onboard.ts, onboardview.ts).
    const tmpHand = new THREE.Vector3();
    onboard = new OnboardView({
      scene,
      mode: () => (player.inXR ? 'vr' : isTouch ? 'touch' : 'desk'),
      vrInfo: (text) => hud.vrInfo(text),
      watchAt: (out) => {
        if (!watch.group.visible) return false;
        watch.group.getWorldPosition(out);
        return true;
      },
      pulseWatch: () => watch.pulse(),
      palmAt: (out) => {
        const h = hands.handFor('left');
        if (!h || !hands.palmPos(h, tmpHand)) return false;
        out.copy(tmpHand);
        out.y += 0.03;
        return true;
      },
    });
    (window as unknown as { casino: Record<string, unknown> }).casino.onboard = onboard;
    (window as unknown as { casino: Record<string, unknown> }).casino.cutscene = cutscene;
  }
  (window as unknown as { casino: Record<string, unknown> }).casino.keyCard = theKeyCard();
  (window as unknown as { casino: Record<string, unknown> }).casino.bagSync = () => bagSync;
  (window as unknown as { casino: Record<string, unknown> }).casino.missions = {
    night: lastNight,
    fx: missionFx,
    /** The watch's Goals card as an image (screenshots, debugging). */
    card: (stamp = 0) => {
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 384;
      if (goalsBoard) drawGoalsCard(c.getContext('2d')!, goalsBoard.current, 512, 384, 0, stamp);
      return c.toDataURL();
    },
  };
  // Cameras to pick up and take photos with (hands first); K on a screen. Photos go on a board by the bar.
  const boardAt = (() => {
    const f = world.settle(-10.6, 4.4, 0.9);
    return { p: new THREE.Vector3(f ? f[0] : -10.6, 0, f ? f[1] : 4.4), yaw: Math.PI / 2 };
  })();
  world.addBox(boardAt.p.x, boardAt.p.z, 0.3, 1.7, boardAt.yaw);
  const photoCams = new PhotoCams(
    {
      scene,
      renderer,
      camera,
      hands,
      interaction,
      sound,
      inXR: () => player.inXR,
      trigger: (side) => !!interaction.gamepads().find((g) => g.handedness === side)?.gamepad.buttons[0]?.pressed,
      onFlash: (at) => session?.emit('flash', { p: at.toArray().map((v) => Math.round(v * 100) / 100) }),
      toast: (t) => hud.toast(t, 'info'),
      author: () => ({ name: me.name, color: session?.color ?? PLAYER_COLORS[0] }),
      framed: (draw) => selfBody.withHead(draw),
    },
    [
      { p: new THREE.Vector3(Lounge.COUNTER_X + 0.3, Lounge.TOP + 0.038, Lounge.COUNTER_Z0 + 0.5), yaw: Math.PI / 2 },
      { p: new THREE.Vector3(POOL_BAR.x + POOL_BAR.r + 0.04, Lounge.TOP + 0.038, POOL_BAR.z + 0.4), yaw: Math.PI / 2 },
    ],
    boardAt,
  );
  addEventListener('keydown', (e) => {
    if (e.code !== 'KeyK' || e.repeat || player.inXR || e.target instanceof HTMLInputElement) return;
    const hud0 = document.getElementById('hud');
    const was = hud0?.style.visibility ?? '';
    if (hud0) hud0.style.visibility = 'hidden';
    photoCams.shootView();
    if (hud0) hud0.style.visibility = was;
  });
  // Desktop gallery: your photos, to download.
  {
    const btn = document.createElement('button');
    btn.id = 'photos-btn';
    btn.textContent = 'Photos';
    btn.hidden = true;
    document.querySelector('#hud .actions')?.insertBefore(btn, document.getElementById('help-btn'));
    const panel = document.createElement('div');
    panel.id = 'photos';
    document.body.appendChild(panel);
    const show = () => {
      panel.innerHTML = '<div class="card"><h2>Tonight\'s photos</h2><div class="grid"></div><p class="hint">Click a photo to download it · K takes another</p></div>';
      const grid = panel.querySelector('.grid')!;
      photoCams.photos.forEach((ph, i) => {
        const a = document.createElement('a');
        a.href = ph.url;
        a.download = `palazzo-lago-${new Date(ph.at).toISOString().slice(0, 19).replace(/[:T]/g, '-')}-${i}.jpg`;
        a.innerHTML = `<img src="${ph.url}" alt="photo ${i + 1}">`;
        grid.appendChild(a);
      });
      panel.classList.add('open');
    };
    btn.addEventListener('click', show);
    panel.addEventListener('click', (e) => {
      if (e.target === panel) panel.classList.remove('open');
    });
    photoCams.onPhoto = () => (btn.hidden = false);
  }
  // Touch to press (VR): a pointing index finger presses buttons and menu panels it pushes into.
  // Betting felts take only a deliberate point (index out, the other fingers curled): see chipsystem.ts.
  interaction.pokers = () => chips?.pokers() ?? [];
  interaction.lasersOn = () => player.comfort.lasers;
  interaction.onPoke = (side) => {
    for (const { handedness, gamepad } of interaction.gamepads()) {
      if (handedness !== side) continue;
      (gamepad as Gamepad & { hapticActuators?: { pulse(v: number, ms: number): void }[] }).hapticActuators?.[0]?.pulse(0.35, 25);
    }
    sound.playLocal('click', 0.35);
  };
  // VR swimming: your hands' motion drives your strokes (grip positions are in the rig's frame).
  player.strokes = () => {
    if (!player.inXR) return [];
    const t = performance.now() / 1000;
    return hands.hands.filter((h) => h.ctrl.userData.connected !== false && h.grip.visible).map((h) => ({ id: h.index, p: h.grip.position, t }));
  };
  const selfBody = new SelfBody(scene);
  selfBody.root.userData.noLand = true;
  hands.posed.left.root.userData.noLand = true;
  hands.posed.right.root.userData.noLand = true;
  selfBody.onSkin = (c) => {
    hands.setSkin(c);
    firstPerson?.hands.setSkin(c);
  };
  selfBody.onDance = (rig, yaw, dt) => party.danceSelf(rig, yaw, dt);
  selfBody.setAvatar(me.avatar);
  // The boutique's mirror: try on the sunglasses and see yourself in them.
  const shopMirror = new ShopMirror({ scene, camera, player, self: selfBody, wardrobe, loose, small: quality.name !== 'desktop' });
  const fingerPoses = () => {
    const gp = (side: string) => interaction.gamepads().find((g) => g.handedness === side)?.gamepad;
    const raw = { l: hands.fingerPose('left', gp('left')), r: hands.fingerPose('right', gp('right')) };
    // Mid-dap: the clasping hand locks into the thumb grip (your own hand, and what your friend sees).
    return session ? session.dapFingers(raw) : raw;
  };
  const gripValues = () => {
    const g = { l: 0, r: 0 };
    for (const { handedness, gamepad } of interaction.gamepads()) {
      const v = gamepad.buttons[1]?.value ?? 0;
      if (handedness === 'left') g.l = v;
      else if (handedness === 'right') g.r = v;
    }
    return g;
  };
  // The chip you bet with at every table: the VR wallet on the watch picks it,
  // then each touch on a betting spot puts one of it down.
  let betChip: ChipDenom = 25;
  let walletT = 0;
  const setBetChip = (d: ChipDenom) => {
    betChip = d;
    craps.selectChip(d);
    roulette.selectChip(d);
    for (const b of blackjacks) if (b.denoms.includes(d)) b.chip = d;
    if (poker.allows(d)) poker.chip = d;
  };
  craps.chip = betChip;
  roulette.chip = betChip;
  /** The chip the table you're at bets (blackjack keeps its own sizes). */
  const tableChip = (): ChipDenom => {
    const st = hud.station;
    if (st === 'craps') return craps.chip;
    if (st === 'roulette') return roulette.chip;
    if (poker.mySeat !== null) return poker.chip;
    const bj = blackjacks.find((b) => b.mySeat !== null);
    return bj ? (bj.chip as ChipDenom) : betChip;
  };
  chips = new ChipSystem({
    scene,
    camera,
    bankroll,
    hands,
    interaction,
    sound,
    inXR: () => player.inXR,
    poses: () => fingerPoses(),
    tables: { craps, roulette, blackjacks, poker },
    betChip: () => betChip,
    setBetChip,
    chipFor: () => tableChip(),
    haptic: buzz,
  });
  chips.loose = loose;
  const chipSystem = chips;

  // --- Calling a bet at craps: toss a chip into the middle and call it ("place the six!") ----------
  // The dealers put it where you called (craps/calldesk.ts, rules/crapscalls.ts). VR: throw it from your
  // hand and say the bet; screens: toss it (X, a pad's LT, the Toss button), then pick the call.
  let lastCallToss = -1e9;
  /** Screens: toss your chip (the table's chip size) from your hand into the middle of the layout. */
  const tossChip = (): boolean => {
    if (hud.station !== 'craps' || loose.holding || lounge.holdingDrink) return false;
    const d = craps.chip;
    camera.updateMatrixWorld(true);
    const from = new THREE.Vector3(0.12, -0.22, -0.35).applyMatrix4(camera.matrixWorld);
    // A soft lob at the middle: it lands a little short of the centre and slides in (a chip skids on felt).
    const mid = craps.group.localToWorld(new THREE.Vector3((Math.random() - 0.5) * 0.2, FELT_Y + 0.01, 0.1 + (Math.random() - 0.5) * 0.16));
    const to = mid.clone().lerp(from.clone().setY(mid.y), 0.12);
    const flat = Math.hypot(to.x - from.x, to.z - from.z);
    const T = THREE.MathUtils.clamp(flat / 1.5, 0.6, 1.0);
    const g = 9.81;
    const v = new THREE.Vector3((to.x - from.x) / T, (to.y - from.y + 0.5 * g * T * T) / T, (to.z - from.z) / T);
    if (!chipSystem.toss([d], from, v)) {
      hud.toast(bankroll.balance < d ? 'Not enough chips' : 'No room for another chip', 'warn');
      return false;
    }
    lastCallToss = performance.now() / 1000;
    sound.play('chip', from, { volume: 0.5, rate: 1.3 });
    return true;
  };
  // VR: rail chips let go of with a throw fly as loose chips (into the middle: a call).
  craps.railToss = (hand, world, list) => {
    const v = hands.velocity(hand);
    if (v.length() < THROWN || !player.inXR) return false;
    if (!chipSystem.toss(list, world, v.clone().multiplyScalar(1.1))) return false;
    lastCallToss = performance.now() / 1000;
    return true;
  };
  // (Capture: decided before the held-thing throw (loose.ts) sees the same X, so one press is one throw.)
  addEventListener(
    'keydown',
    (e) => {
      if (e.code !== 'KeyX' || e.repeat || player.inXR || hud.station !== 'craps' || e.target instanceof HTMLInputElement) return;
      tossChip();
    },
    { capture: true },
  );
  {
    const STICK = elVoice('stickman');
    /** A dealer's line: the stickman's voice once it's recorded (mouth and all), a caption until then (never the browser's voice). */
    const dealerLine = (text: string) => {
      if (!near(craps.group.position, 7)) return;
      const recorded = voices.has(STICK, text) || voices.has(STAFF.stickman as never, text);
      const dur = voices.talk({ who: 'Stickman', text, voice: STICK, alt: STAFF.stickman, at: stickman ? mouthOf(stickman) : null, priority: true, group: 'stickman', recordedOnly: true });
      if (stickman && recorded) crowd.speak(stickman, dur);
    };
    /** Who reaches for the chip: the stickman for the middle's bets, the base dealer on that side for the rest. */
    const reachFor = (center: boolean, at: THREE.Vector3) => {
      const base = crapsDealers.slice(1).filter((d): d is Person => !!d);
      const who = center || !base.length ? stickman : base.reduce((a, b) => (a.pos.distanceTo(at) < b.pos.distanceTo(at) ? a : b));
      if (!who) return;
      who.actionKind = 'reach';
      who.action = 1.0;
      who.attendUntil = Math.max(who.attendUntil, crowd.now + 2);
    };
    const shooterIsMe = () => {
      const sh = casinoNet?.craps.shooter ?? '';
      return !sh || sh === session?.selfId;
    };
    /** VR: the mic listens for your call while a chip waits in the middle. */
    let callListen = 0;
    const listenForCall = () => {
      if (!player.inXR || !listener.enabled || listener.state !== 'idle') return;
      const id = ++callListen;
      void listener.listen(CALL_WORDS, 7, { free: true }).then((heard) => {
        if (id !== callListen || !heard || !craps.awaitingCall) return;
        const call = parseCrapsCall(heard);
        if (call) craps.callBet(call);
      });
    };
    craps.onCall = (e) => {
      switch (e.type) {
        case 'landed':
          // (A call already made as you threw books it straight away: no prompt.)
          if (craps.awaitingCall) {
            if (player.inXR) listenForCall();
            else hud.toast(`Call your bet: pick it below, or its key (${money(e.amount)} chip)`, 'info');
          }
          break;
        case 'prompt':
          dealerLine(shooterIsMe() ? CALL_LINES.prompt : CALL_LINES.promptPlayer);
          if (stickman) stickman.attendUntil = Math.max(stickman.attendUntil, crowd.now + 2.5);
          listenForCall();
          break;
        case 'booked':
          dealerLine(callAck(e.call));
          reachFor(e.center, e.from);
          break;
        case 'refused':
          dealerLine(/come-out|need a point/i.test(e.why) ? CALL_LINES.comeOut : CALL_LINES.refused);
          hud.toast(e.why, 'warn');
          listenForCall();
          break;
        case 'giveBack':
          dealerLine(CALL_LINES.giveBack);
          reachFor(false, e.from);
          break;
        case 'held':
          break;
      }
    };
    crapsHeard = (heard) => {
      if (hud.station !== 'craps') return false;
      // Only with a chip on its way (or waiting): otherwise "six!" at the table is just cheering the dice on.
      const tossing = craps.awaitingCall || performance.now() / 1000 - lastCallToss < CALL_TIMING.before || (chips?.tray.carried ?? 0) > 0 || craps.rail.held > 0;
      if (!tossing) return false;
      const call = parseCrapsCall(heard);
      if (!call) return false;
      craps.callBet(call);
      return true;
    };
  }
  // Choosing a chip at a table (its rail stacks, the HUD, the number keys) arms your fingertip too.
  for (const t of [craps, roulette]) {
    const choose = t.selectChip.bind(t);
    t.selectChip = (d: ChipDenom) => {
      choose(d);
      chipSystem.armed = true;
    };
  }
  // A chip chosen any other way (a rail stack, the HUD, the number keys) arms your fingertip too.
  let seenChips = [craps.chip, roulette.chip, ...blackjacks.map((b) => b.chip)].join();
  // The controls and the status line of the game you're at (filled in once everything exists).
  let stationControls: () => Control[] | null = () => null;
  let stationStatus: () => string = () => '';
  // --- Everything in the screen menus, in VR (left wrist) ----------------------------------
  // First-time hints: each gesture taught once, when it applies (hints.ts).
  // The quality picker (Help on a screen, the wrist menu in VR): Auto, or a tier; kept on this device.
  // The tier shapes how the resort is built, so a new choice applies when the game next loads.
  const qualityPickLabel = () => {
    const pick = savedQuality();
    const running = quality.label;
    if (pick === 'auto') return tier.source === 'auto' ? `Auto (${running})` : `Auto (next load; now ${running})`;
    const pickLabel = { quest3: 'Quest 3', quest2: 'Quest 2', desktop: 'Desktop', mobile: 'Mobile' }[pick];
    return pick === quality.name && tier.source === 'saved' ? pickLabel : `${pickLabel} (next load)`;
  };
  const qualityBtn = document.getElementById('quality-toggle');
  const qualityWhy = document.getElementById('quality-why');
  const showQuality = () => {
    if (qualityBtn) qualityBtn.textContent = qualityPickLabel();
    if (qualityWhy) qualityWhy.textContent = `Running ${quality.label}: ${tier.reason}`;
  };
  const cycleQuality = () => {
    const order: (TierName | 'auto')[] = ['auto', ...TIER_NAMES];
    const next = order[(order.indexOf(savedQuality()) + 1) % order.length];
    saveQuality(next);
    showQuality();
    hud.toast(`Graphics quality: ${qualityPickLabel()}. Reload the page to apply it.`, 'info');
  };
  showQuality();
  // Better hearing and matching by meaning (upgrade.ts): loaded in the background once you're in, never before.
  const voiceUpgrade = startVoiceUpgrade({
    listener,
    tier: quality.name,
    standalone: tier.standalone,
    started: () => enter.classList.contains('done') || renderer.xr.isPresenting,
    wantVoice: () => listener.enabled && voicePref() !== 'off',
  });
  qualityBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    cycleQuality();
  });
  if (new URLSearchParams(location.search).get('quality')) qualityWhy && (qualityWhy.textContent += ' (the address overrides the picker)');
  const hints = new Hints({
    scene,
    camera,
    info: hud.notes,
    hands,
    interaction,
    xr: () => player.inXR,
    playing: () => (enter.classList.contains('done') || player.inXR) && !inOpening(),
    player,
    station: () => hud.station,
    piano: piano ? { position: piano.viewpoint.position, mine: () => !!piano?.mine } : null,
    decks: party.decks,
    arcade: (arcade as { debug?: HintArcade } | null)?.debug ?? null,
    loose,
    fighting: () => fights.active,
    watch,
    toast: (text) => hud.toast(text, 'info'),
    padOnly: () => player.padOnly,
    locoHint: () => player.locoHint(),
    touchFight: () => firstPerson?.touchFightHint() ?? false,
    mouseFight: () => firstPerson?.mouseFightHint() ?? false,
    phone: isTouch,
    drinkToGive: () => {
      const g = lounge.glassInHand;
      if (!g) return null;
      const at = g.group.getWorldPosition(new THREE.Vector3());
      return stock.taker(at, 1.4) ? at : null;
    },
    crewToGive: () => {
      const g = lounge.glassInHand;
      if (!g) return null;
      const p = stock.taker(g.group.getWorldPosition(new THREE.Vector3()), 1.6);
      return crew.buddies.find((b) => b.person === p)?.name ?? null;
    },
  });
  // The night's one list (goals.ts): on the watch in VR (raise your wrist: a card beside the dial), N or the
  // objective line (top left) on a screen. The one nudge: the crew's hint, the watch's buzz, a line in the VR strip.
  goalsBoard = new GoalsBoard({
    input: () => ({ night: lastNight.state, finale: finale?.goalState() ?? 'off' }),
    celebrates: true,
    skip: (id) => lastNight.skip(id as never),
    hint: (id) => lastNight.hint(id),
    finale: { can: () => lastNight.canFinale(), run: () => lastNight.finale() },
    setObjective: (label, w) => hud.setObjective(label, w),
    checkSound: () => sound.play('winSmall', undefined, { volume: 0.4 }),
    vrInfo: (text) => hud.vrInfo(text),
    pulseWatch: () => watch.pulse(),
    started: () => (enter.classList.contains('done') || player.inXR) && !inOpening(),
    presenting: () => renderer.xr.isPresenting,
    quiet: () => !hints.queue.current && !hints.queue.waiting && !fights.active && !lastNight.introRunning,
  });
  {
    const lifts = areas.elevators;
    const fader = new Fader(camera, 0.45);
    const eye = new THREE.Vector3(),
      tmp = new THREE.Vector3();
    finale = new Finale({
      scene,
      camera,
      quality,
      hud,
      sound: { play: (name, at, o) => sound.play(name as never, at, o), listener: sound.listener },
      voices,
      crew,
      crowd,
      world,
      interaction,
      feet: () => player.feet(),
      inXR: () => player.inXR,
      where: (f) => areas.where(new THREE.Vector3(f.x, 0, f.z)),
      banks: () => {
        const seen = new Map<string, { landing: string; x: number; z: number; call: { x: number; z: number } }>();
        for (const c of lifts.cars) if (!seen.has(c.landing)) seen.set(c.landing, { landing: c.landing, x: c.x, z: c.z, call: callSpot(c) });
        return [...seen.values()];
      },
      slots: (b) => lifts.cars.filter((c) => c.landing === b.landing).map((c) => c.slot),
      ride: npcLifts ? (p, slot, done) => npcLifts!.ride(p, slot, 'entrance', done) : undefined,
      express: () => {
        const f = player.feet();
        const car = lifts.carAt(f);
        if (!car || car.landing === 'entrance' || !lifts.inCab(f.x, f.z) || lifts.busy(car)) return false;
        lifts.go(car, 'entrance');
        return true;
      },
      roomNow: () => party.net.now(),
      session: () => (session ? { host: session.host, friendStates: () => session!.friendStates() as never } : null),
      story: () => lastNight.state,
      stats: () => ({ chipsWon: night.net(), drinks: lounge.buzz.tonight, fights: fightStats.fights, fightsWon: fightStats.won }),
      you: () => {
        const l = avatarLook(me.avatar);
        return bodySex(l) === 'female' ? 'f' : 'm';
      },
      setDawn: (k) => lastNight.setSky(k),
      dawn: () => lastNight.sky,
      flashes: () => player.comfort.flashes,
      haptic: (st, ms) => {
        buzz('left', st, ms);
        buzz('right', st, ms);
      },
      fade: (fn) => {
        if (!fader.run(fn)) fn();
      },
      place: (x, z, yaw, pitch) => player.place({ id: 'evac', label: 'Behind the police line', position: new THREE.Vector3(x, 0, z), yaw, pitch, eye: 1.65 }),
      unseen: (p) => {
        if (p.culled) return true;
        camera.getWorldPosition(eye);
        if (Math.hypot(p.pos.x - eye.x, p.pos.z - eye.z) < 4) return false;
        if (crowd.occluded?.(p.pos)) return true;
        return !!crowd.view && !crowd.view.containsPoint(tmp.set(p.pos.x, p.pos.y + 1, p.pos.z));
      },
      spawn: (n) => {
        const out: Person[] = [];
        for (let i = 0; i < n; i++) {
          const v = viewSpot();
          const p = crowd.add('watch', randomLook(), new THREE.Vector3(v.x, 0, v.z + 3), 0);
          if (!p) break;
          out.push(p);
        }
        return out;
      },
      onBegin: () => lastNight.beginWatching(),
      onEnd: () => lastNight.endNight(),
      streetTraffic: (on) => {
        if (areas.entrance.street) areas.entrance.street.visible = on;
      },
      presenting: () => renderer.xr.isPresenting,
      again: () => location.reload(),
    });
    const fin = finale;
    finaleFrame = (dt) => {
      fader.update(dt);
      fin.update(dt);
    };
    (window as unknown as { casino: Record<string, unknown> }).casino.finale = fin;
    // Debug (headless checks, ?debug): every goal done, as if you'd played the night through.
    (window as unknown as { casino: Record<string, unknown> }).casino.finaleDebug = {
      allDone: () => {
        lastNight.state = { ...lastNight.state, done: [...new Set([...lastNight.state.done, ...GOAL_IDS])], rewarded: [...GOAL_IDS] };
        lastNight.setSky(0.85);
        lastNight.onChange?.();
        night.refresh();
        goalsBoard?.refresh();
        return everythingDone(lastNight.state);
      },
      state: () => fin.debug,
    };
    // The implosion (finale/implosion.ts), the ending's one instance: casino.implosion.view(z?, pitch?) (your place on the
    // line), .get(), .hold = true then .advance(seconds) to step it yourself.
    (window as unknown as { casino: Record<string, unknown> }).casino.implosion = {
      get hold() {
        return fin.holdImplosion;
      },
      set hold(v: boolean) {
        fin.holdImplosion = v;
      },
      view: viewFinale,
      get: () => fin.implosion,
      advance: (seconds: number, step = 1 / 30) => {
        const im = fin.implosion;
        for (let t = 0; t < seconds - 1e-6; t += step) im?.update(step);
        return im ? { phase: im.phase, t: im.time, progress: im.progress, ...im.counts } : null;
      },
    };
  }
  (window as unknown as { casino: Record<string, unknown> }).casino.goals = goalsBoard;
  (window as unknown as { casino: Record<string, unknown> }).casino.watch = watch;
  addEventListener('keydown', (e) => {
    if (e.code !== 'KeyN' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || player.inXR || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    goalsBoard?.toggle();
  });
  const vrMenu = new VrMenu(hud.wrist, {
    hud,
    lastNight,
    mission: {
      skipLabel: () => {
        const c = lastNight.current;
        return c && goalsBoard?.current.current?.skippable ? `Skip: ${c.watch}` : null;
      },
      skip: () => lastNight.skip(),
    },
    interaction,
    scene,
    camera,
    nav: () => hud.navItems,
    navigate: (item) => hud.onNavigate?.(item),
    session: () => session,
    host: async () => {
      const code = newCode();
      startSession({ transport: await connect(code, true), host: true }, me.name, me.avatar);
    },
    join: async (code) => {
      startSession({ transport: await connect(code, false), host: false }, me.name, me.avatar);
    },
    leaveRoom: () => {
      mirror?.dispose();
      mirror = null;
      session?.leave();
      session = null;
      party.disconnect();
      beachBalls.connect(null);
      poolSync = null;
      looseSync?.dispose();
      looseSync = null;
      liftSync?.dispose();
      liftSync = null;
      bowlSync?.dispose();
      bowlSync = null;
      photoSync?.dispose();
      photoSync = null;
      casinoNet?.dispose();
      casinoNet = null;
      drinkSync?.dispose();
      drinkSync = null;
      boxing?.dispose();
      boxing = null;
      npcSync?.dispose();
      npcSync = null;
      moods.disconnect();
      mouthPlay?.disconnect();
      fights.onProvoke = null;
      fights.boxing = null;
      fights.disconnect();
      pianoSync?.dispose();
      pianoSync = null;
      bandSync?.dispose();
      bandSync = null;
      crewSync?.dispose();
      crewSync = null;
      suiteSync?.dispose();
      suiteSync = null;
      roomPill.hidden = true;
      roomBoard.hidden = true;
      voiceBtn.hidden = true;
      chatForm.hidden = true;
      hud.toast('You left the room', 'info');
    },
    avatar: () => me.avatar,
    setAvatar: (i) => {
      me.avatar = i;
      selfBody.setAvatar(i);
      session?.setAvatar(i);
      try {
        localStorage.setItem('lago.avatar', String(i));
      } catch {
        /* private mode */
      }
    },
    toggleMusic: () => document.getElementById('music')!.click(),
    toggleSound: () => document.getElementById('sound')!.click(),
    musicOn: () => document.getElementById('music')!.textContent === 'Music on',
    soundOn: () => !sound.muted,
    giveCamera: () => {
      if (!photoCams.giveCamera(camera.getWorldPosition(new THREE.Vector3()))) hud.toast('No free camera right now (one is on the bar, one at the pool bar)', 'info');
    },
    voiceReplies: () => listener.pref,
    toggleVoiceReplies: () => listener.setEnabled(!listener.pref),
    aiTalk: { label: () => brainMenuLabel(brain), toggle: () => brain.set({ enabled: !brain.settings.enabled }) },
    voiceUpgrade,
    padCheck: () => hud.vrInfo(pad.diagnose()),
    walkCheck: () => {
      walkCheck.left = 20;
      walkCheck.t = 1;
    },
    comfort: () => player.comfort,
    setComfort: (c) => {
      Object.assign(player.comfort, c);
      saveComfort(player.comfort);
      moodMarks.enabled = player.comfort.moodMarks;
      showMoodMarks();
      showWalkInPlace();
    },
    captionsOn: () => voices.captions,
    toggleCaptions: () => document.getElementById('captions')!.click(),
    stageMonitor: () => party.mic.monitor,
    toggleStageMonitor: () => document.getElementById('stage-monitor')!.click(),
    resetChips: () => document.getElementById('reset')!.click(),
    exitVR: () => void xrSession?.end(),
    helpText: () => [...document.querySelectorAll('#help .card p')].map((p) => p.textContent ?? ''),
    betChip: () => betChip,
    setBetChip: (d) => chipSystem.pick(d),
    balance: () => bankroll.balance,
    tableControls: () => stationControls(),
    tableStatus: () => stationStatus(),
    hints,
    quality: {
      label: () => `Quality: ${qualityPickLabel()}`,
      next: () => cycleQuality(),
    },
  });
  vrMenu.redraw();
  renderer.xr.addEventListener('sessionend', () => vrMenu.close());

  // --- The table pointer (VR): at blackjack, poker, craps and roulette you point and pinch -----------
  // (tablepointer.ts). The panel shows the table's own screen controls (so the same rules and booking),
  // with the chip chosen on your palm, poker's raise as − / +, and craps' calls one press away.
  ChipRail.stacks = false;
  let tablePointerOn = false;
  /** Craps: the call menu is open on the panel (pick a call: your chip is tossed to the middle and booked). */
  const crapsCallMenu = { open: false };
  const crapsPointerControls = (): Control[] =>
    crapsPanelControls(
      {
        base: () => crapsBetControls(),
        awaiting: () => (craps.awaitingCall ? crapsControls() : null),
        calls: CALL_MENU,
        toss: () => tossChip(),
        call: (c) => craps.callBet(c),
        bet: (id) => void craps.bet(id),
        chip: () => craps.chip,
        balance: () => bankroll.balance,
        betting: () => craps.phase === 'betting',
        point: () => craps.game.point ?? null,
      },
      crapsCallMenu,
    );
  // The table's options on your palm, to the right of your chips: shown only while your palm is up (tablepointer.ts PalmPanel).
  const tablePanel = new PalmPanel(scene, interaction, {
    controls: () => {
      const cs = hud.station === 'craps' ? crapsPointerControls() : stationControls();
      return cs ? pointerControls(cs) : null;
    },
    status: () => {
      const st = stationStatus();
      return st || (hud.station?.startsWith('bj') ? 'Sit down to play' : '');
    },
    tray: () => (chips ? { position: chips.tray.group.position, radius: chips.tray.radius, open: chips.tray.open } : null),
    head: () => camera.getWorldPosition(new THREE.Vector3()),
    myTurn: () => blackjacks.some((b) => b.mySeat !== null && b.isMyTurn) || (poker.mySeat !== null && poker.isMyTurn),
    // Your turn, palm down: the watch glows with what to do (and buzzes a controller).
    cue: (prompt) => watch.cue(prompt),
    onPress: () => sound.playLocal('click', 0.3, 1.2),
  });
  interaction.tableMode = () => tablePointerOn;
  const OPENING_LAP_Y = OPENING_SEAT_TOP + 0.2;
  interaction.onTableSelect = () => sound.playLocal('click', 0.25, 1.4);
  // The ray comes out of your index fingertip; not from a hand turned palm up (your bank's open on it).
  interaction.fingerAim = handsFingerAim(hands);
  interaction.palmUp = (side) => side === 'left' && !!chips?.tray.open;
  interaction.surfaceY = () => {
    const st = hud.station;
    // (In the limo: over your lap. The car's on the road.)
    if (cutscene?.inCar) return OPENING_LAP_Y;
    return st === 'craps' ? craps.group.position.y + FELT_Y : st === 'roulette' ? 0.8 : st?.startsWith('pk') ? PK_TOP : BJ_TOP;
  };
  const updateTablePointer = (dt: number) => {
    // (And in the limo: it reaches the opening's skip button.)
    const on = tablePointerActive({ xr: player.inXR, pref: player.comfort.tablePointer, station: hud.station }) || (player.inXR && !!cutscene?.inCar);
    if (on !== tablePointerOn) crapsCallMenu.open = false;
    tablePointerOn = on;
    chipSystem.tableMode = on;
    tablePanel.update(dt, on);
  };
  renderer.domElement.addEventListener('click', (e) => {
    // Clicking the room in free-cursor mode while standing re-captures the mouse (not a finger's tap: no mouse to capture).
    if ((e as PointerEvent).pointerType === 'touch') return;
    if (!player.seated && !player.pointerLocked && !player.inXR && enter.classList.contains('done') && !inOpening() && !interaction.hoverLabel()) lock();
  });
  const mapBtn = document.getElementById('map-btn')!;
  mapBtn.addEventListener('click', () => hud.toggleMap());
  addEventListener('keydown', (e) => {
    if (e.code === 'KeyM') hud.toggleMap();
    if (e.code === 'KeyE' && !player.inXR) {
      if (player.seated) {
        player.stand();
        lock();
      } else {
        const s = nearestSeat(1.8);
        if (s) player.sit(s.vp);
      }
    }
    if (e.code === 'Escape') hud.toggleMap(false);
  });

  // --- Welcome ---------------------------------------------------------------------
  // Every game starts you with the same $2,000 (no daily top-up: nothing carries over).
  night.resetBaseline();
  setTimeout(() => {
    hud.toast(`Welcome to Palazzo Lago · ${money(STARTING_BALANCE)} to play with`, 'win');
  }, 900);
  // Two-step reset (no browser dialogs: they are blocked in embedded viewers).
  const resetBtn = document.getElementById('reset')!;
  let armed = 0;
  resetBtn.addEventListener('click', () => {
    if (bankroll.balance < 100 || performance.now() < armed) {
      armed = 0;
      resetBtn.textContent = 'Reset chips';
      bankroll.reset();
      hud.toast(`Chips reset to ${money(bankroll.balance)}`);
    } else {
      armed = performance.now() + 3000;
      resetBtn.textContent = 'Tap again to reset';
      setTimeout(() => (resetBtn.textContent = 'Reset chips'), 3000);
    }
  });

  // --- Sound -------------------------------------------------------------------
  const musicBtn = document.getElementById('music')!;
  musicBtn.addEventListener('click', () => {
    musicBtn.textContent = sound.toggleMusic() ? 'Music on' : 'Music off';
  });
  const soundBtn = document.getElementById('sound')!;
  soundBtn.addEventListener('click', () => {
    sound.setMuted(!sound.muted);
    soundBtn.textContent = sound.muted ? 'Sound off' : 'Sound on';
  });
  const captionsBtn = document.getElementById('captions')!;
  const showCaptions = () => (captionsBtn.textContent = voices.captions ? 'Captions on' : 'Captions off');
  showCaptions();
  captionsBtn.addEventListener('click', () => {
    voices.setCaptions(!voices.captions);
    showCaptions();
  });
  // Hearing yourself on the pool stage's PA (party/stagemic.ts).
  // Drunk visual effects: full, mild or off (the same setting as the VR menu's).
  const drunkFxBtn = document.getElementById('drunk-fx');
  if (drunkFxBtn) {
    const showFx = () => (drunkFxBtn.textContent = { full: 'Full', mild: 'Mild', off: 'Off' }[player.comfort.drunkFx]);
    showFx();
    drunkFxBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      player.comfort.drunkFx = nextDrunkFx(player.comfort.drunkFx);
      saveComfort(player.comfort);
      showFx();
      vrMenu.redraw();
    });
  }
  const monitorBtn = document.getElementById('stage-monitor')!;
  const showMonitor = () => (monitorBtn.textContent = party.mic.monitor ? 'Monitor on' : 'Monitor off');
  showMonitor();
  monitorBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    party.mic.setMonitor(!party.mic.monitor);
    showMonitor();
    vrMenu.redraw();
  });
  // Show what the mic hears nearby (even when nobody reacts): helps tell whether hearing works.
  const nearHeardBtn = document.getElementById('near-heard-toggle');
  const showNearHeard = () => nearHeardBtn && (nearHeardBtn.textContent = nearMic.showAll ? 'Show heard on' : 'Show heard off');
  showNearHeard();
  nearHeardBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    nearMic.showAll = !nearMic.showAll;
    try {
      localStorage.setItem('palazzo-lago.nearHeard', nearMic.showAll ? 'on' : 'off');
    } catch {
      /* private mode */
    }
    showNearHeard();
  });
  // Walking in place (hand tracking with no controller: headwalk.ts; off by default, the thumb walks), the same setting as the VR menu's.
  const walkInPlaceBtn = document.getElementById('walk-in-place-toggle');
  function showWalkInPlace() {
    if (walkInPlaceBtn) walkInPlaceBtn.textContent = player.comfort.walkInPlace ? 'Walk in place on' : 'Walk in place off';
  }
  showWalkInPlace();
  walkInPlaceBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    player.comfort.walkInPlace = !player.comfort.walkInPlace;
    saveComfort(player.comfort);
    showWalkInPlace();
    vrMenu.redraw();
  });
  // Show mood changes (a tiny face over someone's head when their mood with you changes: moodmark.ts).
  const moodMarksBtn = document.getElementById('mood-marks-toggle');
  function showMoodMarks() {
    if (moodMarksBtn) moodMarksBtn.textContent = player.comfort.moodMarks ? 'Mood changes on' : 'Mood changes off';
  }
  showMoodMarks();
  moodMarksBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    player.comfort.moodMarks = !player.comfort.moodMarks;
    saveComfort(player.comfort);
    moodMarks.enabled = player.comfort.moodMarks;
    showMoodMarks();
    vrMenu.redraw();
  });
  // The evacuation alarm's strobes and flicker (finale/alarm.ts): full, gentle or off.
  const flashesBtn = document.getElementById('alarm-flashes');
  const showFlashes = () => {
    if (flashesBtn) flashesBtn.textContent = { full: 'Full', gentle: 'Gentle', off: 'Off' }[player.comfort.flashes];
  };
  showFlashes();
  flashesBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    player.comfort.flashes = player.comfort.flashes === 'full' ? 'gentle' : player.comfort.flashes === 'gentle' ? 'off' : 'full';
    saveComfort(player.comfort);
    showFlashes();
    vrMenu.redraw();
  });
  const help = document.getElementById('help')!;
  mountBrainSettings(brain, help, () => vrMenu.redraw());
  document.getElementById('help-btn')!.addEventListener('click', () => help.classList.toggle('open'));
  help.addEventListener('click', () => help.classList.remove('open'));
  // Jumping and the pool: splashes, strokes, landings, the underwater look.
  const swim = new SwimFX(scene, camera, sound.listener);
  player.jumpAllowed = () => !hud.station && !areas.bowling.game.stance && (document.getElementById('chat') as HTMLElement | null)?.hidden !== false;
  player.onSplash = (at, k) => {
    sound.play('splash', at, { volume: 0.5 + k * 0.6, rate: 1.1 - k * 0.25 });
    swim.splash(at, k);
    poolSync?.mine(at, k);
  };
  player.onStroke = (at) => {
    sound.play('swim', at, { volume: 0.55, rate: 0.85 + Math.random() * 0.3 });
    swim.ripple(at, 0.45);
  };
  player.onLand = (at, k) => sound.play('land', at, { volume: 0.3 + k * 0.5 });
  player.onStep = (surface, run) => {
    const name = surface === 'carpet' ? 'stepCarpet' : surface === 'stone' ? 'stepStone' : 'stepMarble';
    sound.playLocal(name, (surface === 'carpet' ? 0.45 : 0.3) * (run ? 1.2 : 1), 0.9 + Math.random() * 0.2);
  };
  // (The lake's fountain show is silent: its water sound was loud from the start and is gone for good.)

  // --- VR -------------------------------------------------------------------
  const vrBtn = document.getElementById('vr') as HTMLButtonElement;
  let xrSession: XRSession | null = null;
  async function enterVR() {
    if (!xr || !vrCapable) return;
    if (xrSession) return xrSession.end();
    enter.classList.add('done');
    if (document.pointerLockElement) document.exitPointerLock();
    try {
      xrSession = await xr.requestSession(xrMode!, { optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'] });
    } catch (e) {
      hud.toast(`Couldn't start VR: ${(e as Error).message}`, 'warn');
      return;
    }
    xrSession.addEventListener('end', () => {
      xrSession = null;
      vrBtn.textContent = 'Enter VR';
      player.height.end();
    });
    // The floor: 'local-floor' when the headset has one; otherwise 'local' (the origin at your head as
    // the session starts), and your height is settled for you (xrheight.ts). three.js asks for exactly
    // the type it's set to, and a session without 'local-floor' would fail to start at all.
    let space: FloorSpace = 'local-floor';
    try {
      await xrSession.requestReferenceSpace('local-floor');
    } catch {
      space = 'local';
      console.info('[xr] no local-floor reference space: using local, height calibrated');
    }
    renderer.xr.setReferenceSpaceType(space);
    // In AR the casino still fills the view: clear to the room's own (opaque) background,
    // not to see-through (three.js clears to transparent for passthrough by default).
    if (xrMode === 'immersive-ar') (renderer.xr as unknown as { getEnvironmentBlendMode: () => string }).getEnvironmentBlendMode = () => 'opaque';
    // The framebuffer is sized once per session: the tier's scale, held to its pixel budget.
    const fit = await fitFramebufferScale(renderer, xrSession, quality);
    renderer.xr.setFramebufferScaleFactor(fit.scale);
    await renderer.xr.setSession(xrSession);
    player.height.begin(space);
    // Recentred (the headset's own reset): your height is looked at again.
    renderer.xr.getReferenceSpace()?.addEventListener('reset', () => player.height.recalibrate());
    const fr = (xrSession as XRSession & { frameRate?: number }).frameRate;
    governor.reset(fr ? 1000 / fr : undefined);
    applyGov();
    const layer = renderer.xr.getBaseLayer() as (XRWebGLLayer & { textureWidth?: number; textureHeight?: number }) | null;
    console.info(
      `[quality] ${xrMode} session: framebuffer scale ${fit.scale}` +
        (fit.w1 ? ` (runtime recommends ${fit.w1}×${fit.h1})` : '') +
        (layer ? `, ${layer.framebufferWidth ?? layer.textureWidth}×${layer.framebufferHeight ?? layer.textureHeight}` : '') +
        `, foveation ${renderer.xr.getFoveation() ?? 'n/a'}, ${fr ? `${fr} Hz` : 'frame rate unknown'}, blend ${xrSession.environmentBlendMode ?? 'opaque'}`,
    );
    vrBtn.textContent = 'Exit VR';
    // Head pose is known after the first XR frame; then put the player where they were.
    const where: Viewpoint = { ...lobby, position: player.feet(), yaw: player.rig.rotation.y };
    setTimeout(() => {
      player.place(where);
      player.current = null;
      crew.regroup();
    }, 120);
  }
  if (vrCapable) {
    vrBtn.hidden = false;
    vrBtn.addEventListener('click', () => void enterVR());
  }

  // Portrait phones get a taller field of view so you still see the room, not a slice.
  const post = new PostFX(renderer, scene, camera, quality);
  // The drinks you've had (buzz.ts in lounge.buzz): your view, your legs, the meter, being sick (drunk.ts).
  const drunk = new Drunk({
    buzz: lounge.buzz,
    camera,
    player,
    hands,
    hud,
    sound,
    post,
    crewSay: (lines) => crew.sayOwn(lines),
    remark: (p, m) => dialogue.remark(p, m),
    people: () => crowd.people,
    canvas: renderer.domElement,
    storage: (() => {
      try {
        return localStorage;
      } catch {
        return null;
      }
    })(),
  });
  const fitCamera = () => {
    camera.aspect = innerWidth / innerHeight;
    const hfov = 74;
    const v = (2 * Math.atan(Math.tan((hfov * Math.PI) / 360) / camera.aspect) * 180) / Math.PI;
    camera.fov = THREE.MathUtils.clamp(v, 58, 92);
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    post?.setSize(innerWidth, innerHeight);
  };
  addEventListener('resize', fitCamera);
  fitCamera();

  // VR: the frame-time governor (governor.ts) steps the cost down when the headset keeps
  // missing frames: viewport scale, shadow map updates, far small details.
  const governor = new FrameGovernor();
  const baseDetail = { k: 0, far: 0 };
  let govLast = 0;
  function applyGov() {
    const st = governor.step;
    viewportScaler.scale = st.viewport;
    if (quality.shadows) {
      renderer.shadowMap.autoUpdate = st.shadows;
      if (!st.shadows) renderer.shadowMap.needsUpdate = true;
    }
    if (baseDetail.k) {
      culler.detailK = baseDetail.k * st.detail;
      culler.detailKFar = baseDetail.far * st.detail;
    }
  }
  const governXR = (nowMs: number) => {
    const ms = govLast ? nowMs - govLast : 0;
    govLast = nowMs;
    if (!renderer.xr.isPresenting) {
      if (governor.level) {
        governor.reset();
        applyGov();
      }
      govLast = 0;
      return;
    }
    const lv = governor.sample(ms);
    if (lv !== null) {
      applyGov();
      console.info(`[quality] VR frame governor: level ${lv}/${governor.maxLevel} (viewport ${governor.step.viewport}${viewportScaler.supported === false ? ', not supported here' : ''}, display ~${Math.round(1000 / governor.periodMs)} Hz)`);
    }
  };

  // Adaptive resolution: drop the render scale if the frame rate sags, raise it when there's room.
  let pixelRatio = quality.pixelRatio;
  let fpsFrames = 0,
    fpsSince = performance.now(),
    goodFor = 0;
  const adapt = () => {
    fpsFrames++;
    const now = performance.now();
    if (now - fpsSince < 1500) return;
    const fps = (fpsFrames * 1000) / (now - fpsSince);
    fpsFrames = 0;
    fpsSince = now;
    if (renderer.xr.isPresenting || document.hidden) return;
    if (fps < 34 && pixelRatio > quality.minPixelRatio) {
      pixelRatio = Math.max(quality.minPixelRatio, pixelRatio - 0.15);
      renderer.setPixelRatio(pixelRatio);
      post.setSize(innerWidth, innerHeight);
      goodFor = 0;
    } else if (fps > 55 && pixelRatio < quality.pixelRatio && ++goodFor >= 3) {
      pixelRatio = Math.min(quality.pixelRatio, pixelRatio + 0.1);
      renderer.setPixelRatio(pixelRatio);
      post.setSize(innerWidth, innerHeight);
      goodFor = 0;
    }
  };

  // On-screen controls for the game you are at (all screens; essential on phones).
  const rouletteControls = (): Control[] => {
    const betting = roulette.game.phase === 'betting';
    const has = roulette.game.bets.size > 0;
    return [
      ...CHIP_DENOMS.map((d) => ({
        id: `chip${d}`,
        label: chipLabel(d),
        kind: 'chip' as const,
        color: CHIP_COLORS[d],
        active: roulette.chip === d,
        onPress: () => roulette.selectChip(d),
      })),
      { id: 'undo', label: 'Undo', disabled: !roulette.canUndo, onPress: () => roulette.undo() },
      { id: 'clear', label: 'Clear', disabled: !betting || !has, onPress: () => roulette.clear() },
      { id: 'rebet', label: 'Rebet', disabled: !roulette.game.canRebet, onPress: () => roulette.rebet() },
      { id: 'double', label: '×2', disabled: !betting || !has, onPress: () => roulette.double() },
      {
        // No need to spin: the croupier does when he sees you're ready. This just tells him you are.
        id: 'spin',
        label: !betting ? '…' : roulette.bettingOpen ? 'READY' : 'NO MORE BETS',
        sub: has ? `bet ${money(roulette.game.totalBet)} · croupier spins` : 'croupier spins',
        kind: 'primary',
        disabled: !roulette.bettingOpen || !has,
        onPress: () => roulette.ready(),
      },
    ];
  };
  const crapsControls = (): Control[] => {
    // A chip in the middle waiting for its call: the calls (click, the pad's D-pad, or the key shown).
    if (craps.awaitingCall) {
      const waiting = craps.desk.waiting();
      return [
        { id: 'callhdr', label: 'Call your bet', sub: waiting ? `${money(waiting.amount)} chip in the middle` : '', disabled: true, onPress: () => {} },
        ...CALL_MENU.map((m, i) => ({ id: `call${i}`, label: m.label, sub: m.keyLabel, onPress: () => craps.callBet(m.call) })),
        { id: 'callback', label: 'Back', sub: '⌫ take it back', onPress: () => craps.takeBackCall() },
      ];
    }
    return crapsBetControls();
  };
  const crapsBetControls = (): Control[] => [
    ...CHIP_DENOMS.map((d) => ({
      id: `chip${d}`,
      label: chipLabel(d),
      kind: 'chip' as const,
      color: CHIP_COLORS[d],
      active: craps.chip === d,
      onPress: () => craps.selectChip(d),
    })),
    { id: 'undo', label: 'Undo', disabled: !craps.canUndo, onPress: () => craps.undo() },
    { id: 'clear', label: 'Down', sub: 'take bets down', disabled: !craps.canClear, onPress: () => craps.clear() },
    { id: 'odds', label: 'Odds', sub: '3-4-5x', disabled: !craps.canOdds, onPress: () => craps.maxOdds() },
    { id: 'toss', label: 'Toss', sub: 'X · call a bet', disabled: bankroll.balance < craps.chip, onPress: () => tossChip() },
    {
      id: 'roll',
      label: craps.phase === 'betting' ? 'ROLL' : '…',
      sub: craps.game.point ? `point ${craps.game.point}` : 'come-out',
      kind: 'primary',
      disabled: !craps.canRoll,
      onPress: () => craps.throwDice(),
    },
  ];
  const piggyControls = (m: PiggyMachineView): Control[] => {
    const idle = m.canChangeBet;
    return [
      { id: 'info', label: 'Info', active: m.mode === 'info', disabled: !idle && m.mode !== 'info', onPress: () => m.toggleInfo() },
      { id: 'bet-', label: '−', sub: 'bet', disabled: !idle, onPress: () => m.changeBet(-1) },
      { id: 'betv', label: money(m.bonusBet), sub: 'per spin', disabled: true, onPress: () => {} },
      { id: 'bet+', label: '+', sub: 'bet', disabled: !idle, onPress: () => m.changeBet(1) },
      { id: 'max', label: 'Max', disabled: !idle, onPress: () => m.maxBet() },
      { id: 'spin', label: m.spinLabel, sub: m.spinSub, kind: 'primary', disabled: !m.spinEnabled, onPress: () => m.onSpinPressed() },
    ];
  };
  const slotControls = (m: SlotMachineView): Control[] => {
    const idle = m.mode !== 'spinning' && m.game.phase === 'idle';
    return [
      { id: 'info', label: 'Info', active: m.mode === 'info', disabled: m.mode === 'spinning' || m.mode === 'pick', onPress: () => m.toggleInfo() },
      { id: 'bet-', label: '−', sub: 'bet', disabled: !idle, onPress: () => m.changeBet(-1) },
      { id: 'betv', label: money(m.game.phase === 'freeSpins' ? m.game.freeSpinBet : m.game.bet), sub: 'per spin', disabled: true, onPress: () => {} },
      { id: 'bet+', label: '+', sub: 'bet', disabled: !idle, onPress: () => m.changeBet(1) },
      { id: 'max', label: 'Max', disabled: !idle, onPress: () => m.maxBet() },
      {
        id: 'spin',
        label: m.mode === 'spinning' ? 'STOP' : m.game.phase === 'freeSpins' ? 'FREE' : 'SPIN',
        sub: m.mode === 'pick' ? 'pick on screen' : m.game.phase === 'freeSpins' ? `${m.game.freeSpinsLeft} left` : '',
        kind: 'primary',
        disabled: m.mode === 'pick',
        onPress: () => m.onSpinPressed(),
      },
    ];
  };
  let finaleSeen = false;

  // --- Game controllers (Xbox / PlayStation / standard pads): gamepad.ts, padwire.ts ----
  const pad = setupGamepad({
    player,
    interaction,
    hud,
    camera,
    scene,
    renderer,
    started: () => enter.classList.contains('done'),
    nearSeat: () => !!nearestSeat(1.8),
    fight: () => fights.active,
    holding: () => loose.holding || lounge.holdingDrink,
    canSlap: () => !!fights.slapTarget() || !!boxing?.canSlap(),
    bowling: () => !!areas.bowling.game.stance,
    toss: () => hud.station === 'craps' && !loose.holding && !lounge.holdingDrink,
    replies: () => dialogue.replyCount,
    replyEngaged: (on) => (dialogue.replyHover = on),
    goals: () => goalsBoard?.current ?? null,
    goalsOpen: () => !!goalsBoard?.open,
    toggleGoals: (open) => goalsBoard?.toggle(open),
    closeChat: () => closeChat(),
    toast: (t) => hud.toast(t, 'info'),
  });
  (window as unknown as { casino: Record<string, unknown> }).casino.pad = pad;

  // --- Screens: look by moving the phone, your hands in view, the phone's action buttons --------
  firstPerson = setupFirstPerson({
    camera,
    scene,
    player,
    interaction,
    fights,
    lounge,
    loose,
    touch: isTouch,
    touchRoot: document.getElementById('touch')!,
    live: () => enter.classList.contains('done') && !inOpening() && chatForm.hidden && !help.classList.contains('open') && !document.getElementById('nav')?.classList.contains('open') && !document.body.classList.contains('arc-on'),
    handsAllowed: () => enter.classList.contains('done') && !inOpening() && !cutscene?.inCar && !player.lying && !document.body.classList.contains('arc-on') && hud.station !== 'piano' && !player.seated?.id.startsWith('band'),
    canJump: () => !player.seated && !hud.station && player.jumpAllowed(),
    friendFace: () => boxing?.slapAt() ?? null,
    friendJab: () => boxing?.jab(),
    friendNear: (range) => {
      const me = player.feet();
      let best: Person | null = null,
        bd = range;
      for (const f of session?.friendList() ?? []) {
        const p = f.person;
        if (!p) continue;
        const dd = Math.hypot(p.pos.x - me.x, p.pos.z - me.z);
        if (dd < bd) (bd = dd), (best = p);
      }
      return best;
    },
    offer: (k) => session?.offer(k),
    waveBack: (p) => dialogue.gesture(p, 'wave'),
    toast: (t) => hud.toast(t, 'info'),
  });
  if (selfBody.skin) firstPerson.hands.setSkin(selfBody.skin);
  (window as unknown as { casino: Record<string, unknown> }).casino.firstPerson = firstPerson;

  // --- Frame loop --------------------------------------------------------------
  const timer = new THREE.Timer();
  const stats = new URLSearchParams(location.search).has('stats') ? document.getElementById('stats') : null;
  let frames = 0,
    since = performance.now();
  let first = true;
  const head = new THREE.Vector3();
  const viewFrustum = new THREE.Frustum();
  const viewMat = new THREE.Matrix4();
  let casinoThings: THREE.Object3D[] | null = null;
  const inSuiteX = (x: number) => x > 500;
  const inResortX = (x: number) => x < 500 && !onPromenade(x) && !onBowling(x);
  // Zone culling: only draw the parts of the resort you could possibly see from here.
  // The areas by name, remembered (looking them up every frame walked the whole scene: named.ts).
  const byName = namedLookup(scene);
  const zoneCulling = (feet: THREE.Vector3) => {
    if (!casinoThings) {
      casinoThings = scene.children.filter(
        (o) => o.type === 'Group' && !o.name && o !== player.rig && o !== crowd.group && o !== selfBody.root && Math.abs(o.position.x) < 18 && Math.abs(o.position.z) < 14,
      );
    }
    {
      const fx = feet.x;
      const show = (name: string, v: boolean) => {
        const g = byName(name);
        if (g && g.visible !== v) g.visible = v;
      };
      const inSuite = fx > 500;
      // The Promenade is far out west, a floor of its own: nothing else is drawn from there, nor it from anywhere else.
      const inProm = onPromenade(fx);
      // So is the front entrance (out east): the lobby and the driveway, the Strip all round.
      const inEnt = onEntrance(fx);
      // And Palazzo Lanes (out west, short of the Promenade): the lanes, the lounge, the bar.
      const inBowl = onBowling(fx);
      const away = inSuite || inProm || inEnt || inBowl;
      const onDeck = fx > 21 && feet.z < -0.2 && !away;
      show('suite', inSuite);
      show('promenade', inProm);
      show('entrance', inEnt);
      show('bowling', inBowl);
      show('skyline', !away);
      show('party-lights', !away);
      // Loose things lying about elsewhere (chips, bottles): only the kinds with some up here.
      // (And in the resort, not the Promenade's food and merch: lying about up there, they cost a draw each down here.)
      loose.cullTo(inProm ? onPromenade : inSuite ? inSuiteX : inEnt ? onEntrance : inBowl ? onBowling : inResortX);
      show('pool', !away && fx > 16);
      // The hotel corridor opens off the casino's east wall: draw it from anywhere you can see down it
      // (it used to switch on only east of x = 4, so from most of the floor the hallway was a dark void).
      show('hotel', !away);
      show('casino', !away && !onDeck);
      const inCasino = !away && !onDeck;
      for (const o of casinoThings) if (o.visible !== inCasino) o.visible = inCasino;
      // The poker room's furniture, table and lights: from anywhere on the floor (its doorway is in view
      // from most of it; hiding the inside east of x = 3 left an empty dark room behind the door).
      const pokerOn = inCasino;
      if (pokerRoom.interior.visible !== pokerOn) pokerRoom.interior.visible = pokerOn;
    }
  };
  // Portal and detail culling (cull.ts): what's behind the walls and doorways from where your eye
  // is (the casino floor from the lobby, a lift cab or the poker room), and tiny detail far away.
  const culler = resortCuller(
    areas.elevators.cars,
    () => scene.children,
    (o) => o === player.rig || o === crowd.group || o === selfBody.root || o.name === 'skyline' || o.name === 'suite' || o.name === 'promenade',
  );
  // Tiny far detail: a little more of it on the lighter tiers (fewer pixels per degree anyway).
  culler.detailK = quality.name === 'desktop' ? 0.005 : quality.name === 'quest3' ? 0.01 : 0.011;
  culler.detailKFar = quality.name === 'desktop' ? 0.008 : quality.name === 'quest3' ? 0.015 : 0.018;
  baseDetail.k = culler.detailK;
  baseDetail.far = culler.detailKFar;
  crowd.occluded = (p) => !culler.sees(p.x, p.y + 1, p.z, 1.1);
  // Things three never frustum culls (their extent moves about) get a world sphere they stay within:
  // the pool party's beams, lasers and records, and the fountain show out on the lake.
  const cullHint = (o: THREE.Object3D | undefined, x: number, y: number, z: number, r: number) =>
    o?.traverse((c) => {
      if (!c.frustumCulled) c.userData.cullSphere = new THREE.Sphere(new THREE.Vector3(x, y, z), r);
    });
  for (const name of ['party-lights', 'pool-stage', 'dj-decks']) cullHint(scene.getObjectByName(name), 42, 10, -18, 42);
  cullHint(casino.fountainAnchor, 0, 8, -46, 54);
  const eye = new THREE.Vector3();
  const zoneForCapture = (feet: THREE.Vector3) => {
    culler.clear();
    zoneCulling(feet);
  };
  // While an area is being lit in the background the world is mid-change (people hidden, other areas
  // shown), so the game holds: behind the menu the last frame stays up; in the game a quiet dark
  // room with a line of text (head-tracked, so VR stays comfortable).
  let lightingBusy = false;
  const holdScene = new THREE.Scene();
  holdScene.background = new THREE.Color(0x0b0806);
  const holdCanvas = document.createElement('canvas');
  holdCanvas.width = 1024;
  holdCanvas.height = 128;
  const holdTex = new THREE.CanvasTexture(holdCanvas);
  holdTex.colorSpace = THREE.SRGBColorSpace;
  const holdPanel = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.2), new THREE.MeshBasicMaterial({ map: holdTex, transparent: true, toneMapped: false }));
  holdScene.add(holdPanel);
  const holdText = (t: string) => {
    const g = holdCanvas.getContext('2d')!;
    g.clearRect(0, 0, 1024, 128);
    g.fillStyle = '#e8d3a3';
    g.font = 'italic 52px Georgia, serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(t, 512, 64);
    holdTex.needsUpdate = true;
  };
  const holdFrame = () => {
    // 2 m ahead of where you look, level.
    const p = camera.getWorldPosition(new THREE.Vector3());
    const d = camera.getWorldDirection(new THREE.Vector3()).setY(0);
    if (d.lengthSq() < 1e-4) d.set(0, 0, -1);
    d.normalize();
    holdPanel.position.copy(p).addScaledVector(d, 2);
    holdPanel.lookAt(p.x, holdPanel.position.y, p.z);
    renderer.render(holdScene, camera);
  };
  holdText('Lighting the rooms…');
  // Each area's own reflections, captured once behind the loading screen (people and your body hidden).
  {
    const AREA_NAMES: Record<string, string> = { casino: 'the casino floor', hotel: 'the hotel lobby', terrace: 'the terrace and fountains', pool: 'the pool deck', suite: 'the suite', promenade: 'the Promenade', entrance: 'the front entrance', bowling: 'Palazzo Lanes' };
    // Every area is lit here, behind the loading screen (where you start first), with the bar
    // showing each one: nothing is left to do after you go in.
    const startZone = envZoneAt(player.feet());
    const zones = [startZone, ...(['casino', 'hotel', 'terrace', 'pool', 'suite', 'promenade', 'entrance', 'bowling'] as EnvZone[]).filter((z) => z !== startZone)];
    const t0 = performance.now();
    for (const [i, zone] of zones.entries()) {
      loadProgress(0.55 + (0.45 * i) / zones.length, `Step 3 of 3 · Lighting ${AREA_NAMES[zone] ?? zone} (${i + 1} of ${zones.length})`);
      try {
        await casino.captureReflections(zoneForCapture, [crowd.group, player.rig, selfBody.root], zone);
      } catch (e) {
        // Keep the generic HDRI reflections rather than fail to open.
        console.warn('reflection capture failed', zone, e);
      }
    }
    const ms = performance.now() - t0;
    (window as unknown as { __envCaptureMs: number }).__envCaptureMs = Math.round(ms);
    console.info(`reflections captured in ${Math.round(ms)} ms`);
    zoneCulling(player.feet());
    loadProgress(1, 'Ready');
  }
  const walkCheck = { left: 0, t: 0 };
  renderer.setAnimationLoop(() => {
    timer.update();
    player.frame++;
    if (lightingBusy) {
      // Behind the menu: keep the last frame. In the game (or VR): the holding room.
      if (enter.classList.contains('done') || renderer.xr.isPresenting) {
        if (renderer.xr.isPresenting) renderer.xr.updateCamera(camera);
        holdFrame();
      }
      return;
    }
    const dt = Math.min(timer.getDelta(), 0.05);
    const t = timer.getElapsed();
    governXR(performance.now());
    if (renderer.xr.isPresenting) {
      renderer.xr.updateCamera(camera);
      // (Your height is only measured from a real, positionally tracked head: xrheight.ts.)
      const fr = renderer.xr.getFrame(),
        ref = renderer.xr.getReferenceSpace();
      const pose = fr && ref ? fr.getViewerPose(ref) : null;
      player.headTracked = !!pose && !pose.emulatedPosition;
    }
    pad.update(dt);
    interaction.update();
    player.frameTime = t;
    player.update(dt, interaction);
    // The opening (cutscene/): it starts as you step in, and while you're in the limo it places your rig.
    if (openingPending && cutscene) {
      const joining = openingPending.joining;
      openingPending = null;
      cutscene.start();
      joinWatch = joining ? 6 : 0;
    }
    if (joinWatch > 0) {
      joinWatch -= dt;
      // A friend's been playing a while: the night's under way, so no opening for you (straight to the curb).
      if (session?.friendStates().some((f) => (f.state.pt ?? 0) > 20)) {
        joinWatch = 0;
        cutscene?.lateJoin();
      }
    }
    cutscene?.update(dt);
    if (walkCheck.left > 0 && renderer.xr.isPresenting) {
      // Walking with the thumb and in place, live (the VR menu's check): for tuning on a headset.
      walkCheck.left -= dt;
      if ((walkCheck.t += dt) >= 1) {
        walkCheck.t = 0;
        // The thumb (thumbwalk.ts: what it reads, or why it's still) and walking in place (headwalk.ts).
        const why = player.headWalkWhy();
        const bob = why ? `Walk in place (bob) is off: ${why}` : player.headWalk.describe();
        hud.vrInfo(xrLoco.handsOnly() ? `${xrLoco.thumb.describe()} · ${bob}` : bob);
      }
    }
    {
      // Stopped on the bed: you lie down (bed.ts).
      const st = player.stool;
      const spot = lieTrigger.update(dt, { lying: !!player.lying, onBed: st && st.kind === 'bed' ? st : null, speed: player.speed });
      if (spot) player.lieDown(spot);
    }
    player.rig.updateMatrixWorld(true);
    // Again, now the rig has moved: the frame is drawn from the XR cameras placed here, and everything
    // that follows you (your body, hands, held things) is placed from where the rig is now. Placed only
    // before the move, a run drew your body 4 cm (a frame's travel) ahead of the eyes you saw it from.
    if (renderer.xr.isPresenting) renderer.xr.updateCamera(camera);
    camera.getWorldPosition(head);
    hands.head.copy(head);
    hands.update();
    if (player.inXR) {
      faceHits.beginFrame(t);
      sampleHands(faceHits, hands, handIsFist);
    }
    // Your bag after your hands (it follows the one on its handle), friends' with theirs.
    // (In the limo your bag waits at the curb, out of sight: cutscene/.)
    if (!cutscene?.inCar) luggage.update(dt);
    bagSync?.update(dt);
    crowd.obstacles = bagSpots.get();
    const feet = player.feet();

    // Which game are you at? Sitting, or standing close in VR / free mode. Measured where you stand
    // (your body, not your leaning head), and while you're engaged at a station you stay at its game.
    const stand = player.standPoint();
    let at = player.seated?.id ?? nearestSeat(player.inXR ? 1.6 : 1.3, stand)?.vp.id ?? (player.inXR && craps.atRail(stand) ? 'craps' : null);
    if (!at && player.station.engaged && hud.station) at = hud.station;
    if (at !== hud.station) hud.setStation(at);
    updateTablePointer(dt);
    // Where you are, with some slack (presence.ts): stepping back, leaning, looking round isn't leaving.
    presence.update(dt, stand.x, stand.z, areas.where(stand));
    visit.update(dt, hud.station ?? (player.station.engaged ? player.station.engaged.key : null) ?? presence.hereKey(stand.x, stand.z));
    if (!player.inXR) {
      let label = interaction.hoverLabel();
      if (!label && !player.seated) {
        const s = nearestSeat(1.8);
        if (s) label = `E · ${s.label}`;
      }
      hud.setAim(player.pointerLocked || pad.active, pad.active ? padHint(label) : label);
    }

    roulette.update(dt);
    craps.update(dt);
    diceCam.update(dt, player.inXR);
    session?.update(dt);
    // The room's scoreboard and where everyone is (twice a second on screen; the wrist menu once a second).
    if (session && (boardT -= dt) <= 0) {
      boardT = 0.5;
      showBoard();
      if (player.inXR && (wristT = (wristT + 1) % 2) === 0) vrMenu.redrawRoom();
    }
    // The watch's wallet page follows the table (bets, spins, rolls) twice a second while it's open.
    if (player.inXR && (walletT -= dt) <= 0) {
      walletT = 0.5;
      vrMenu.redrawChips();
    }
    drinkSync?.update();
    photoCams.update(dt);
    photoSync?.update(dt);
    arrivalGuide.update(dt);
    missionFx.update(dt);
    goalsBoard?.update(dt);
    looseSync?.update();
    crewSync?.update(dt);
    suiteSync?.update();
    if (session) wearView.update(session.friendList());
    casinoNet?.update(dt);
    boxing?.update(dt);
    mirror?.update(dt);
    // Walk up to craps in VR and the stickman slides you the dice.
    if (hud.station === 'craps') craps.standAt(stand);
    if (player.inXR && hud.station === 'craps' && craps.offerDice(stand, visit.may('dice'))) visit.did('dice');
    // Your hands on a screen (fphands.ts) and the phone's buttons, before the body (its arms reach them).
    firstPerson?.update(dt);
    {
      const on = player.inXR;
      hands.showControllers(!on);
      const fp = !on && firstPerson?.hands.visible ? firstPerson.hands : null;
      if (on) {
        // Your hands first (they sit on the controllers), then the body's arms reach them.
        hands.poseHands(fingerPoses());
        const head = camera.getWorldPosition(new THREE.Vector3());
        const camQ = camera.getWorldQuaternion(new THREE.Quaternion());
        const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camQ);
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camQ);
        selfBody.update(dt, { on, head, dir, up, floorY: player.floorY, hands: { l: hands.wrist('left'), r: hands.wrist('right') }, poses: fingerPoses(), wrists: { l: hands.wristPose('left'), r: hands.wristPose('right') }, speed: player.swimming ? Math.max(player.speed, player.swimSpeed) : player.speed, move: player.moveDir, swim: player.swimming ? 1 : 0, seat: player.stool, eyeY: party.selfEye(head.y), crouch: player.crouch.drop, lean: session?.selfLean() ?? drunk.selfLean(dir), lie: lieFor() });
      } else if (fp && !player.seated) {
        // On a screen with your hands showing: your body under you as in VR, its arms reaching your hands.
        const head = camera.getWorldPosition(new THREE.Vector3());
        const camQ = camera.getWorldQuaternion(new THREE.Quaternion());
        const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camQ);
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camQ);
        const wl = fp.wrist('l'),
          wr = fp.wrist('r');
        selfBody.update(dt, { on: true, head, dir, up, floorY: player.floorY, hands: { l: wl?.p ?? null, r: wr?.p ?? null }, poses: { l: fp.fingers('l'), r: fp.fingers('r') }, wrists: { l: wl, r: wr }, speed: player.swimming ? Math.max(player.speed, player.swimSpeed) : player.speed, move: player.moveDir, swim: player.swimming ? 1 : 0, seat: player.stool, crouch: player.crouch.drop, lie: lieFor() });
      } else if (shopMirror.wantsSelf || photoCams.wantsSelf) {
        // On a screen in the boutique: your body, posed for its mirror only (shopmirror.ts shows it there).
        const head = camera.getWorldPosition(new THREE.Vector3());
        const camQ = camera.getWorldQuaternion(new THREE.Quaternion());
        const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camQ);
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camQ);
        selfBody.update(dt, { on: true, head, dir, up, floorY: player.floorY, hands: { l: null, r: null }, poses: { l: [...OPEN] as FingerPose, r: [...OPEN] as FingerPose }, speed: player.speed, seat: player.stool, crouch: player.crouch.drop, lie: lieFor() });
        selfBody.root.visible = false;
      } else selfBody.update(dt, { on: false, head: new THREE.Vector3(), dir: new THREE.Vector3(0, 0, 1), floorY: 0, hands: { l: null, r: null }, poses: { l: [...OPEN] as FingerPose, r: [...OPEN] as FingerPose }, speed: 0 });
      // The watch after the body: it's worn on the forearm as posed this frame.
      // In the limo: no body of yours (it would stand through the seat); your hands and the watch stay.
      if (cutscene?.inCar) selfBody.root.visible = false;
      watch.update(dt, player.inXR);
      // Dabbing on a screen: your view tucks down into the elbow for the beat (never in VR: the headset is your head).
      const dab = selfBody.dabbing;
      if (!on && dab > 0) {
        camera.rotation.x -= 0.3 * dab;
        camera.rotation.z -= 0.15 * dab;
      }
    }
    for (const m of machines) m.update(dt);
    piggy.update(dt);
    slotRows.update(t, feet, camera);
    // Blackjack: which seat you're on (sat down, or walked onto the stool), your rack and your hand signals.
    {
      const m = /^bj(\d)s(\d)$/.exec(player.seated?.id ?? '');
      const stool = player.stool;
      blackjacks.forEach((b, i) => {
        let k: number | null = m && Number(m[1]) === i ? Number(m[2]) : null;
        if (k === null && stool) {
          for (let j = 0; j < 7; j++) {
            const sp = b.seatPos(j).pos;
            if (Math.hypot(sp.x - stool.x, sp.z - stool.z) < 0.12) k = j;
          }
        }
        b.setLocal(k);
        b.showRack(player.inXR);
        if (player.inXR && b.mySeat !== null) {
          const poses = fingerPoses();
          for (const side of ['left', 'right'] as const) {
            const h = hands.hands.find((x) => x.ctrl.userData.handedness === side);
            if (!h || h.held || h.ctrl.userData.connected === false) continue;
            const pose = poses[side === 'left' ? 'l' : 'r'];
            const open = 1 - (pose[1] + pose[2] + pose[3] + pose[4]) / 4;
            h.grip.updateMatrixWorld(true);
            const palm = h.grip.visible ? new THREE.Vector3().setFromMatrixPosition(h.grip.matrixWorld) : null;
            b.handInput(side, hands.fingertip(side), palm, open, t, interaction.tableAiming(side));
          }
        }
      });
    }
    for (const b of blackjacks) b.update(dt, feet);
    // Poker: your chair (sat down, or walked onto it), the rack, your hands over the felt.
    {
      const m = /^pk(\d)$/.exec(player.seated?.id ?? '');
      let k: number | null = m ? Number(m[1]) : null;
      const stool = player.stool;
      if (k === null && stool) pokerRoom.seats.forEach((sp, j) => Math.hypot(sp.pos.x - stool.x, sp.pos.z - stool.z) < 0.12 && (k = j));
      poker.setLocal(k);
      poker.showRack(player.inXR);
      if (player.inXR && poker.mySeat !== null) {
        const poses = fingerPoses();
        for (const side of ['left', 'right'] as const) {
          const h = hands.hands.find((x) => x.ctrl.userData.handedness === side);
          if (!h || h.held || h.ctrl.userData.connected === false) continue;
          const pose = poses[side === 'left' ? 'l' : 'r'];
          const open = 1 - (pose[1] + pose[2] + pose[3] + pose[4]) / 4;
          h.grip.updateMatrixWorld(true);
          const palm = h.grip.visible ? new THREE.Vector3().setFromMatrixPosition(h.grip.matrixWorld) : null;
          poker.handInput(side, hands.fingertip(side), palm, open, t, isPointing(pose), interaction.tableAiming(side));
        }
      }
      poker.update(dt, feet, camera);
      pokerRoom.update(t);
    }
    lounge.update(dt);
    drunk.update(dt);
    piano?.update(dt);
    pianoSync?.update(dt);
    throwables.update(dt);
    drinkPhysics.update(dt);
    loose.update(dt);
    stock.update(dt);
    thefts.update(dt);
    // Moods: the drift and late joiners' snapshot (host or alone), and everyone's face showing theirs.
    moods.update();
    moodSyncT -= dt;
    if (moodSyncT <= 0) {
      moodSyncT = 0.5;
      for (const p of crowd.people) if (p.uid >= 0) p.mood = moods.get(p.uid);
      for (const p of crowd.people) if (p.uid >= 0) dialogue.offers.mood(p, p.mood >= 8, p.mood <= 3);
    }
    {
      const now = [craps.chip, roulette.chip, ...blackjacks.map((b) => b.chip)].join();
      if (now !== seenChips) {
        seenChips = now;
        chipSystem.armed = true;
        betChip = tableChip();
      }
      chipSystem.update(dt);
    }
    foodCourt.update(dt);
    boutique.update(dt);
    wardrobe.update();
    shopMirror.update();
    arcade?.update(dt);
    napkins ??= new Napkins({ loose, throwables, drinkPhysics, sound, crowd, camera, onDab: (p) => (p.attendUntil = Math.min(p.attendUntil, crowd.now + 0.5)) });
    napkins.update(dt);
    hints.update(dt);
    // Your left hand's two essentials, taught once each (onboard.ts): the watch's goals, the palm's money.
    onboard.update(dt, {
      playing: enter.classList.contains('done') && !inOpening(),
      busy: fights.active || !!hints.queue.current || replyPrompt.up || !!lastNight.introRunning,
      usedGoals: player.inXR ? watch.lookedAt : !!goalsBoard?.open,
      usedMoney: player.inXR ? !!chips?.tray.open : BET_STATION.test(hud.station ?? ''),
      nearTable: BET_STATION.test(hud.station ?? ''),
      goalDone: goalJustDone,
    });
    goalJustDone = false;
    // Things you throw that hit someone: a thump, and they let you know about it.
    for (const b of loose.sim.bodies) {
      if (!b.awake || !b.mine || b.held || b.v.lengthSq() < 4) continue;
      const who = drinkPhysics.personAt(b.pos);
      if (!who || hitBy.get(b) === who) continue;
      hitBy.set(b, who);
      sound.play('punch', b.pos, { volume: 0.35, rate: 1.4 });
      who.gaspT = Math.max(who.gaspT, 0.8);
      b.v.multiplyScalar(-0.3);
      reactTo(who, 'hit');
      fights.provoke(who, 'hit', Math.min(1, b.v.length() / 8));
    }
    bodies.update(dt);
    fights.update(dt);
    // Fight mode's slow-motion beat and hit-stop: the people slow down, never your view.
    const peopleDt = dt * fights.timeScale;
    // And its music ducks the world's (the pool party's decks read this too).
    sound.worldDuck = fights.musicDuck;
    party.update(dt, {
      feet,
      head,
      hands: player.inXR ? { l: hands.wrist('left'), r: hands.wrist('right') } : null,
      xr: player.inXR,
      dancingAllowed: !player.seated && !player.stool && !player.lying && !player.swimming,
      atConsole: player.station.engaged?.kind === 'dj booth',
    });
    bandPlay?.update(dt);
    bandSync?.update(dt);
    {
      const db = party.deskBob();
      player.danceBob = db.bob;
      player.danceRoll = db.roll;
    }
    npcLifts?.update(dt);
    // What the view takes in (people outside it wait to be posed until they're seen): not while a
    // camera in your hand or the boutique's mirror draws the room from somewhere else as well.
    if (photoCams.live || shopMirror.glass.visible) crowd.view = null;
    else {
      camera.updateMatrixWorld();
      viewFrustum.setFromProjectionMatrix(viewMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      crowd.view = viewFrustum;
    }
    crowd.update(peopleDt, t, feet, head);
    faces.update(dt, t, crowd.people, head);
    mouths().update(dt);
    beachBalls.update(dt);
    poolSync?.update(dt);
    casino.update(t, feet);
    areas.update(dt, t, feet);
    swim.update(dt, player.underwater);
    zoneCulling(feet);
    hud.update(camera);
    crew.update(dt);
    dialogue.update(dt);
    // (The mic's level meter opens only once the mic is allowed and someone's near: it never asks.)
    {
      const voiceOn = voicePref() !== 'off' && !(session?.voice.enabled && session.voice.muted);
      if (voiceOn && (nearListen.target || dialogue.inConversation)) micMeter.ensure(() => (session?.voice.micStream ? Promise.resolve(session.voice.micStream) : listener.meterStream()));
      const level = micMeter.level();
      attention.update(dt, voiceOn ? level : 0);
    }
    nearListen.update();
    {
      // The mic cue on the listener's chest; the HUD's own cue (bottom pill, VR strip, corner dot) only when they're out of view.
      const cue = dialogue.micCue;
      const pick = micTarget<Person>({ convo: dialogue.talkingWith, cue: cue.state, near: { target: nearListen.target, indicator: nearListen.indicator } });
      const onChest = chestMic.update(dt, pick, cue.hearing || listener.hearing, camera);
      dialogue.cueOnChest = onChest && !!dialogue.talkingWith;
      nearMic.update(dt, onChest && !dialogue.talkingWith ? 'off' : nearListen.indicator, camera, player.inXR);
    }
    moodBody.update(dt);
    moodMarks.update(dt, camera);
    voices.update();
    night.update(dt);
    celebrations.update(dt);
    lastNight.update(dt);
    // The ending, the implosion with it (one instance, the finale's own: finale.implosion).
    finaleFrame?.(dt);
    adapt();

    // No floating panels over the tables: in VR the wallet on your watch has the controls.
    roulette.setPanelVisible(false);
    craps.setPanelVisible(false);
    // Game controls, the touch context button, and seated state for the layout.
    document.body.classList.toggle('seated', !!player.seated);
    // Walk up and play: the game's controls show as soon as you're at it, sitting or not
    // (on screen along the bottom; in VR on the watch's Chips page).
    stationControls = (): Control[] | null => {
      const station = hud.station;
      // VR: you sit by being on the stool, so SIT (the table pointer's panel, the watch) puts you on it.
      const sitAt = (vp: Viewpoint) => (player.inXR ? player.place(vp) : player.sit(vp));
      const m = machines.find((mm) => mm.machine.id === station);
      const bjAt = station?.startsWith('bj') ? bjSeats.find((s) => s.vp.id === station) : undefined;
      const pkAt = station?.startsWith('pk') ? pkSeats.find((s) => s.vp.id === station) : undefined;
      const pkControls = (): Control[] | null => (poker.mySeat !== null ? poker.controls() : pkAt ? [{ id: 'pksit', label: 'SIT', sub: `poker · buy in ${money(Math.min(1000, bankroll.balance))}`, kind: 'primary', onPress: () => sitAt(pkAt.vp) }] : null);
      const bjControls = (): Control[] | null => {
        const mine = blackjacks.find((b) => b.mySeat !== null);
        if (mine) return mine.controls();
        return bjAt ? [{ id: 'bjsit', label: 'SIT', sub: 'blackjack', kind: 'primary', onPress: () => sitAt(bjAt.vp) }] : null;
      };
      // At one of the band's instruments on the pool stage (a screen): its keys, drums or chords.
      const bandControls = bandPlay?.controls();
      if (bandControls) return bandControls;
      const pianoControls = (): Control[] | null => (player.seated?.id === 'piano' ? piano!.controls() : [{ id: 'psit', label: 'SIT', sub: 'play the piano', kind: 'primary', onPress: () => piano!.sit() }]);
      return station === 'piano' ? pianoControls() : station === 'roulette' ? rouletteControls() : station === 'craps' ? crapsControls() : m ? slotControls(m) : station === piggy.machine.id ? piggyControls(piggy) : bjAt || blackjacks.some((b) => b.mySeat !== null) ? bjControls() : pkAt || poker.mySeat !== null ? pkControls() : null;
    };
    stationStatus = () => {
      const station = hud.station;
      if (station === 'craps') return craps.status();
      if (station === 'roulette') return roulette.statusLine();
      // The card tables say whose turn it is and what to do ("Your turn: 16 · Hit or Stand").
      const bjMine = blackjacks.find((b) => b.mySeat !== null);
      if (bjMine) return bjMine.prompt();
      if (poker.mySeat !== null) return poker.prompt();
      if (station?.startsWith('bj')) return 'Blackjack · sit down to play';
      if (station?.startsWith('pk')) return `Hold'em $5/$10 · sit down to play`;
      return station ? `Betting ${money(betChip)} chips · ${money(bankroll.balance)} in your wallet` : '';
    };
    if (!player.inXR && firstPerson?.pad) {
      // A phone: the action cluster (phonepad.ts, fpwire.ts) has jump, block, sip, throw...; slaps and punches are the finger on them (touchfight.ts); this button sits and stands.
      hud.setControls(stationControls());
      if (player.seated) touch.setAction('Stand', () => player.stand());
      else {
        const s = !lounge.holdingDrink && !loose.holding ? nearestSeat(1.8) : null;
        if (s) touch.setAction(s.vp.id === 'roulette' || s.vp.id.startsWith('bj') || s.vp.id.startsWith('pk') ? 'Sit' : 'Play', () => player.sit(s.vp));
        else touch.setAction(null, null);
      }
      touch.setJump(false);
    } else if (!player.inXR) {
      hud.setControls(stationControls());
      if (fights.active) touch.setAction('Punch', () => fights.deskPunch());
      else if (lounge.holdingDrink) touch.setAction('Sip', () => lounge.sipHeld());
      else if (loose.holding && loose.deskUse() && loose.deskUse() !== 'Swig') touch.setAction(loose.deskUse(), () => loose.useDesk());
      else if (loose.holding) touch.setAction('Throw', () => loose.throwDesk());
      else if (player.seated) touch.setAction('Stand', () => player.stand());
      else {
        const s = nearestSeat(1.8);
        if (s) touch.setAction(s.vp.id === 'roulette' || s.vp.id.startsWith('bj') || s.vp.id.startsWith('pk') ? 'Sit' : 'Play', () => player.sit(s.vp));
        // Face to face with someone: a slap (Y on a keyboard).
        else if (fights.slapTarget() || boxing?.canSlap()) touch.setAction('Slap', () => fights.deskSlap());
        else touch.setAction(null, null);
      }
      touch.setJump(!player.seated && !hud.station);
    } else hud.setControls(null);

    // Croupier invites bets again after each spin.
    if (placeBetsTimer > 0) {
      placeBetsTimer -= dt;
      if (placeBetsTimer <= 0 && near(roulette.group.position, 5)) croupierSays(CROUPIER_LINES.place);
    }
    if (crapsBetsTimer > 0) {
      crapsBetsTimer -= dt;
      if (crapsBetsTimer <= 0 && near(craps.group.position, 6)) stickSays('New shooter coming out! Get your line bets down.');
    }
    // Waiters stop and offer when they pass close by.
    const now = performance.now() / 1000;
    for (const w of waiters) {
      const d = w.pos.distanceTo(feet);
      if (d < 1.4 && now - lastOffer > 45 && !lounge.holdingDrink && w.pause <= 0 && (!w.tray || waiterTrays.glasses(w) > 0)) {
        // She stops and turns to you (waiterTrays turns her, smoothly: the tray stays put on her hand).
        w.pause = 4;
        lastOffer = now;
        hud.toast(player.inXR ? '“Champagne?” Reach out and take a glass from her tray.' : '“Champagne?” Click a glass on her tray to take it.', 'info');
      }
    }
    waiterTrays.update(dt);
    // Outside: the room tone fades.
    // (Only the lakeside terrace counts here; the pool deck has its own party.)
    const outside = Math.abs(feet.x) < 14 ? THREE.MathUtils.clamp((-14 - feet.z) / 2, 0, 1) : 0;
    // Up on the Promenade: its own murmur, grills and arcade (promenadeaudio.ts); the casino's room tone stays downstairs.
    promSound.update(dt, feet);
    // Out front (the entrance) the street takes over: no room tone, no casino music.
    const entMix = areas.entrance.sound;
    // Down at the lanes the room has its own rumble; the walla and the lounge music carry on, lower.
    const bowlMix = areas.bowling.game.sound;
    sound.setAmbience((1 - outside * 0.75) * promSound.ambienceMix * entMix.ambienceMix * bowlMix.ambienceMix * (finale?.ambienceMix ?? 1));
    // Music: lively on the floor, softer by the piano and outside.
    const byPiano = THREE.MathUtils.clamp(1 - feet.distanceTo(lounge.piano.position) / 7, 0, 1);
    // Out at the pool party the DJ takes over: the casino's groove ducks out.
    // (And it steps aside for your room's speaker or the lift's music.)
    suitePerks.update(dt);
    sound.setMusicLevel(0.2 * (1 - outside * 0.6) * (1 - byPiano * 0.8) * (1 - 0.95 * party.presence) * (1 - 0.95 * suitePerks.duck) * fights.musicDuck * promSound.musicMix * entMix.musicMix * bowlMix.musicMix * (finale?.musicMix ?? 1));
    if (outside > 0.5) {
      if (!finaleSeen && casino.fountainLevel() > 0.8) {
        finaleSeen = true;
        night.complete('finale');
        crew.react('finale', { force: true, cheer: true });
      } else if (Math.random() < 0.002) crew.react('terrace', { chance: 0.6 });
    }

    camera.getWorldPosition(eye);
    culler.update(dt, eye, !onPromenade(feet.x) && feet.x < 500, camera);
    // Count the whole frame (all post passes), not just the last one.
    renderer.info.autoReset = false;
    renderer.info.reset();
    // The alarm's flicker on emergency power (finale/alarm.ts): this frame only, put back after.
    const fx = finale?.exposure() ?? 1;
    renderer.toneMappingExposure *= fx;
    post.render(scene, camera);
    renderer.toneMappingExposure /= fx;
    if (first) {
      first = false;
      document.getElementById('loading')!.classList.add('done');
      // The casino's music is fetched first, once the loading screen is done (the party's waits for you to head out).
      void sound.preloadMusic().catch(() => {});
    }
    if (stats) {
      frames++;
      const nowMs = performance.now();
      if (nowMs - since > 500) {
        const info = renderer.info.render;
        stats.textContent = `${quality.label} · ${Math.round((frames * 1000) / (nowMs - since))} fps · ${info.calls} draws · ${Math.round(info.triangles / 1000)}k tris · ${crowd.people.length} people · ${culler.culledCount} culled`;
        frames = 0;
        since = nowMs;
      }
    }
  });

  const colliders = new ColliderDebug(scene, world, renderer, [crowd.group, selfBody.root, player.rig]);
  Object.assign((window as unknown as { casino: Record<string, unknown> }).casino, { corner, piano, bandPlay, Drink, drunk, waiterTrays, napkins: () => napkins, hall: casino, zoneCulling, party, colliders, scene, renderer, player, areas, roulette, craps, diceCam, machines, piggy, bankroll, hud, quality, crowd, world, lounge, hands, interaction, crew, night, touch, sound, POSE, FINGER, THUMB, curlFingers, setFingers, dialogue, selfBody, voices, throwables, makeMouth, setOpen, bodies, fights, drinkPhysics, loose, beachBalls, slotRows, blackjacks, watch, faces, bjSeats, camera, photoCams, poker, pokerRoom, pkSeats, chips: chipSystem, foodCourt, boutique, wardrobe, wearView, shopMirror, arcade, promenade, hints, stock, culler, xrLoco, tablePanel });
  (window as unknown as { casino: Record<string, unknown> }).casino.promSound = promSound;
  // The celebrations, and where each game's goes (tests, the console: casino.celebrate.fire('big', 'craps')).
  {
    const spots: Record<string, () => { at: THREE.Vector3; ring?: { y: number; r: number } }> = {
      roulette: () => ({ at: roulette.group.localToWorld(new THREE.Vector3(0.15, 0.8, -0.05)) }),
      craps: () => ({ at: craps.group.localToWorld(new THREE.Vector3(0, FELT_Y, 0)) }),
      blackjack: () => ({ at: bjTables[0].localToWorld(new THREE.Vector3(0, BJ_TOP, 0.15)) }),
      poker: () => ({ at: pokerRoom.table.getWorldPosition(new THREE.Vector3()).setY(PK_TOP) }),
      slots: () => slotAt(machines[0].group, 2.18),
      piggy: () => slotAt(piggy.group, 2.62),
    };
    (window as unknown as { casino: Record<string, unknown> }).casino.celebrate = {
      fx: celebrations,
      spots,
      fire: (tier: 'small' | 'medium' | 'big' | 'jackpot', where: keyof typeof spots, amount = 500) => {
        const s = spots[where]();
        if (where === 'piggy' && tier === 'jackpot') piggy.jackpotParty(3.8);
        celebrations.celebrate({ tier, game: where === 'piggy' ? 'piggy' : where === 'slots' ? 'slots' : (where as 'roulette'), at: s.at, ring: s.ring, amount });
      },
    };
  }
}

main().catch((e) => {
  console.error(e);
  document.getElementById('loading')!.textContent = 'Something went wrong starting the casino. ' + String(e);
});
