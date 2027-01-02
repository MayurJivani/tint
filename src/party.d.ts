// Futile Party helper from https://club.futile.studio/party.js; absent when the script did not load.
interface Window {
  FutileParty?: {
    active: boolean;
    isHost: boolean;
    name: string | null;
    code: string | null;
    room(code: string): void;
    caps(list: string[]): void;
    on(cmd: string, fn: (arg?: number) => void): void;
    results(rows: { name: string; score: number; team?: string; role?: string }[], opts: { rounds?: number; highlights?: string[]; over?: boolean }): void;
    back(): void;
  };
}
