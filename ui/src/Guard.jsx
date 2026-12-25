// Created by anvex2012
import { useState } from 'react';
import { AGENT, ANSWER, call, short, useData } from './lib.js';
import { Head, Switch } from './ui.jsx';
import { Modes, useChange } from './Modes.jsx';

export function Guard() {
  const { data: g } = useData('guard'); const { busy, message, run, set } = useChange(); const [text, setText] = useState(''); if (!g) return null;
  const state = (a) => a.error ?? (!a.present ? 'Non installato su questo computer' : a.on && !a.current ? 'Il controllo manca o è vecchio: spegni e riaccendi' : a.on ? (a.agent === 'codex' ? 'Attiva. In Codex apri /hooks e approva il controllo, altrimenti non blocca nulla' : 'Attiva in tutti i progetti') : 'Spenta');
  return <div className="column"><Head title="Protezione" text="Quando serve il tuo consenso compare una finestra con Nega e Acconsenti. Se non rispondi entro 2 minuti, l’azione è negata."><button className="plain" disabled={busy} onClick={() => run('Finestra di prova aperta: rispondi lì.', async () => `Hai risposto: ${ANSWER[(await call('testAlert')).answer].toLowerCase()}.`)}>Prova la finestra</button></Head>
    <div className="scroll pad narrow">{message ? <p role="status" className="notice">{message}</p> : null}{g.runtimeError ? <p className="warn">{g.runtimeError}</p> : null}{g.broken ? <p className="warn">Il file della protezione è rovinato: per sicurezza vale come attiva per tutte le IA.</p> : null}
      <h2>Modalità</h2><Modes mode={g.mode} disabled={busy} onPick={(mode) => set({ mode })} />
      <h2>IA protette</h2><div className="list">{g.agents.map((a) => <div key={a.agent} className="item"><span className="grow"><b>{AGENT[a.agent]}</b><small title={a.file}>{state(a)}</small></span><Switch checked={a.on} disabled={busy || (!a.present && !a.on)} label={`Protezione di ${AGENT[a.agent]}`} onChange={(v) => set({ agents: { [a.agent]: v } })} /></div>)}</div>
      <h2>Server conosciuti</h2><p className="muted">In Automatica gli altri server richiedono il tuo consenso. Valgono anche i sottodomini.</p>
      <form className="check" onSubmit={async (e) => { e.preventDefault(); if (text.trim()) { await set({ servers: [...g.servers, text.trim()] }); setText(''); } }}><input aria-label="Server da aggiungere" placeholder="Aggiungi un server, per esempio api.esempio.it" value={text} onChange={(e) => setText(e.target.value)} /><button className="primary" disabled={busy}>Aggiungi</button></form>
      {g.servers.length ? <div className="list">{g.servers.map((s) => <div key={s} className="item"><span className="grow"><code>{s}</code></span><button className="plain" disabled={busy} onClick={() => set({ servers: g.servers.filter((x) => x !== s) })} aria-label={`Togli ${s}`}>Togli</button></div>)}</div> : null}
      <details><summary>{`${g.known.length} già inclusi`}</summary><p className="muted">{g.known.join(', ')}</p></details>
      <h2>Ultime risposte</h2>{g.decisions.length ? <div className="list">{g.decisions.map((d) => <div key={d.id} className="item"><time>{new Date(d.ts).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</time><span className="grow"><b className={d.answer === 'allow' ? '' : 'warn'}>{ANSWER[d.answer]}</b><small><code>{short(d.title) || d.tool}</code></small></span><span className="side-note">{AGENT[d.agent]}</span></div>)}</div> : <p className="muted">Nessuna richiesta finora.</p>}
    </div></div>;
}
