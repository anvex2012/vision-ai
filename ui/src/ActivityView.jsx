// Created by anvex2012
import { Fragment, useCallback, useDeferredValue, useState } from 'react';
import { AGENT, ANSWER, SERVER, STATUS, VERB, call, clock, day, describe, num, short, useData } from './lib.js';
import { Empty, Facts, Head, Lines, Panel } from './ui.jsx';

const KINDS = [['', 'Tutto'], ['terminal', 'Comandi'], ['write', 'Modifiche'], ['delete', 'Cancellazioni'], ['read,search', 'Letture'], ['net', 'Rete'], ['web,mcp', 'Internet e connettori'], ['message', 'Messaggi']];
const SAID = { richiesta: 'Richiesta', risposta: 'Risposta', ragionamento: 'Ragionamento' };

function under(e) {
  if (e.kind === 'message') return `${SAID[e.tool]}, ${e.project ?? ''}`;
  if (e.agent === 'disk') return 'Scoperto controllando il disco: nessun comando lo aveva dichiarato';
  if (e.net) return `${e.net.program}, porta ${e.net.port}`;
  if (e.deletes.length) return `${e.confirmed ? 'Verificato sul disco. ' : ''}${short(e.title)}`;
  return e.scripts.length ? `Script: ${e.scripts.map((s) => short(s.target)).join(', ')}` : short(e.cwd) || e.project;
}

export function ActivityView({ initial, sessions, ready }) {
  const [kind, setKind] = useState(initial.kind ?? ''); const [text, setText] = useState(''); const [agent, setAgent] = useState(''); const [session, setSession] = useState(''); const [dir, setDir] = useState(initial.dir ?? ''); const [limit, setLimit] = useState(150); const [open, setOpen] = useState(initial.open ?? null);
  const q = useDeferredValue(text.trim()); const { data } = useData('events', { kind, q, agent, session, dir, limit }); const close = useCallback(() => setOpen(null), []); let last = '';
  return (
    <div className="split">
      <div className="column">
        <Head title="Attività"><div className="tools"><input type="search" aria-label="Cerca" placeholder="Cerca" value={text} onChange={(e) => setText(e.target.value)} />
          <select aria-label="Agente" value={agent} onChange={(e) => setAgent(e.target.value)}><option value="">Tutte le IA</option>{['claude', 'codex', 'copilot', 'cursor', 'disk'].map((a) => <option key={a} value={a}>{AGENT[a]}</option>)}</select>
          <select aria-label="Sessione" value={session} onChange={(e) => setSession(e.target.value)}><option value="">Tutte le sessioni</option>{sessions.map((s) => <option key={s.agent + s.session} value={s.session}>{`${s.project ?? 'Senza cartella'}, ${AGENT[s.agent]}, ${day(s.last)} ${clock(s.last).slice(0, 5)}`}</option>)}</select></div></Head>
        <div className="segments" role="group" aria-label="Tipo di azione">{KINDS.map(([k, l]) => <button key={k} aria-pressed={kind === k} onClick={() => { setKind(k); setLimit(150); }}>{l}</button>)}{dir ? <button aria-pressed onClick={() => setDir('')} aria-label="Togli il filtro cartella">{`In ${short(dir)} ×`}</button> : null}</div>
        <div className="scroll">
          {!data ? null : !data.events.length ? <Empty>{ready ? 'Nessuna azione con questi filtri.' : 'Leggo i registri delle IA…'}</Empty> : data.events.map((e) => {
            const d = day(e.ts); const head = d !== last; last = d;
            return <Fragment key={e.id}>{head ? <h2 className="day">{d}</h2> : null}<button className={`row ${e.kind} ${e.server ?? ''}`} aria-pressed={open === e.id} onClick={() => setOpen(e.id)}>
              <time>{e.approx ? 'circa' : clock(e.ts)}</time><span className="verb">{VERB[e.kind]}</span><span className="what"><code>{describe(e)}</code><small>{under(e)}</small></span><span className="who">{AGENT[e.agent]}<small className={e.status}>{e.net ? SERVER[e.server] : e.kind === 'message' || (e.status === 'ok' && !e.guard) ? '' : e.guard && ['ok', 'unknown'].includes(e.status) ? ANSWER[e.guard] : STATUS[e.status]}</small></span></button></Fragment>;
          })}
          {data && data.total > data.events.length ? <p className="more">{`${num(data.events.length)} di ${num(data.total)}`} {limit < 1000 ? <button className="plain" onClick={() => setLimit(Math.min(limit + 350, 1000))}>Mostra altre</button> : 'Usa i filtri per vedere le altre.'}</p> : null}
        </div>
      </div>
      {open ? <Detail id={open} onClose={close} /> : null}
    </div>
  );
}

