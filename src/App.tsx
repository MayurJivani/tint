import { Suspense, lazy, useEffect, useState, useSyncExternalStore } from 'react';
import { MotionConfig } from 'motion/react';
import { Landing } from './Landing.tsx';
import { Phone } from './Phone.tsx';
import { PhoneGate } from './PhoneGate.tsx';
import { useConnected, useGameState } from './net.ts';
import { isMuted, onMuted, setMuted } from './sound.ts';
import { Filters, Wordmark } from './ui.tsx';

// Phones never open the TV screen, so it loads on its own.
const Tv = lazy(() => import('./Tv.tsx').then((m) => ({ default: m.Tv })));

const navSubs = new Set<() => void>();
addEventListener('popstate', () => navSubs.forEach((f) => f()));
export function go(path: string) {
  history.pushState(null, '', path);
  navSubs.forEach((f) => f());
}
const usePath = () => useSyncExternalStore((f) => { navSubs.add(f); return () => navSubs.delete(f); }, () => location.pathname);

export function App() {
  const path = usePath();
  const state = useGameState();
  const reduced = state?.config.motion === 'reduced';
  useEffect(() => { document.documentElement.classList.toggle('calm', reduced); }, [reduced]);
  const tv = path.match(/^\/tv\/([A-Za-z0-9]{4})\/?$/);
  const join = path.match(/^\/j(?:\/([A-Za-z0-9]{4}))?\/?$/);
  let page: React.ReactNode;
  if (tv) page = <PhoneGate code={tv[1].toUpperCase()}><Suspense fallback={<div className="tv tv-boot grain"><Wordmark size="l" /></div>}><Tv code={tv[1].toUpperCase()} /></Suspense></PhoneGate>;
  else if (join) page = <Phone code={join[1]?.toUpperCase() ?? ''} />;
  else page = <Landing />;
  return <MotionConfig reducedMotion={reduced ? 'always' : 'user'}><Filters />{page}</MotionConfig>;
}

export function Controls() {
  const muted = useSyncExternalStore(onMuted, isMuted);
  return (
    <button className="icon-btn" aria-label={muted ? 'Sound on' : 'Sound off'} aria-pressed={muted} onClick={() => setMuted(!muted)}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" aria-hidden>
        <path d="M4 9h4l5-4v14l-5-4H4Z" />
        {muted ? <path d="m16 9 6 6m0-6-6 6" /> : <path d="M16 8a5 5 0 0 1 0 8M19 5a9 9 0 0 1 0 14" />}
      </svg>
    </button>
  );
}

export function Connection() {
  const on = useConnected();
  const [shown, setShown] = useState(false);
  // A blip under a second is not worth a warning.
  useEffect(() => { if (on) { setShown(false); return; } const t = setTimeout(() => setShown(true), 1000); return () => clearTimeout(t); }, [on]);
  return shown ? <span className="tag warn" role="status">RECONNECTING</span> : null;
}

export function Notice({ title, body, action }: { title: string; body?: string; action?: React.ReactNode }) {
  return (
    <main className="notice">
      <Wordmark size="l" />
      <h1 className="display">{title}</h1>
      {body && <p className="sub">{body}</p>}
      {action ?? <a className="btn" href="/">Front page</a>}
    </main>
  );
}
