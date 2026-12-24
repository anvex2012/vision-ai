// Created by anvex2012
import { useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { AGENT, many, useData } from './lib.js';
import { Empty, Head } from './ui.jsx';

const make = (name, path) => ({ name, path, kids: new Map(), read: 0, write: 0, delete: 0, agents: new Set(), own: false });
function build(list) {
  const root = make('', '');
  for (const f of list) { let n = root; for (const part of f.dir.split('/').filter(Boolean)) { if (!n.kids.has(part)) n.kids.set(part, make(part, `${n.path}/${part}`)); n = n.kids.get(part); for (const k of ['read', 'write', 'delete']) n[k] += f[k]; f.agents.forEach((a) => n.agents.add(a)); } n.own = true; }
  return root;
}
function Node({ node, depth, go }) {
  let n = node; let name = depth ? n.name : `/${n.name}`; while (n.kids.size === 1 && !n.own) { [n] = n.kids.values(); name += `/${n.name}`; }
  const [open, setOpen] = useState(depth < 2);
  return (
    <li><div className="folder">{n.kids.size ? <button className="twist" aria-expanded={open} aria-label={`${open ? 'Chiudi' : 'Apri'} ${n.path}`} onClick={() => setOpen(!open)}><ChevronRight size={14} aria-hidden /></button> : <i className="twist" />}
      <button className="what" title={`Mostra le azioni in ${n.path}`} onClick={() => go('activity', { dir: n.path })}><code>{name}</code></button><span className="muted">{[...n.agents].map((a) => AGENT[a]).join(', ')}</span>{n.write ? <span className="amber">{many(n.write, 'modifica', 'modifiche')}</span> : null}{n.delete ? <span className="red">{many(n.delete, 'cancellazione', 'cancellazioni')}</span> : null}{n.read ? <span className="muted">{many(n.read, 'lettura', 'letture')}</span> : null}</div>
      {open && n.kids.size ? <ul>{[...n.kids.values()].map((k) => <Node key={k.path} node={k} depth={depth + 1} go={go} />)}</ul> : null}</li>
  );
}
export function Folders({ go }) {
  const [agent, setAgent] = useState(''); const [text, setText] = useState(''); const { data } = useData('folders', { agent });
  const root = useMemo(() => (data ? build(data.filter((f) => f.dir.toLowerCase().includes(text.trim().toLowerCase()))) : null), [data, text]);
  return <div className="column"><Head title="Cartelle" text="Dove le IA hanno letto, modificato o cancellato. Premi una cartella per vedere le azioni."><div className="tools"><input type="search" aria-label="Cerca cartella" placeholder="Cerca cartella" value={text} onChange={(e) => setText(e.target.value)} /><select aria-label="Agente" value={agent} onChange={(e) => setAgent(e.target.value)}><option value="">Tutte le IA</option>{['claude', 'codex', 'copilot', 'cursor'].map((a) => <option key={a} value={a}>{AGENT[a]}</option>)}</select></div></Head>
    <div className="scroll pad">{!root ? null : root.kids.size ? <ul className="tree">{[...root.kids.values()].map((n) => <Node key={n.path} node={n} depth={0} go={go} />)}</ul> : <Empty>Nessuna cartella trovata.</Empty>}</div></div>;
}
