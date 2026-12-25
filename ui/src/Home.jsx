// Created by anvex2012
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { Modes, MODES, useChange } from './Modes.jsx';
import { AGENT, STATUS, clock, describe, isPlace, listNames, many, short } from './lib.js';

const SAYS = { manual: 'ogni azione aspetta il tuo consenso.', auto: 'per le azioni rischiose e i server sconosciuti serve il tuo consenso.' };
export function Home({ o, go }) {
  const { busy, message, set } = useChange(); const { mode } = o.guard;
  const on = o.guard.agents.filter((a) => a.on && a.installed); const off = o.guard.agents.filter((a) => a.present && !(a.on && a.installed)); const names = (l) => listNames(l.map((a) => AGENT[a.agent]));
  const everyone = { agents: Object.fromEntries(off.map((a) => [a.agent, true])) }; const safe = on.length && mode !== 'full';
  const Icon = safe ? ShieldCheck : ShieldAlert; const t = o.today;
  const agents = o.processes.filter((p) => p.children || p.cwd !== '/');
  return (
    <div className="page">
      <section className={`hero ${safe ? 'on' : ''}`}>
        <Icon size={44} strokeWidth={1.6} aria-hidden />
        <div>
          <h1>{!on.length ? 'Protezione spenta' : mode === 'full' ? 'Accesso completo' : `Protezione attiva: ${MODES[mode][0].toLowerCase()}`}</h1>
          <p>{!on.length ? 'Le IA possono cancellare file e lanciare comandi senza chiederti nulla.' : `${mode === 'full' ? `${names(on)}: nessuna domanda, ogni azione viene registrata.` : `${names(on)}: ${SAYS[mode]}`}${off.length ? ` Non protetti: ${names(off)}.` : ''}`}</p>
        </div>
        {off.length ? <button className="primary" disabled={busy} onClick={() => set(everyone)}>{on.length ? 'Proteggi anche gli altri' : 'Attiva protezione'}</button> : <button className="plain" onClick={() => go('guard')}>Gestisci</button>}
      </section>
      <Modes mode={on.length ? mode : null} disabled={busy} onPick={(m) => set({ mode: m, ...(!on.length && everyone) })} />
      {message ? <p role="status" className="notice">{message}</p> : null}

      <h2>In esecuzione ora</h2>
      {agents.length ? <div className="list">{agents.map((p) => {
        const doing = o.running.find((e) => e.agent === p.agent && e.cwd?.toLowerCase() === p.cwd?.toLowerCase());
        return <button key={p.pid} className="item" onClick={() => go('process')}><i className={`dot ${doing ? 'live' : ''}`} /><span className="grow"><b>{AGENT[p.agent] ?? p.agent}</b><small>{doing ? <code>{describe(doing)}</code> : isPlace(p.cwd) ? short(p.cwd) : 'In attesa'}</small></span><span className="side-note">{p.children ? many(p.children, 'processo', 'processi') : ''}</span></button>;
      })}</div> : <p className="muted">Nessuna IA in esecuzione.</p>}

      <h2>Da controllare oggi</h2>
      <p className="muted">{`${many(t.actions, 'azione', 'azioni')}, ${many(t.deletes, 'cancellazione', 'cancellazioni')}, ${many(t.denied, 'bloccata', 'bloccate')}, ${many(t.unknown, 'server sconosciuto', 'server sconosciuti')}.`}</p>
      {o.alerts.length ? <div className="list">{o.alerts.map((e) => <button key={e.id} className="item" onClick={() => go('activity', { kind: ['delete', 'net'].includes(e.kind) ? e.kind : '', open: e.id })}><time>{clock(e.ts)}</time><span className="grow"><b className={e.status === 'denied' || e.kind === 'net' ? 'warn' : 'red'}>{e.status === 'denied' ? 'Bloccata' : e.kind === 'net' ? 'Server sconosciuto' : 'Cancellazione'}</b><small><code>{describe(e)}</code></small></span><span className="side-note">{AGENT[e.agent]}{e.status === 'error' ? `, ${STATUS.error}` : ''}</span></button>)}</div> : null}
    </div>
  );
}
