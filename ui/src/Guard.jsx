// Created by anvex2012
import { useState } from 'react';
import { AGENT, ANSWER, call, short, useData } from './lib.js';
import { Head, Switch } from './ui.jsx';

const LEVELS = [['risky', 'Solo azioni rischiose', 'Cancellazioni, script che cancellano, dati sensibili, sudo, scritture fuori dal progetto, invii a server.'], ['commands', 'Ogni comando e modifica', 'Il controllo migliore, con molti avvisi.'], ['all', 'Tutto', 'Anche ogni lettura. L’IA si ferma di continuo.']];

export function Guard() {
  const { data: g } = useData('guard'); const [message, setMessage] = useState(null); const [busy, setBusy] = useState(false); if (!g) return null;
  const run = async (wait, fn) => { setBusy(true); setMessage(wait); try { setMessage(await fn()); } catch (e) { setMessage(e.message); } setBusy(false); };
  const set = (change) => run('Applico. Se compare la finestra di conferma, rispondi lì.', async () => { const r = await call('setGuard', change); return r.message; });
  const state = (a) => a.error ?? (!a.present ? 'Non installato su questo computer' : a.on && !a.current ? 'Il controllo manca o è vecchio: spegni e riaccendi' : a.on ? (a.agent === 'codex' ? 'Attiva. In Codex apri /hooks e approva il controllo, altrimenti non blocca nulla' : 'Attiva in tutti i progetti') : 'Spenta');
  return <div className="column"><Head title="Protezione" text="Prima di un’azione compare una finestra con Nega e Acconsenti. Se non rispondi entro 2 minuti, l’azione è negata."><button className="plain" disabled={busy} onClick={() => run('Finestra di prova aperta: rispondi lì.', async () => `Hai risposto: ${ANSWER[(await call('testAlert')).answer].toLowerCase()}.`)}>Prova la finestra</button></Head>
    <div className="scroll pad narrow">{message ? <p role="status" className="notice">{message}</p> : null}{g.runtimeError ? <p className="warn">{g.runtimeError}</p> : null}{g.broken ? <p className="warn">Il file della protezione è rovinato: per sicurezza vale come attiva per tutte le IA.</p> : null}
      <h2>IA protette</h2><div className="list">{g.agents.map((a) => <div key={a.agent} className="item"><span className="grow"><b>{AGENT[a.agent]}</b><small title={a.file}>{state(a)}</small></span><Switch checked={a.on} disabled={busy || (!a.present && !a.on)} label={`Protezione di ${AGENT[a.agent]}`} onChange={(v) => set({ agents: { [a.agent]: v } })} /></div>)}</div>
      <h2>Quando chiedere</h2><div className="list" role="radiogroup" aria-label="Quando chiedere">{LEVELS.map(([v, t, d]) => <label key={v} className="item"><input type="radio" name="level" checked={g.level === v} disabled={busy} onChange={() => set({ level: v })} /><span className="grow"><b>{t}</b><small>{d}</small></span></label>)}</div>
      <h2>Ultime risposte</h2>{g.decisions.length ? <div className="list">{g.decisions.map((d) => <div key={d.id} className="item"><time>{new Date(d.ts).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</time><span className="grow"><b className={d.answer === 'allow' ? '' : 'warn'}>{ANSWER[d.answer]}</b><small><code>{short(d.title) || d.tool}</code></small></span><span className="side-note">{AGENT[d.agent]}</span></div>)}</div> : <p className="muted">Nessuna richiesta finora.</p>}
    </div></div>;
}
