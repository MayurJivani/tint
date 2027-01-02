<div align="center">

# TINT

**It's all relative. A colour-guessing party game for a TV and everyone's phone.**

[Play it](https://tint.futile.studio) · [Futile Studio](https://futile.studio)

[![live](https://img.shields.io/badge/live-tint.futile.studio-0d0b19?style=flat-square&labelColor=0b0b0b)](https://tint.futile.studio)
![React](https://img.shields.io/badge/React-19-0b0b0b?style=flat-square&logo=react)
![Socket.IO](https://img.shields.io/badge/Socket.IO-4-0b0b0b?style=flat-square&logo=socketdotio)
![last commit](https://img.shields.io/github/last-commit/MayurJivani/tint?style=flat-square&labelColor=0b0b0b&color=0d0b19)

</div>

> **Futile Studio** · Games, party game · Live since Dec 2026

Inspired by Hues and Cues. One player gets a private card with four colours, picks one, and describes it
in one word. Everyone else puts a marker on a board of 480 colours. Then a two-word clue (or a pass), a
second marker, and the reveal.

## Play

1. Open the site on the TV and press **Host on this screen**.
2. Phones join by scanning the QR code, by sound (the TV plays the room code and phones in earshot pick
   it up), or by opening `/j` and typing the room code. Pick a name, an ink and a shape.
3. Press **H** on the TV for host controls, then **Start the game**. **F** toggles full screen.

Signing in with Futile Club is optional and fills in your name on the join screen.

3 to 10 players. With 3 to 6 everyone gives clues twice, with 7 to 10 once. Scoring is the original:
3 for the exact square, 2 inside the 3x3 frame, 1 in the ring just outside it. The clue-giver gets 1 per
marker inside the frame (2 with three players). Ties at the end get up to three tie-break turns.

Teams mode (host controls) gives each team one shared marker per guess. Clue rules (basic colour names,
coordinates and directions, repeats), card themes, reveal length and display options are host settings.

## How it works

- `shared/board.ts`: the board. 28 hue columns spaced by perceived distance plus two neutral columns,
  16 OKLCH lightness rows, gamut-mapped to sRGB. Every square has a fixed id (`A1` to `P30`), index and hex.
- `shared/cards.ts`: 120 original cards from a fixed seed, six themes, targets never share a frame.
- `shared/engine.ts`: the pure game state machine and server-side scoring.
- `server/sessions.ts`: Socket.IO rooms, zod-checked messages, host key, seat tokens, rooms saved to
  SQLite (`node:sqlite`) so a restart keeps them. Each socket gets only what its audience may see: the card
  and target go only to the clue-giver until the reveal.
- `src/`: React client. `Tv.tsx` (shared screen), `Phone.tsx` (players), `Host.tsx` (controls).

## Stack

React 19 and Vite on the client, motion for animation. A Node server (TypeScript run directly, no build
step) with Socket.IO and zod, rooms kept in `node:sqlite`. Sound joining uses a vendored copy of Knock
(`src/vendor/knock`, MIT).

## Running it locally

Node 22.18 or newer.

```bash
npm install
npm run dev     # server on :4521, Vite on :5199
npm test        # board, engine, sessions, club and knock tests
npm run build   # typecheck and build the client
npm start       # production server, serves the built site
```

## Configuration

All optional. Set on the server:

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `4521` | Server port |
| `NODE_ENV` | | `production` serves the built site from `dist/` |
| `SESSION_STORE` | `data/sessions.db` | SQLite file for rooms |
| `SOCKETS_PER_IP` | `60` | Socket limit per IP |
| `PUBLIC_URL` | `http://localhost:5199` | Public address, used for the Club sign-in callback |
| `CLUB_URL` | `https://club.futile.studio` | Futile Club for sign-in |

## Deploy

Push to `main`: GitHub Actions builds `ghcr.io/mayurjivani/tint`, and forge-watch on Jinx redeploys it.
It runs under Coolify from `deploy/compose.yaml` (read-only, 256 MB, all capabilities dropped), behind the
Caddy block in `deploy/tint.caddy`. `deploy/deploy.sh` sets up the state directory and the site block.
First time only: `./ship.sh Tint` from the FRC folder (see `FRC/DEPLOY.md`).

Port on Jinx: 4521 (tint.futile.studio). Check or pick ports with FRC/port.sh; the full table is in FRC/DEPLOY.md.

## Licence

No licence file yet, all rights reserved. The vendored Knock code in `src/vendor/knock` is MIT.

---

<p align="center">
  <a href="https://futile.studio"><img src="https://raw.githubusercontent.com/MayurJivani/MayurJivani/main/assets/futile-studio.png" alt="futile.studio" width="180"></a>
  <br>
  <sub>Built by <a href="https://github.com/MayurJivani">Mayur Jivani</a>. Everything is futile. Do it anyway.</sub>
</p>
