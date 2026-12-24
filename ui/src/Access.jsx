// Created by anvex2012
import { useState } from 'react';
import { AGENT, call, many, short, useData } from './lib.js';
import { Empty, Head } from './ui.jsx';

const V = { yes: 'Sì', no: 'No', rule: 'Vietato da regola', ask: 'Con conferma', unknown: 'Non noto' };
function Places({ places, agents, why }) {
  return <table><thead><tr><th>Percorso</th>{agents.map((a) => <th key={a}>{AGENT[a]}</th>)}</tr></thead><tbody>{places.map((p) => <tr key={p.path}><td><code>{short(p.path)}</code></td>{agents.map((a) => { const x = p.agents[a]; return <td key={a}><span className={`v ${x.read.v}`} title={x.read.why}>Legge: {V[x.read.v]}</span><span className={`v ${x.write.v}`} title={x.write.why}>Modifica: {V[x.write.v]}</span>{why ? <small>{x.read.why === x.write.why ? x.read.why : `${x.read.why}. ${x.write.why}`}</small> : null}{p.touched[a] ? <small>{many(p.touched[a], 'accesso registrato', 'accessi registrati')}</small> : null}</td>; })}</tr>)}</tbody></table>;
}
export function Access() {
  const [cwd, setCwd] = useState(''); const [text, setText] = useState(''); const [found, setFound] = useState(null); const { data: r, error } = useData('access', { cwd }, { live: false });
  if (error) return <Empty>{`Permessi non disponibili: ${error}`}</Empty>; if (!r) return null; const agents = r.profiles.map((p) => p.agent); const rules = r.profiles.flatMap((p) => p.rules.map((x) => ({ ...x, agent: p.agent }))); const deny = rules.filter((x) => x.effect === 'deny'); const other = rules.filter((x) => x.effect !== 'deny');
  const table = (l) => <table><tbody>{l.map((x, i) => <tr key={i}><td>{AGENT[x.agent]}</td><td>{{ deny: 'Vieta', ask: 'Chiede', allow: 'Consente' }[x.effect]}</td><td><code>{x.rule}</code></td><td className="muted" title={x.file}>{x.scope}</td></tr>)}</tbody></table>;
  return <div className="column"><Head title="Permessi" text="Cosa ogni IA può vedere e modificare, secondo regole, sandbox e permessi dei file." /><div className="scroll pad">
    <form className="check" onSubmit={async (e) => { e.preventDefault(); if (text.trim()) setFound(await call('check', { path: text.trim(), cwd })); }}><select aria-label="Progetto" value={cwd} onChange={(e) => { setCwd(e.target.value); setFound(null); }}><option value="">Qualsiasi progetto</option>{r.projects.map((p) => <option key={p} value={p}>{short(p)}</option>)}</select><input aria-label="Percorso da verificare" placeholder="Verifica un percorso, per esempio ~/.ssh" value={text} onChange={(e) => setText(e.target.value)} /><button className="primary">Verifica</button></form>
    <div aria-live="polite">{found ? <><Places places={[found]} agents={agents} why />{found.exists ? null : <p className="muted">Questo percorso non esiste sul disco.</p>}</> : null}</div>
    <h2>Cosa non possono vedere</h2>{deny.length ? table(deny) : <p className="muted">Nessuna regola vieta qualcosa: le IA possono leggere quasi tutto ciò che puoi leggere tu.</p>}
    <h2>Luoghi sensibili</h2><p className="muted">Passa sopra una voce per il motivo. Le protezioni del sistema operativo possono bloccare altro.</p><Places places={r.places} agents={agents} />
    <h2>Come lavora ogni IA</h2><table><thead><tr><th>IA</th><th>Modalità</th><th>Sandbox</th><th>Dettagli</th></tr></thead><tbody>{r.profiles.map((p) => <tr key={p.agent}><td>{AGENT[p.agent]}</td><td>{p.mode ?? 'Non nota'}</td><td>{p.sandbox}</td><td>{p.agent === 'codex' ? <small>Ultima sessione in {short(p.cwd)}. Scrive in: {p.entries.filter((x) => x.access === 'write').map((x) => short(x.path)).join(', ') || 'nessuna cartella'}</small> : null}{p.errors.map((x) => <small key={x} className="warn">{x}</small>)}</td></tr>)}</tbody></table>
    {other.length ? <><h2>Altre regole</h2>{table(other)}</> : null}
  </div></div>;
}
