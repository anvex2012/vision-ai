// Created by anvex2012
import { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { call, useData } from './lib.js';

// Il mini terminale in alto a destra: la prima volta installa «vision», poi lo apre nel terminale.
export function Mini() {
  const { data: c } = useData('command'); const [busy, setBusy] = useState(false); const [note, setNote] = useState(null); const [added, setAdded] = useState(false); // vale finché i dati non si aggiornano
  useEffect(() => setAdded(false), [c]);
  useEffect(() => { if (!note) return undefined; const t = setTimeout(() => setNote(null), 4000 + note.length * 60); return () => clearTimeout(t); }, [note]);
  if (!c?.supported) return null;
  const installed = c.installed || added;
  const go = async () => {
    setBusy(true); setNote(null);
    try {
      if (installed) setNote((await call('openCommand')).message);
      else { const r = await call('setCommand', { on: true }); setAdded(r.ok); setNote(!r.ok ? r.message : `Installato. Clicca di nuovo per aprirlo.${r.known === false ? ` ${r.message.replace(/^Fatto\. Per usarlo/, 'Per scriverlo a mano')}` : ''}`); }
    } catch (e) { setNote(e.message); }
    setBusy(false);
  };
  const label = installed ? 'Apri vision nel terminale' : 'Installa vision nel terminale';
  return <div className="mini"><button disabled={busy} title={label} aria-label={label} onClick={go}><i aria-hidden><ChevronRight size={13} strokeWidth={3} />_</i>{busy ? (installed ? 'Apro vision…' : 'Installo vision…') : installed ? 'vision' : 'Installa vision'}</button><div role="status">{note ? <p>{note}</p> : null}</div></div>;
}
