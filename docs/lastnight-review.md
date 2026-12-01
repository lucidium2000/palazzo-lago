# The Last Night: test run and review

The story layer in `src/client/lastnight/` (pure logic in `story.ts`, the game side in `index.ts`, the dawn
sky in `sky.ts`), wired from `src/client/main.ts`.

## Test procedure

1. **Unit tests** (`npm test`, `tests/lastnight.test.ts`): nothing happens before the night is started,
   while it's on hold, or after it ended; each room's keepsake once, in any order, by either route; the
   boutique wants shades and a hat at once; the food court remembers counters across bites; the sign
   secret waits for 8 rooms; dawn and the ending follow the rooms kept, not a clock; a finished night is
   night again; hints skip kept rooms and don't repeat; saves round-trip and drop unknown ids.
2. **Full suite and types**: `npm test` (all 108 files, 1,477 tests) and `npm run typecheck`.
3. **In the browser** (Playwright against `npm run dev`, desktop quality, software WebGL), driving the
   real game through `window.casino.lastNight`:
   - unstarted: an event earns nothing, the goals list reads "Tonight · 0/6";
   - start from the **Last Night** button: the goals list becomes "Last night · 0/12";
   - feed events for nine rooms and two counters: the box and the goals list fill, the secret sign comes
     down out front once eight rooms are kept;
   - the panel: box, "Put it on hold", "Watch it come down" enabled only out front;
   - the sky from the curb at no dawn, mid-way and at full dawn;
   - the finale (fast-forwarded: software WebGL runs at a few frames a second): banners in order
     (FIRST LIGHT, 10 to 1, NO TOMORROW, the ending), the end card, then "Start another last night";
   - no console errors throughout.

## Findings

| # | What | Severity | Status |
|---|------|----------|--------|
| 1 | The goals chip counted the secret ("10/13" instead of "9/12"). | Low | Fixed: the list is the twelve rooms; secrets show in the box. |
| 2 | After the finale the sky stayed at dawn on every later visit (a finished night returned full dawn, and the save kept it). | Medium | Fixed: a finished night is night again on the next load; the finale brings its own dawn. |
| 3 | While on hold, the dawn veils stopped following the portal culler (a veil could draw in the wrong room, or not at all). | Medium | Fixed: the veils sync every frame. |
| 4 | Starting, pausing or resuming mid-finale was possible from the menu. | Low | Fixed: ignored while the finale runs. |
| 5 | Trying on shades and a fedora in the shop, without paying, earned the boutique keepsake. | Low | Fixed: only paid-for items count (polled, so paying for what you're wearing counts at once). |
| 6 | At the blast the player could be standing under the porte-cochère canopy facing the lobby glass: the dust cloud was hidden (and from the curb, the canopy still filled the view). | High (the payoff) | Fixed: the finale moves you across the drive to the boulevard's sidewalk, looking up past the canopy at the towers, and the dust rises where they stand. Checked by screenshot. |
| 9 | The first version of that move was a desktop glide, cancelled by the first nudge from the crowd and the crew around you: you stayed put. | High | Fixed: a cut (`player.place`), the same in VR and on a screen. |
| 7 | The finale is timed in game frames: at a low frame rate it stretches (real headsets are fine, software WebGL is not). | Info | Left as is. |
| 8 | The dawn is subtle until the last few rooms (by design: the curve keeps it night for most of the evening). | Info | Left as is; easy to tune in `sky.ts` (`Math.pow(k, 1.6)`). |

## Not done yet (follow-ups)

- **Friends**: the box is per player; the storyboard's shared box and a shared finale (friends seeing the
  same blast) need the room's state (`net/`).
- **The tower itself**: the blast is banners, sound, a flash on screens and a dust cloud; the hotel tower
  doesn't fall.
- **Staff voice lines**: the goodbyes and the crew's lines are captions until they're recorded.
- **Rooms winding down**: a finished room doesn't dim or stack chairs yet.
- **VR end card**: in a headset the ending is a banner and a toast, not the card.
