# No Tomorrow: the AI reply brain (optional)

Free first, AI behind a switch. The game answers you with its own local
pipeline (recorded lines picked by meaning and mood) and works fully without
this. When you turn on **AI conversations (beta)** in the game's settings and
paste the URL of this Worker, the person you talk to asks a small, cheap model
(Claude Haiku 5.5) which of *their own recorded lines* fits best, or, when none
fits, a short caption (≤ 20 words, shown as text: no mouth movement, no robot
voice). If the Worker is slow (> 2.5 s), down, over its limits or answers
nonsense, the game silently says its own pick instead.

```
game (GitHub Pages)  --POST small JSON-->  this Worker (Cloudflare)  --Messages API-->  Anthropic
                     <--{choice|caption, gesture, moodDelta}--     (holds the API key as a secret)
```

The Anthropic API key lives **only** in Cloudflare as a Worker secret. It is
never in the repo, never in the game, never sent to players.

## Setup (about 10 minutes)

1. **Anthropic API key.** Sign in at <https://console.anthropic.com>, add
   credit (a few dollars lasts a very long time, see costs below), then
   *Settings → API keys → Create key*. Copy it (you'll paste it once in step 5).
   Recommended: *Settings → Limits*, set a low monthly spend limit (e.g. $5).
2. **Cloudflare account.** Free plan is enough: <https://dash.cloudflare.com/sign-up>.
   The first time you deploy, Cloudflare asks you to pick a `workers.dev` subdomain.
3. **Install** (needs Node 20+), from the repo root:
   ```sh
   cd worker
   npm install
   ```
4. **Log in to Cloudflare** (opens a browser):
   ```sh
   npx wrangler login
   ```
5. **Store the key as a secret** (paste it when asked; it isn't echoed or saved locally):
   ```sh
   npx wrangler secret put ANTHROPIC_API_KEY
   ```
   Optional, a shared "room token" so only people who know the word can use your Worker:
   ```sh
   npx wrangler secret put ROOM_TOKEN
   ```
6. **Deploy:**
   ```sh
   npx wrangler deploy
   ```
   It prints your URL, like `https://no-tomorrow-brain.<your-subdomain>.workers.dev`.
   Check it: open that URL in a browser; it says `No Tomorrow brain: ok`.
7. **Turn it on in the game.** Open the game (on a desktop browser, or the
   Quest browser before entering VR) → **Help (?)** → *AI conversations (beta)*:
   paste the URL into *Endpoint URL*, add the room token if you set one, and
   press **AI off** so it reads **AI on**. A small "AI on" mark appears next to
   it when it's really active. In VR the wrist menu's settings have the on/off
   switch (the URL is typed in the 2D page). It's remembered in this browser
   (localStorage); every player who wants it sets it on their own device, and
   only the player talking calls the Worker (friends hear the same line through
   the normal multiplayer sync).
8. **(Optional) Try it on 50 sample lines** and see choices, latency and real token counts:
   ```sh
   cd ..   # repo root
   npx tsx scripts/brain-eval.ts --url https://no-tomorrow-brain.<you>.workers.dev [--token WORD]
   ```

Useful later: `npx wrangler tail` (live logs), `npx wrangler secret put ANTHROPIC_API_KEY`
again to rotate the key, `npx wrangler delete` to remove the Worker.
To try the whole path in the game without any Worker, set the endpoint URL to `mock`
(a deterministic stand-in, no network).

## Settings (`wrangler.toml` `[vars]`)

| Var | Default | What |
|---|---|---|
| `ALLOWED_ORIGINS` | `https://lucidium2000.github.io`, localhost dev servers | Only these origins get an answer (CORS). Add your own dev URL if needed. |
| `DAILY_CAP` | `3000` | Requests per UTC day for the whole Worker; after that it answers 429 and the game uses its own lines. |
| `PER_IP_PER_MIN` | `20` | Requests per minute per IP. |
| `MODEL` | `claude-haiku-5-5` | The model. |

The per-IP limit and the daily cap are counted in memory per Cloudflare
machine (no extra setup, approximate). For counts shared across all machines,
uncomment the `[[ratelimits]]` binding and/or create a KV namespace
(`npx wrangler kv namespace create BRAIN_KV`) and uncomment `[[kv_namespaces]]`.
The real hard stop on spending is the Anthropic Console spend limit (step 1).

Abuse protection in short: origin allowlist (browsers can't call it from other
sites), optional room token, 16 KB request limit, strict validation of every
field, per-IP rate limit, daily cap, and the client itself asks at most once
per 2 s and 150 times per session. A determined person can still script calls
with a fake Origin header, which is what the room token, the caps and the
Console spend limit are for.

## What it sends to the model

- **System prompt** (static, `src/prompt.ts`, cached with prompt caching): the
  game's world, how to choose (prefer a recorded line, a caption only when none
  fits), the mood rules (unhappy people never warm, never laughing), staying in
  character, teen-safe content, the gesture and mood-nudge meanings, and three
  short examples. ≈ 4,050 characters ≈ **1,150 tokens**.
- **Per request** (built from validated fields only): the NPC's persona card,
  mood (1–10 and band), place, up to 6 recent events, the last 4 turns, the
  local intent guess, the player's words (quoted), and 20–32 candidate lines
  (`c0`…, with their tone). ≈ 1,800 characters ≈ **520 tokens** on average
  (180–650).
- **Answer**: JSON in a fixed schema (structured outputs), ~25–40 tokens.
  `max_tokens` 200, thinking off, effort `low`.

(Token counts are estimated from characters, ~3.5 chars/token; the eval script
prints the real `usage` from each answer once deployed.)

## Cost estimate

Claude Haiku 5.5 pricing (prompts ≤ 100K tokens): **$0.10 / 1M input tokens,
$0.50 / 1M output**, cache reads $0.01 / 1M, 5-minute cache writes $0.125 / 1M.

| | Tokens | Cost |
|---|---|---|
| Request, system prompt cached (the usual case while people talk) | 520 in + 1,150 cache read + 40 out | ≈ **$0.00008** |
| Request with a fresh cache write (first after 5 quiet minutes) | 520 in + 1,150 cache write + 40 out | ≈ $0.00022 |

Per hour of play (requests only happen when you speak to someone):

| Who | Requests / hour | Cost / hour |
|---|---|---|
| One player, normal chatting (one line to someone every minute) | ~60 | ≈ **$0.005** |
| One player talking constantly (client cap: 150 per session) | ≤ 150 | ≈ $0.013 |
| A full room of 8 players, all talking constantly | ≤ 1,200 | ≈ $0.10 |
| Worst case per day (the `DAILY_CAP` of 3,000, all uncached) | 3,000 | ≤ $0.65 / day |

So $5 of credit is roughly 1,000 hours of normal single-player chatting.

## Tests

From `worker/` (uses the real SDK with a mocked `fetch`, no network, no key):

```sh
npx vitest run --root .
npx tsc -p .
```

The game-side tests (and a fake-model test of this handler) run with the rest
of the game's tests: `npx vitest run tests/brain.test.ts` from the repo root.
This folder isn't part of the site build (Vite only bundles what `index.html`
imports) and the GitHub Pages workflow never installs or deploys it.