function Detail({ id, onClose }) {
  const { data: e } = useData('event', { id }); const [said, setSaid] = useState(null); if (!e) return null;
  const trust = async () => { setSaid('Rispondi nella finestra di conferma.'); try { const g = await call('guard'); setSaid((await call('setGuard', { servers: [...g.servers, e.title] })).message); } catch (x) { setSaid(x.message); } };
  const why = !e.guard ? null : e.why?.length ? e.why.join('. ') : e.guard === 'auto' ? 'Nessun rischio trovato' : null;
  const code = e.kind === 'message' ? 'Testo' : ['command', 'delete', 'net'].includes(e.kind) ? 'Comando' : 'Contenuto';
  return (
    <Panel title={e.kind === 'message' ? SAID[e.tool] : VERB[e.kind]} onClose={onClose}>
      <Facts items={[['IA', AGENT[e.agent] + (e.sub ? ' (sotto-agente)' : '')], ['Quando', `${e.approx ? 'circa ' : ''}${new Date(e.ts).toLocaleString('it-IT')}`], ['Durata', e.end && e.agent !== 'disk' && e.kind !== 'message' && !e.net ? `${((e.end - e.ts) / 1000).toLocaleString('it-IT', { maximumFractionDigits: 1 })} s` : null], ['Esito', e.kind === 'message' || e.net ? null : STATUS[e.status]], ['Controllo', ANSWER[e.guard]], ['Motivo', why], ['Server', e.net ? `${e.net.host ?? 'nome non trovato'} (${SERVER[e.server].toLowerCase()})` : null], ['Indirizzo', e.net ? `${e.net.ip}, porta ${e.net.port}` : null], ['Processo', e.net ? `${e.net.program}, ${e.net.pid}` : null], ['Cartella', short(e.cwd)], ['Scopo', e.note], ['Sul disco', e.confirmed ? `${e.confirmed === 1 ? '1 file sparito' : `${e.confirmed} file spariti`}, verificato` : null], ['Sospetti', e.suspects ? e.suspects.map((a) => AGENT[a]).join(', ') || 'Nessuna IA attiva: forse sei stato tu' : null]]} />
      {e.server === 'unknown' ? <button className="plain" onClick={trust}>Segna come conosciuto</button> : null}{said ? <p role="status" className="muted">{said}</p> : null}
      {e.net ? <p className="muted">Le connessioni ripetute entro 10 minuti compaiono una volta sola.{e.net.host ? ' Il nome è dedotto dall’indirizzo.' : ''}</p> : <Lines title="Server nominati" items={(e.hosts ?? []).map((h) => (h === '?' ? 'Non leggibile dal comando' : h))} />}
      <Lines title={e.status === 'denied' ? 'Voleva cancellare' : 'Cancella'} danger items={e.deletes.map((d) => `${short(d.path)} (${d.how})`)} />
      <Lines title="Script eseguiti" items={e.scripts.map((s) => `${s.runner}: ${short(s.target)}`)} />
      {e.agent === 'disk' ? null : <section><h3>{code}</h3><pre>{e.detail || e.title}</pre></section>}
      <Lines title="Legge" items={e.reads.map(short)} /><Lines title="Modifica" items={e.writes.map(short)} />
      {e.output ? <section><h3>Risultato</h3><pre>{e.output}</pre></section> : null}
    </Panel>
  );
}
