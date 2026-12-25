# TINT handoff

Branch `swarm/2026-12-25`, not merged. Review and merge when happy; pushing main deploys.

## What changed

- **Dependencies**: all on latest. motion 14 to 15 (no code changes needed), vite 8.4.6, TypeScript 7.1.2, React types, plugin-react 6.4. `npm audit`: 0 vulnerabilities (the `ws` high advisory under socket.io-client is fixed upstream). Dockerfile on `node:26-alpine` (current LTS). `.dockerignore` now drops `.env*`, `.claude`, `.codegraph`.
- **Security**:
  - Room creation is limited per network (10 per 10 minutes), so one source cannot fill the server with long-lived rooms.
  - Rate limits key on the IPv6 /64 instead of the single address (a household gets a whole /64).
  - Joins to a live room are never rate limited; only wrong codes are. A noisy phone on venue wifi can no longer lock the party out of joining or reconnecting.
  - The limiter no longer wipes every count when a flood of fresh keys hits its memory cap; it drops quiet keys first.
- **Bugs**:
  - A refreshed phone briefly mounted the join form, whose room peek rebound the socket as a TV. The phone then showed the join form instead of its seat. Fixed: the phone waits for its seat before showing anything.
  - A resume that timed out (slow network) deleted the saved seat. It now keeps the seat and retries on reconnect.
  - Someone joining while the results showed was listed in that game's final table. Now only the game's players are.
  - The phone said "You win." on a shared top score; now "Shared win.".
  - Missing files (old hashed bundles after a deploy) came back as the HTML page with status 200; now a 404.
- **Performance**: phone bundle 606 kB to 431 kB (192 to 143 kB gzip). zod stays on the server (`shared/events.ts` holds the event names), the TV screen and the QR encoder load on demand.
- **UI**: long joint-winner names shrink on the TV results; the lobby settings say "ANOTHER SCREEN" on a second screen, and the host hint shows only on the host screen.
- **Content**: card deck 120 to 200 cards. The first 120 keep their ids and targets (checked against the old deck); a test rejects duplicate or near-duplicate cards.

## What failed and the fix

| What failed | Fix |
| --- | --- |
| Screenshot script showed the join form on a phone that had a seat | Real bug: the join form's room peek rebound the socket as a TV. Phone now waits for the seat. |
| Playwright first run timed out on "Host on this screen" | The button is "Create room"; script fixed. |
| Importing an old copy of `cards.ts` from `/tmp` failed as CommonJS | Renamed to `.mts`. |

## Left for the owner

- Merge `swarm/2026-12-25` after a look (pushing main deploys through GHCR and forge-watch).
- No small feature was added this pass: there is no written backlog (no HANDOFF, TODO or ROADMAP before this file), and the step budget ran out after the fixes. Ideas: a "copy results" share card on the phone, or a per-room card count shown in host settings.
- The joint-winner brush stroke still overlaps the bottom of a two-line name slightly on a 1280px TV.

## Next-session prompt

> In /home/icarusfalls/Projects/FRC/Tint, read HANDOFF.md and GUIDELINES.md. Check out `swarm/2026-12-25` (or main if merged). Add one small feature from "Left for the owner", keep `npm test` and `npm run build` green, screenshot phone 390px and desktop 1280px before and after with a temp Playwright script in /tmp, and commit in the existing style.
