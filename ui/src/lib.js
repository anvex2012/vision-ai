// Created by anvex2012
import { createContext, useContext, useEffect, useRef, useState } from 'react';

export const AGENT = { claude: 'Claude Code', codex: 'Codex', copilot: 'Copilot', cursor: 'Cursor', disk: 'Controllo disco', terminal: 'Terminale', gemini: 'Gemini CLI', opencode: 'OpenCode', aider: 'Aider', ollama: 'Ollama', goose: 'Goose' };
export const VERB = { read: 'Legge', search: 'Cerca', write: 'Modifica', delete: 'Cancella', command: 'Esegue', web: 'Internet', net: 'Si connette', mcp: 'Connettore', other: 'Altro', message: 'Dice' };
export const STATUS = { running: 'In corso', ok: 'Riuscita', error: 'Errore', denied: 'Bloccata', unknown: 'Non noto' };
export const ANSWER = { auto: 'Passata da sola', full: 'Accesso completo', allow: 'Acconsentita', deny: 'Negata', timeout: 'Negata: nessuna risposta', error: 'Negata: avviso non riuscito' };

export const SERVER = { known: 'Conosciuto', local: 'Rete locale', unknown: 'Sconosciuto' };

export const num = (n) => n.toLocaleString('it-IT');
export const many = (n, one, more) => `${num(n)} ${n === 1 ? one : more}`;
export const short = (p) => (p ?? '').replace(/(\/Users|\/home|[A-Za-z]:[\\/]Users)[\\/][^\\/\s]+(?=[\\/]|\s|$)/g, '~');
// Cartelle che non dicono nulla: radice e cartella utente.
export const isPlace = (p) => !!p && !/^(\/|[A-Za-z]:\\?|~)$/.test(short(p));
export const clock = (t) => new Date(t).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
export const memory = (n) => (n > 1e9 ? `${(n / 1e9).toLocaleString('it-IT', { maximumFractionDigits: 1 })} GB` : `${Math.round(n / 1e6)} MB`);
export const day = (t) => {
  const d = new Date(t); const now = new Date(); if (d.toDateString() === now.toDateString()) return 'Oggi';
  now.setDate(now.getDate() - 1); if (d.toDateString() === now.toDateString()) return 'Ieri';
  const s = d.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' }); return s[0].toUpperCase() + s.slice(1);
};
export const listNames = (l) => new Intl.ListFormat('it').format(l);
export const describe = (e) => (e.deletes.length ? e.deletes.map((d) => short(d.path)).join(', ') + (e.deleteCount > e.deletes.length ? ` e altri ${e.deleteCount - e.deletes.length}` : '') : short(e.title) || e.tool);

export const Version = createContext(0);
export const call = (name, args) => window.vision.call(name, args);

// Dati sempre aggiornati: si ricaricano quando cambia qualcosa, ignorando le risposte superate.
export function useData(name, args, { live = true } = {}) {
  const version = useContext(Version); const [state, set] = useState({ data: null, error: null }); const turn = useRef(0); const key = JSON.stringify(args ?? {});
  useEffect(() => {
    const mine = ++turn.current;
    call(name, JSON.parse(key)).then((data) => { if (mine === turn.current) set({ data, error: null }); }, (e) => { if (mine === turn.current) set((s) => ({ ...s, error: e.message })); });
  }, [name, key, live ? version : 0]);
  return state;
}
