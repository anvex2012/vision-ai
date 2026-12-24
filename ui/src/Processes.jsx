// Created by anvex2012
import { useCallback, useState } from 'react';
import { AGENT, call, clock, isPlace, memory, short, useData } from './lib.js';
import { Empty, Facts, Head, Lines, Panel } from './ui.jsx';

export function Processes() {
  const { data } = useData('processes'); const [open, setOpen] = useState(null); const [message, setMessage] = useState(null); const [busy, setBusy] = useState(null); const close = useCallback(() => setOpen(null), []);
  const stop = async (p) => { setBusy(p.pid); const r = await call('kill', { pid: p.pid, start: p.start }).catch((e) => ({ message: e.message })); setBusy(null); if (!r.canceled) { setMessage(r.message ?? (r.stopped === 1 ? 'Processo fermato.' : `${r.stopped} processi fermati.`)); if (r.ok) setOpen(null); } };
  if (!data) return null;
  const row = (p, agent, depth) => <div key={`${p.pid}@${p.start}`} className="proc" data-depth={Math.min(depth, 5)}><button className="what" onClick={() => setOpen({ ...p, agent })}><code>{short(p.cmd)}</code></button><span>{memory(p.mem)}</span><span>{p.elapsed}</span>{p.self ? <span className="slot">Vision AI</span> : <button className="slot stop" disabled={busy === p.pid} onClick={() => stop(p)} aria-label={`Ferma il processo ${p.pid}`}>{busy === p.pid ? 'Fermo…' : 'Ferma'}</button>}</div>;
  return (
    <div className="split"><div className="column"><Head title="Processi" text="Tutto ciò che le IA tengono in esecuzione. Ferma chiude anche i processi figli." />
      <div className="scroll pad">
        {message ? <p role="status" className="notice">{message}</p> : null}{data.error ? <p className="warn">Processi non leggibili: {data.error}</p> : null}
        {data.agents.length ? data.agents.map((a) => <section key={a.pid}><h2>{AGENT[a.agent] ?? a.agent}<small>{isPlace(a.cwd) ? short(a.cwd) : ''}</small></h2>{row(a, a.agent, 0)}{a.children.map((c) => row(c, a.agent, c.depth + 1))}</section>) : <Empty>Nessuna IA in esecuzione.</Empty>}
        {data.orphans.length ? <section><h2>Rimasti attivi<small>Avviati da un’IA che non li controlla più</small></h2>{data.orphans.map((p) => row(p, p.agent, 0))}</section> : null}
        {data.ended.length ? <section><h2>Terminati di recente</h2>{data.ended.map((p, i) => <div key={`${p.pid}-${p.end}-${i}`} className="proc ended"><span className="what" title={p.cmd}><code>{short(p.cmd)}</code></span><span>{AGENT[p.agent] ?? p.agent}</span><span>{clock(p.end)}</span></div>)}</section> : null}
      </div></div>
      {open ? <Detail p={open} onClose={close} /> : null}</div>
  );
}
function Detail({ p, onClose }) {
  const { data: d, error } = useData('process', { pid: p.pid }, { live: false });
  return <Panel title={AGENT[p.agent] ?? p.agent} onClose={onClose}><Facts items={[['Processo', String(p.pid)], ['Avviato da', String(p.ppid)], ['Attivo da', p.elapsed], ['CPU', `${p.cpu.toLocaleString('it-IT')}%`], ['Memoria', memory(p.mem)]]} /><section><h3>Comando</h3><pre>{p.cmd}</pre></section>{error ? <p className="warn">{error}</p> : !d ? <p className="muted">Leggo file e connessioni…</p> : <><Lines title="Connessioni di rete aperte" items={d.net} />{d.files ? <Lines title="File aperti ora" items={d.files.map(short)} /> : <p className="muted">Windows non permette di elencare i file aperti.</p>}</>}</Panel>;
}
