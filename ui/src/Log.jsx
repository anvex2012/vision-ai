// Created by anvex2012
import { Fragment, memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, Download } from 'lucide-react';
import { AGENT, ANSWER, SERVER, STATUS, VERB, call, clock, day, many, num, short } from './lib.js';
import { Empty, Head } from './ui.jsx';

const TYPES = [['command', 'Comandi'], ['file', 'File'], ['process', 'Processi'], ['net', 'Rete'], ['tool', 'Strumenti'], ['message', 'Messaggi']];
const USUAL = TYPES.map(([t]) => t).filter((t) => t !== 'message'); const PAGE = 300; const LINES = 8; const CLAMP = { command: 6, process: 2, message: 6 };
const size = (n) => (n > 1e6 ? `${(n / 1e6).toLocaleString('it-IT', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
const took = (e) => (e.end - e.ts >= 50 ? `${((e.end - e.ts) / 1000).toLocaleString('it-IT', { maximumFractionDigits: 1 })} s` : '');

// Si ricarica a ogni novità, una richiesta alla volta.
function useLog(query) {
  const [state, set] = useState({ data: null, error: null }); const key = JSON.stringify(query);
  useEffect(() => {
    let alive = true; let busy = false; let again = false;
    const load = async () => { if (busy) { again = true; return; } busy = true; try { const data = await call('log', JSON.parse(key)); if (alive) set({ data, error: null }); } catch (e) { if (alive) set((s) => ({ ...s, error: e.message })); } busy = false; if (again && alive) { again = false; load(); } };
    load(); const off = window.vision.onChange(load); return () => { alive = false; off(); };
  }, [key]);
  return state;
}

function outcome(e) {
  if (e.server) return SERVER[e.server];
  if (e.type === 'process') return [e.status === 'running' ? 'In corso' : e.signal ? `Fermato (segnale ${e.signal})` : e.code ? `Uscita ${e.code}` : e.status === 'unknown' ? 'Fine non registrata' : '', took(e)].filter(Boolean).join(', ');
  if (e.type === 'message') return '';
  return [e.status === 'ok' || (e.status === 'unknown' && e.guard) ? (e.guard ? ANSWER[e.guard] : '') : e.status === 'denied' && e.guard ? ANSWER[e.guard] : STATUS[e.status], took(e)].filter(Boolean).join(', ');
}
const same = (a, b) => a.onHold === b.onHold && ['id', 'status', 'end', 'guard', 'server', 'more', 'out', 'code'].every((k) => a.e[k] === b.e[k]);
const Line = memo(function Line({ e, onHold }) {
  const [full, setFull] = useState(null); const [busy, setBusy] = useState(false); const [failed, setFailed] = useState(null);
  const lines = (e.out ?? '').trimEnd().split('\n'); const command = e.type === 'command'; const max = CLAMP[e.type]; const long = !!max && (e.text.split('\n').length > max || e.text.length > max * 80); const hidden = e.more || long || lines.length > LINES; const fold = long && !full ? ` fold ${e.type}` : '';
  const toggle = async () => { onHold(); if (full) { setFull(null); return; } setBusy(true); setFailed(null); try { const r = await call('logFull', { id: e.id }); if (r) setFull(r); else setFailed('Questa voce non è più disponibile.'); } catch (x) { setFailed(x.message); } setBusy(false); };
  const text = command && full ? full.detail || e.text : e.text; const extra = full && !command && e.type !== 'message' && e.type !== 'process' ? full.detail : ''; const out = full ? full.output.trimEnd() : lines.slice(0, LINES).join('\n');
  return (
    <div className={`line ${e.type} ${e.status} ${e.server ?? ''} ${e.kind === 'delete' ? 'delete' : ''}`}>
      <time dateTime={new Date(e.ts).toISOString()}>{e.approx ? 'circa' : clock(e.ts)}</time><span className={`from ${e.agent}`}>{AGENT[e.agent] ?? e.agent}</span>
      <div className="said">
        {command ? <pre className={`cmd${fold}`}><i title={e.cwd ?? undefined}>{`${short(e.cwd).split(/[\\/]/).at(-1) || '/'} $ `}</i>{text}</pre> : e.type === 'process' ? <pre className={fold} title={e.cwd ?? undefined}>{short(full?.detail || text)}</pre> : e.server ? <pre><b>{e.text}</b>{`:${e.port} da ${e.program}`}</pre> : e.type === 'message' ? <p className={fold}>{full?.detail || text}</p> : <pre><b>{VERB[e.kind]}</b>{` ${short(text)}`}</pre>}
        {e.deletes?.length ? <p className="kills">{`Cancella ${e.deletes.map(short).join(', ')}${e.deleteCount > e.deletes.length ? ` e altri ${e.deleteCount - e.deletes.length}` : ''}`}</p> : null}
        {e.guard && e.why?.length ? <p className="why">{e.why.join('. ')}</p> : null}
        {extra ? <pre className="out">{extra}</pre> : null}{out ? <pre className="out">{out}</pre> : null}
        {full && !full.whole ? <p className="why">Il registro dell’IA non c’è più: il testo può essere incompleto.</p> : null}{failed ? <p className="why">{failed}</p> : null}
        {hidden ? <button className="link" aria-expanded={!!full} disabled={busy} onClick={toggle}>{busy ? 'Carico…' : full ? 'Riduci' : command || e.type === 'message' || e.type === 'process' ? 'Mostra tutto' : 'Mostra dettagli'}</button> : null}
      </div>
      <span className="done">{outcome(e)}</span>
    </div>
  );
}, same);

const PERIODS = [['1', 'Ultime 24 ore'], ['7', 'Ultimi 7 giorni'], ['0', 'Tutto']]; const FORMATS = [['text', 'Testo', 'Si legge con qualsiasi programma'], ['json', 'JSON', 'Una voce per riga, per analizzarlo con altri strumenti']];
function Save({ box, filters, messages, first, onSaved }) {
  const [days, setDays] = useState('7'); const [format, setFormat] = useState('text'); const [only, setOnly] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState(null);
  const go = async (ev) => {
    ev.preventDefault(); setBusy(true); setError(null);
    try { const r = await call('exportLog', { format, ...(days !== '0' && { from: Date.now() - Number(days) * 864e5 }), ...(only ? filters : messages && { types: TYPES.map(([t]) => t) }) }); if (r.ok) { box.current.close(); onSaved(r); } } catch (x) { setError(`Log non salvato: ${x.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '')}`); }
    setBusy(false);
  };
  return (
    <dialog ref={box} className="sheet" aria-labelledby="save-title" onCancel={(ev) => { if (busy) ev.preventDefault(); }}><form onSubmit={go}>
      <h2 id="save-title">Scarica log</h2>
      <fieldset disabled={busy}><legend>Periodo</legend>{PERIODS.map(([v, l]) => <label key={v}><input type="radio" name="days" checked={days === v} onChange={() => setDays(v)} /><span>{l}{v === '0' && first ? <small>{`Dal ${new Date(first).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' })}`}</small> : null}</span></label>)}</fieldset>
      <fieldset disabled={busy}><legend>Formato</legend>{FORMATS.map(([v, l, d]) => <label key={v}><input type="radio" name="format" checked={format === v} onChange={() => setFormat(v)} /><span>{l}<small>{d}</small></span></label>)}</fieldset>
      {filters ? <label><input type="checkbox" checked={only} disabled={busy} onChange={(ev) => setOnly(ev.target.checked)} /><span>Solo le voci filtrate adesso</span></label> : null}
      <p className="muted">I risultati dei comandi sono interi. I segreti riconosciuti sono nascosti, ma controlla il file prima di condividerlo.</p>{error ? <p role="alert" className="warn">{error}</p> : null}
      <footer><button type="button" className="plain" disabled={busy} onClick={() => box.current.close()}>Annulla</button><button className="primary" disabled={busy}>{busy ? 'Preparo il file…' : 'Salva'}</button></footer>
    </form></dialog>
  );
}

