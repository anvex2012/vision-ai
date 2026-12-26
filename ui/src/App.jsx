// Created by anvex2012
import { useCallback, useEffect, useState } from 'react';
import { Activity, Cpu, FolderTree, House, KeyRound, ShieldCheck, ShieldOff, SquareTerminal } from 'lucide-react';
import { Version, num, useData } from './lib.js';
import { ActivityView } from './ActivityView.jsx';
import { Home } from './Home.jsx';
import { LogView } from './Log.jsx';
import { Processes } from './Processes.jsx';
import { Folders } from './Folders.jsx';
import { Access } from './Access.jsx';
import { Guard } from './Guard.jsx';
import { Mini } from './Mini.jsx';
import { Boundary } from './ui.jsx';

const NAV = [['home', 'Panoramica', House], ['activity', 'Attività', Activity], ['log', 'Log', SquareTerminal], ['process', 'Processi', Cpu], ['folders', 'Cartelle', FolderTree], ['access', 'Permessi', KeyRound], ['guard', 'Protezione', ShieldCheck]];

export default function App() {
  const [version, bump] = useState(0);
  useEffect(() => window.vision.onChange((what) => { if (what !== 'log') bump((v) => v + 1); }), []);
  return <Version.Provider value={version}><Shell /></Version.Provider>;
}

function Shell() {
  const [view, setView] = useState('home'); const [filter, setFilter] = useState({}); const { data: o, error } = useData('overview');
  const go = useCallback((v, f = {}) => { if (v === 'delete' || v === 'net') { f = { kind: v }; v = 'activity'; } if (v === 'command') { f = { show: v }; v = 'guard'; } setFilter({ ...f, at: Date.now() }); setView(v); }, []);
  useEffect(() => window.vision.onOpen(go), [go]);
  const on = o?.guard.mode !== 'full' && !!o?.guard.agents.some((a) => a.on && a.installed);
  const count = o && { process: o.processes.reduce((n, p) => n + 1 + p.children, o.orphans) };
  return (
    <div className="shell">
      <aside className="side">
        <nav aria-label="Sezioni">
          {NAV.map(([id, label, Icon]) => {
            const I = id === 'guard' && !on ? ShieldOff : Icon;
            return <button key={id} aria-current={view === id ? 'page' : undefined} onClick={() => go(id)}><I size={17} strokeWidth={1.9} aria-hidden /><span>{label}</span>{count?.[id] ? <em>{num(count[id])}</em> : null}</button>;
          })}
        </nav>
        <p className="foot">{!o ? '' : !o.ready ? 'Leggo i registri…' : `${num(o.total)} eventi in ${o.days} giorni`}{o && !o.live ? <><br />Rilevamento immediato dei processi non attivo</> : null}</p>
      </aside>
      <main>
        <div className="drag"><Mini /></div>
        <Boundary key={view}>{error ? <p className="empty">Dati non disponibili: {error}</p> : !o ? null
          : view === 'home' ? <Home o={o} go={go} />
          : view === 'activity' ? <ActivityView key={filter.at} initial={filter} sessions={o.sessions} ready={o.ready} />
          : view === 'log' ? <LogView />
          : view === 'process' ? <Processes />
          : view === 'folders' ? <Folders go={go} />
          : view === 'access' ? <Access />
          : <Guard key={filter.at} show={filter.show} />}</Boundary>
      </main>
    </div>
  );
}
