// Socket event names. Kept apart from the schemas so the client bundle does not carry zod.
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
  decide: 'host:decide',
  /** Server to client. */
  state: 'game:state',
  kicked: 'game:kicked',
  closed: 'game:closed',
  /** The answer to a name claim on a new device: `{ ok, token, id, code }` or `{ ok: false, error }`. */
  rejoin: 'game:rejoin',
} as const;
