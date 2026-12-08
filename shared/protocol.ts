// Wire format. Every inbound message is checked against these schemas before the server touches it.
import { z } from 'zod';
import { ConfigSchema, INKS, SHAPES, type Config } from './config.ts';
import type { PrivateGame, PublicGame } from './engine.ts';

const Code = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{4}$/);
const Token = z.string().min(16).max(64);
const Id = z.string().min(1).max(64);
const Name = z.string().trim().min(1).max(14).regex(/^[\p{L}\p{N} ._'!?-]+$/u, 'Letters, numbers and spaces only.');
const TeamIx = z.number().int().min(0).max(3);
const Ink = z.number().int().min(0).max(INKS.length - 1);
const Shape = z.enum(SHAPES);

export const CreateMsg = z.object({ config: ConfigSchema.partial().optional() }).optional();
export const HostResumeMsg = z.object({ code: Code, token: Token });
export const WatchMsg = z.object({ code: Code });
export const JoinMsg = z.object({ code: Code, name: Name, ink: Ink, shape: Shape });
export const ResumeMsg = z.object({ code: Code, token: Token });
export const ClaimMsg = z.object({ token: Token });
export const LookMsg = z.object({ ink: Ink, shape: Shape });
export const TeamMsg = z.object({ team: TeamIx });
export const ConfigMsg = z.object({ config: ConfigSchema });
export const KickMsg = z.object({ player: Id });
export const MoveMsg = z.object({ player: Id, team: TeamIx });

export const ActMsg = z.discriminatedUnion('type', [
  z.object({ type: z.literal('redraw') }),
  z.object({ type: z.literal('clue'), text: z.string().max(60), slot: z.number().int().min(0).max(3).optional() }),
  z.object({ type: z.literal('pass') }),
  z.object({ type: z.literal('guess'), cell: z.number().int().min(0).max(479) }),
]);

export const HostMsg = z.discriminatedUnion('type', [
  z.object({ type: z.literal('pause') }),
  z.object({ type: z.literal('resume') }),
  z.object({ type: z.literal('next') }),
  z.object({ type: z.literal('skip') }),
  z.object({ type: z.literal('restart') }),
  z.object({ type: z.literal('end') }),
]);

export type Ack<T = object> = (r: ({ ok: true } & T) | { ok: false; error: string }) => void;

export interface PlayerInfo { id: string; name: string; ink: number; shape: (typeof SHAPES)[number]; online: boolean; team: number }

export interface HistoryEntry { at: number; mode: Config['mode']; standings: { name: string; score: number }[]; winner: string }

/** One message type, sent to each socket with only what its audience may see. */
export interface StateMsg {
  now: number;
  code: string;
  audience: 'tv' | 'host' | 'player';
  /** A player socket that also holds the host key. */
  host: boolean;
  config: Config;
  players: PlayerInfo[];
  game: PublicGame | null;
  history: HistoryEntry[];
  you?: { id: string; secret: PrivateGame | null };
}

export const EVENTS = {
  create: 'game:create',
  hostResume: 'host:resume',
  claim: 'host:claim',
  watch: 'tv:watch',
  join: 'game:join',
  resume: 'game:resume',
  leave: 'game:leave',
  look: 'lobby:look',
  team: 'lobby:team',
  act: 'player:act',
  config: 'host:config',
  kick: 'host:kick',
  move: 'host:move',
  shuffle: 'host:shuffle',
  start: 'host:start',
  cmd: 'host:cmd',
  lobby: 'host:lobby',
  rematch: 'host:rematch',
  close: 'host:close',
  /** Server to client. */
  state: 'game:state',
  kicked: 'game:kicked',
  closed: 'game:closed',
} as const;
