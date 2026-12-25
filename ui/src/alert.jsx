// Created by anvex2012
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ShieldAlert } from 'lucide-react';
import { short } from './lib.js';
import './alert.css';

// Due rintocchi generati al momento: nessun file audio e lo stesso suono su ogni sistema.
let audio;
function chime() {
  try {
    audio ??= new AudioContext(); const t = audio.currentTime + 0.02;
    [[880, 0], [659, 0.17], [880, 0.42], [659, 0.59]].forEach(([f, at]) => { const o = audio.createOscillator(); const g = audio.createGain(); o.type = 'triangle'; o.frequency.value = f; g.gain.setValueAtTime(0.0001, t + at); g.gain.exponentialRampToValueAtTime(0.5, t + at + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.3); o.connect(g).connect(audio.destination); o.start(t + at); o.stop(t + at + 0.32); });
  } catch { /* nessuna uscita audio */ }
}

function Alert({ first }) {
  const [left, setLeft] = useState(Math.ceil((first.until - Date.now()) / 1000)); const [waiting, setWaiting] = useState(first.waiting); const [ready, setReady] = useState(false); const deny = useRef(null); const box = useRef(null); const total = first.total / 1000;
  useLayoutEffect(() => { const send = () => window.avviso.size(6 + [...box.current.children].reduce((n, x) => n + x.scrollHeight, 0)); const o = new ResizeObserver(send); o.observe(box.current); send(); deny.current.focus(); return () => o.disconnect(); }, []);
  useEffect(() => { chime(); const calm = !first.reasons.length; let last = Date.now(); const r = setTimeout(() => setReady(true), 700);
    const t = setInterval(() => { const s = Math.max(0, Math.ceil((first.until - Date.now()) / 1000)); setLeft(s); if (Date.now() - last >= (s <= 20 ? 5000 : 20000) && (!calm || s <= 20)) { last = Date.now(); chime(); } }, 250);
    const k = (e) => { if (e.key === 'Escape') window.avviso.answer('deny'); }; addEventListener('keydown', k); const w = window.avviso.onWaiting(setWaiting); return () => { clearTimeout(r); clearInterval(t); removeEventListener('keydown', k); w(); }; }, [first]);
  const time = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  return (
    <main ref={box} role="alertdialog" aria-labelledby="t" aria-describedby="d">
      <header><ShieldAlert size={46} strokeWidth={1.7} aria-hidden /><div><h1 id="t">{first.title}</h1>{first.folder ? <p>in <code>{short(first.folder)}</code></p> : null}</div></header>
      <div id="d" className="body">
        {first.reasons.length ? <ul className="reasons">{first.reasons.map((r) => <li key={r}>{r}</li>)}</ul> : null}
        {first.action ? <pre tabIndex={0} aria-label="Azione richiesta">{first.action}</pre> : null}
        {first.items.length ? <><h2>Cosa viene toccato</h2><ul className="items">{first.items.map((x, i) => <li key={i}>{short(x)}</li>)}</ul></> : null}
      </div>
      <footer>
        <div className={left <= 20 ? 'time soon' : 'time'}><progress max={total} value={left} aria-label="Tempo rimasto" /><span role="timer">{`Se non rispondi, viene negata tra ${time}`}</span></div>
        <div className="buttons">{waiting ? <span className="waiting">{waiting === 1 ? 'Un’altra richiesta in attesa' : `Altre ${waiting} richieste in attesa`}</span> : null}
          <button className="allow" disabled={!ready} onClick={() => window.avviso.answer('allow')}>Acconsenti</button><button ref={deny} className="deny" onClick={() => window.avviso.answer('deny')}>Nega</button></div>
      </footer>
    </main>
  );
}
window.avviso.data().then((d) => createRoot(document.getElementById('root')).render(<Alert first={d} />));
