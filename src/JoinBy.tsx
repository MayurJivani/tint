// Scan a QR or listen for a room by sound: the other two ways in, beside typing the code.
import { useEffect, useRef, useState } from 'react';
import { announceRoom, listenForRoom, parseRoomCode } from './knock.ts';

type Stoppable = { stop(): void };
type Detector = { detect(source: CanvasImageSource): Promise<{ rawValue: string }[]> };
const Beta = () => <span className="tag beta">BETA</span>;

export function JoinBy({ onCode }: { onCode: (code: string) => void }) {
  const [scanning, setScanning] = useState(false);
  return (
    <div className="join-by">
      {scanning ? <QrScanner onCode={(c) => { setScanning(false); onCode(c); }} onClose={() => setScanning(false)} /> : (
        <>
          <button type="button" className="btn small" onClick={() => setScanning(true)}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M4 4h6v6H4ZM14 4h6v6h-6ZM4 14h6v6H4ZM14 14h2v2h-2ZM18 18h2v2h-2ZM14 18v2M18 14h2" /></svg>
            Scan QR
          </button>
          <ListenButton onCode={onCode} />
        </>
      )}
    </div>
  );
}

// BarcodeDetector, no bundled decoder. Always offered: where it is missing, say so instead of hiding the button.
function QrScanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const done = useRef(onCode);
  done.current = onCode;
  useEffect(() => {
    let live = true, frame = 0, stream: MediaStream | null = null;
    const Ctor = (globalThis as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
    if (typeof Ctor !== 'function') { setError('This browser cannot scan QR codes. Type the code instead.'); return; }
    const detector = new Ctor({ formats: ['qr_code'] });
    const tick = async () => {
      if (!live) return;
      const v = video.current;
      if (v && v.readyState === v.HAVE_ENOUGH_DATA) {
        try {
          for (const r of await detector.detect(v)) {
            const code = parseRoomCode(r.rawValue, location.origin);
            if (code) { live = false; done.current(code); return; }
          }
        } catch { /* a blurred frame; try the next */ }
      }
      frame = requestAnimationFrame(() => void tick());
    };
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (!live || !video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        void tick();
      } catch (e) {
        setError(e instanceof DOMException && e.name === 'NotAllowedError' ? 'Camera permission denied. Type the code instead.' : 'Could not open the camera. Type the code instead.');
      }
    })();
    return () => { live = false; cancelAnimationFrame(frame); stream?.getTracks().forEach((t) => t.stop()); };
  }, []);
  return (
    <div className="scanner">
      <div className="scanner-view">
        <video ref={video} playsInline muted aria-label="Camera viewfinder" />
        {error && <p role="alert">{error}</p>}
      </div>
      <p className="hint">Point at the QR on the TV.</p>
      <button type="button" className="btn small" onClick={onClose}>Cancel</button>
    </div>
  );
}

type Heard = 'idle' | 'starting' | 'listening' | 'unusable' | 'denied' | 'blocked';
const HEARD: Record<Heard, string> = {
  idle: 'Listen for the room', starting: 'Starting…', listening: 'Listening: hold near the TV',
  unusable: 'This browser cannot hear it', denied: 'Microphone permission needed', blocked: 'Audio setup failed',
};
const WHY: Partial<Record<Heard, string>> = {
  unusable: 'Firefox resamples the microphone too low to hear the signal. Scan or type the code.',
  denied: 'Allow microphone access, or scan or type the code instead.',
  blocked: 'The browser refused the audio processor. Reload, or scan or type the code.',
};

function ListenButton({ onCode }: { onCode: (code: string) => void }) {
  const [heard, setHeard] = useState<Heard>('idle');
  const rx = useRef<Stoppable | null>(null);
  const stop = () => { rx.current?.stop(); rx.current = null; };
  useEffect(() => stop, []);
  async function toggle() {
    if (rx.current) { stop(); setHeard('idle'); return; }
    setHeard('starting');
    try {
      // The host repeats its frame, so stop on the first hit or the mic stays open after we move on.
      const l = await listenForRoom((code) => { stop(); setHeard('idle'); onCode(code); });
      if (!l.usable) { l.stop(); setHeard('unusable'); return; }
      rx.current = l;
      setHeard('listening');
    } catch (e) {
      const name = e instanceof Error ? e.name : '';
      setHeard(name === 'NotAllowedError' || name === 'NotFoundError' ? 'denied' : 'blocked');
    }
  }
  return (
    <>
      <button type="button" className={`btn small${heard === 'listening' ? ' live' : ''}`} disabled={heard === 'starting'} aria-pressed={heard === 'listening'} onClick={() => void toggle()}>
        {HEARD[heard]}<Beta />
      </button>
      {WHY[heard] && <p className="hint warn join-by-why">{WHY[heard]}</p>}
    </>
  );
}

/** Host side: plays the room code above hearing. A toggle because audio needs a gesture, and it stops on unmount. */
export function AnnounceButton({ code }: { code: string }) {
  const [on, setOn] = useState(false);
  const [failed, setFailed] = useState(false);
  const tx = useRef<Stoppable | null>(null);
  useEffect(() => () => { tx.current?.stop(); tx.current = null; }, []);
  async function toggle() {
    if (tx.current) { tx.current.stop(); tx.current = null; setOn(false); return; }
    setFailed(false);
    try { tx.current = await announceRoom(code); setOn(true); } catch { setFailed(true); }
  }
  return (
    <div className="announce">
      <button type="button" className={`btn small${on ? ' live' : ''}`} aria-pressed={on} onClick={() => void toggle()}>
        {on ? 'Announcing by sound' : 'Announce by sound'}<Beta />
      </button>
      <p className="hint">{failed ? 'This device would not play the signal. Share the code instead.' : 'Silent, above hearing. Phones tap Listen on the join page.'}</p>
    </div>
  );
}
