# TINT

It's all relative. A colour-guessing party game for a TV and everyone's phone, inspired by Hues and Cues.
One player gets a private card with four colours, picks one, and describes it in one word. Everyone else
puts a marker on a board of 480 colours. Then a two-word clue (or a pass), a second marker, and the reveal.

Live at [tint.futile.studio](https://tint.futile.studio). Port on Jinx: 4521.

## Play

1. Open the site on the TV and press **Host on this screen**.
2. Phones scan the QR code (or open `/j` and type the room code), pick a name, an ink and a shape.
3. Press **H** on the TV for host controls, then **Start the game**. **F** toggles full screen.

3 to 10 players. With 3 to 6 everyone gives clues twice, with 7 to 10 once. Scoring is the original:
3 for the exact square, 2 inside the 3x3 frame, 1 in the ring just outside it. The clue-giver gets 1 per
marker inside the frame (2 with three players). Ties at the end get up to three tie-break turns.

Teams mode (host controls) gives each team one shared marker per guess. Clue rules (basic colour names,
coordinates and directions, repeats), card themes, reveal length and display options are host settings.

## How it works

- `shared/board.ts`: the board. 28 hue columns spaced by perceived distance plus two neutral columns,
  16 OKLCH lightness rows, gamut-mapped to sRGB. Every square has a fixed id (`A1` to `P30`), index and hex.
- `shared/cards.ts`: 200 original cards from a fixed seed (the first 120 unchanged since launch), five themes, targets never share a frame.
- `shared/engine.ts`: the pure game state machine and server-side scoring.
- `server/sessions.ts`: Socket.IO rooms, zod-checked messages, host key, seat tokens, rooms saved to
  SQLite (`node:sqlite`) so a restart keeps them. Each socket gets only what its audience may see: the card
  and target go only to the clue-giver until the reveal.
- Rejoin: the seat token saved on the device resumes silently. A new device that types the name of an
  offline seat only asks: the host (TV or a phone holding the host key) gets Allow / Deny, and Allow
  issues a fresh token and revokes the old one. Deny, 2 minutes, or the seat coming back online cancels
  it. With nobody hosting the claim is refused. A name is public, so it never proves anything alone.
- Futile Club: `/auth/club/callback` sets a readable `tint_club` cookie (name prefill only) and an
  httpOnly `tint_club_id` holding the verified sub, HMAC-signed with `CLUB_COOKIE_SECRET` (random per
  boot when unset). Only that signed sub reclaims its own offline seat without asking the host.
- `src/`: React client. `Tv.tsx` (shared screen), `Phone.tsx` (players), `Host.tsx` (controls).

## Develop

Node 22.18 or newer (runs the TypeScript server directly).

```bash
npm install
npm run dev     # server on :4521, Vite on :5199
npm test        # board, engine and socket integration tests
npm run build   # typecheck and build the client
```

## Deploy

Push to `main`: GitHub Actions builds `ghcr.io/mayurjivani/tint`, and forge-watch on Jinx redeploys it.
First time only: `./ship.sh Tint` from the FRC folder (see `FRC/DEPLOY.md`).
