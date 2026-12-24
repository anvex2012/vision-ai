// Created by anvex2012
import { useState } from 'react';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { AGENT, STATUS, call, clock, describe, isPlace, listNames, many, short } from './lib.js';

export function Home({ o, go }) {
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState(null);
  const on = o.guard.agents.filter((a) => a.on && a.installed); const off = o.guard.agents.filter((a) => a.present && !(a.on && a.installed)); const names = (l) => listNames(l.map((a) => AGENT[a.agent]));
  const enable = async () => { setBusy(true); const r = await call('setGuard', { agents: Object.fromEntries(off.map((a) => [a.agent, true])) }).catch((e) => ({ message: e.message })); setMessage(r.message); setBusy(false); };
  const Icon = on.length ? ShieldCheck : ShieldAlert; const t = o.today;
  const agents = o.processes.filter((p) => p.children || p.cwd !== '/');
  return (
    <div className="page">
      <section className={`hero ${on.length ? 'on' : ''}`}>
        <Icon size={44} strokeWidth={1.6} aria-hidden />
        <div>
          <h1>{on.length ? 'Protezione attiva' : 'Protezione spenta'}</h1>
          <p>{on.length ? `${names(on)}: prima delle azioni rischiose serve il tuo consenso.${off.length ? ` Non protetti: ${names(off)}.` : ''}` : 'Le IA possono cancellare file e lanciare comandi senza chiederti nulla.'}</p>
          {message ? <p role="status" className="warn">{message}</p> : null}
        </div>
        {off.length ? <button className="primary" disabled={busy} onClick={enable}>{busy ? 'Attivo…' : on.length ? 'Proteggi anche gli altri' : 'Attiva protezione'}</button> : <button className="plain" onClick={() => go('guard')}>Gestisci</button>}
      </section>

      <h2>In esecuzione ora</h2>
      {agents.length ? <div className="list">{agents.map((p) => {
        const doing = o.running.find((e) => e.agent === p.agent && e.cwd?.toLowerCase() === p.cwd?.toLowerCase());
        return <button key={p.pid} className="item" onClick={() => go('process')}><i className={`dot ${doing ? 'live' : ''}`} /><span className="grow"><b>{AGENT[p.agent] ?? p.agent}</b><small>{doing ? <code>{describe(doing)}</code> : isPlace(p.cwd) ? short(p.cwd) : 'In attesa'}</small></span><span className="side-note">{p.children ? many(p.children, 'processo', 'processi') : ''}</span></button>;
      })}</div> : <p className="muted">Nessuna IA in esecuzione.</p>}

      <h2>Da controllare oggi</h2>
      <p className="muted">{`${many(t.actions, 'azione', 'azioni')}, ${many(t.deletes, 'cancellazione', 'cancellazioni')}, ${many(t.denied, 'bloccata', 'bloccate')}.`}</p>
      {o.alerts.length ? <div className="list">{o.alerts.map((e) => <button key={e.id} className="item" onClick={() => go('activity', { kind: e.kind === 'delete' ? 'delete' : '', open: e.id })}><time>{clock(e.ts)}</time><span className="grow"><b className={e.status === 'denied' ? 'warn' : 'red'}>{e.status === 'denied' ? 'Bloccata' : 'Cancellazione'}</b><small><code>{describe(e)}</code></small></span><span className="side-note">{AGENT[e.agent]}{e.status === 'error' ? `, ${STATUS.error}` : ''}</span></button>)}</div> : null}
    </div>
  );
}