export function LogView() {
  const [text, setText] = useState(''); const [agent, setAgent] = useState(''); const [types, setTypes] = useState(USUAL); const [limit, setLimit] = useState(PAGE); const [until, setUntil] = useState(null); const [saved, setSaved] = useState(null);
  const q = useDeferredValue(text.trim()); const { data, error } = useLog({ q, agent, types, limit, ...(until && { until }) }); const list = types.length ? data?.entries ?? [] : [];
  const box = useRef(null); const sheet = useRef(null); const top = useRef(0); const keep = useRef(null); const newest = useRef(null); newest.current = list.at(-1)?.ts ?? null;
  const hold = useCallback(() => setUntil((u) => u ?? newest.current), []); const live = () => { setUntil(null); setLimit(PAGE); };
  const pick = (fn) => { fn(); live(); };
  // Dal vivo resta in fondo; quando si caricano voci precedenti la lettura non si sposta.
  useLayoutEffect(() => { const b = box.current; if (!b) return; if (keep.current !== null) { b.scrollTop = b.scrollHeight - keep.current; keep.current = null; } else if (until === null) b.scrollTop = b.scrollHeight; top.current = b.scrollTop; }, [data, until]);
  // Dal vivo resta in fondo anche quando cambia la dimensione della finestra.
  useEffect(() => { if (until !== null) return undefined; const b = box.current; const o = new ResizeObserver(() => { b.scrollTop = b.scrollHeight; top.current = b.scrollTop; }); o.observe(b); return () => o.disconnect(); }, [until]);
  const scroll = () => { const b = box.current; const end = b.scrollHeight - b.scrollTop - b.clientHeight < 24; if (end && until !== null) live(); else if (!end && until === null && b.scrollTop < top.current - 2) hold(); top.current = b.scrollTop; };
  const older = () => { keep.current = box.current.scrollHeight - box.current.scrollTop; hold(); setLimit((n) => Math.min(n + 500, 5000)); };
  const usual = types.length === USUAL.length && USUAL.every((t) => types.includes(t)); const filters = q || agent || !usual ? { ...(q && { q }), ...(agent && { agent }), types } : null; let last = '';
  return (
    <div className="column">
      <Head title="Log" text="Tutto ciò che succede nel terminale, dal vivo."><button className="primary with-icon" onClick={() => { setSaved(null); sheet.current.showModal(); sheet.current.querySelector('input:checked')?.focus(); }}><Download size={16} strokeWidth={2.2} aria-hidden />Scarica log</button></Head>
      <div className="bar"><input type="search" aria-label="Cerca nel log" placeholder="Cerca" value={text} onChange={(e) => pick(() => setText(e.target.value))} />
        <select aria-label="Origine" value={agent} onChange={(e) => pick(() => setAgent(e.target.value))}><option value="">Tutte le origini</option>{['terminal', 'claude', 'codex', 'copilot', 'cursor', 'disk'].map((a) => <option key={a} value={a}>{AGENT[a]}</option>)}</select>
        <div className="segments" role="group" aria-label="Cosa mostrare">{TYPES.map(([t, l]) => <button key={t} aria-pressed={types.includes(t)} onClick={() => pick(() => setTypes(types.includes(t) ? types.filter((x) => x !== t) : [...types, t]))}>{l}</button>)}</div></div>
      {saved ? <p role="status" className="notice saved">{`Salvate ${many(saved.count, 'voce', 'voci')} in ${saved.name} (${size(saved.bytes)}).`}<button className="plain" onClick={() => call('showLog')}>{window.vision.platform === 'darwin' ? 'Mostra nel Finder' : 'Mostra nella cartella'}</button></p> : null}
      {error || data?.error ? <p role="alert" className="notice warn">{error ? `Log non disponibile: ${error}` : `Il log non viene salvato sul disco: ${data.error}`}</p> : data?.full ? <p className="notice warn">Oggi ci sono stati troppi processi: i nuovi non vengono più registrati fino a domani.</p> : null}
      <div className="console" ref={box} onScroll={scroll} role="log" aria-live="off" aria-label="Log del terminale" tabIndex={0}>
        {!data ? null : !types.length ? <Empty>Scegli almeno un tipo di voce.</Empty> : !list.length ? <Empty>{!data.ready ? 'Leggo i registri delle IA…' : filters ? 'Nessuna voce con questi filtri.' : 'Ancora nessuna attività.'}</Empty> : <>
          {data.total > list.length ? limit < 5000 ? <button className="link older" onClick={older}>{`Mostra le precedenti (${num(data.total - list.length)})`}</button> : <p className="muted older">Per vedere le voci più vecchie usa i filtri o scarica il log.</p> : null}
          {list.map((e) => { const d = day(e.ts); const head = d !== last; last = d; return <Fragment key={e.id}>{head ? <h2 className="day">{d}</h2> : null}<Line e={e} onHold={hold} /></Fragment>; })}
        </>}
      </div>
      <footer className="status"><span role="status">{until === null ? <><i className="dot live" />Dal vivo</> : <><i className="dot" />In pausa</>}</span>{until === null ? null : <button className="plain with-icon" onClick={live}><ArrowDown size={14} strokeWidth={2.2} aria-hidden />{data?.newer ? `Vai agli ultimi (${many(data.newer, 'nuova voce', 'nuove voci')})` : 'Vai agli ultimi'}</button>}
        <span className="count">{data && types.length ? `${num(data.total + data.newer)} voci${data.first ? `, conservate dal ${new Date(data.first).toLocaleDateString('it-IT', { day: 'numeric', month: 'long' })}` : ''}` : ''}</span></footer>
      <Save box={sheet} filters={filters} messages={types.includes('message')} first={data?.first} onSaved={setSaved} />
    </div>
  );
}
