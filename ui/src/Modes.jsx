// Created by anvex2012
import { useState } from 'react';
import { Hand, LockOpen, Sparkles } from 'lucide-react';
import { call } from './lib.js';

export const MODES = { manual: ['Manuale', 'Ogni azione delle IA aspetta il tuo sì: creare, modificare, cancellare, leggere, andare su internet.', Hand], auto: ['Automatica', 'Le azioni sicure passano da sole. Per quelle rischiose e per i server sconosciuti decidi tu.', Sparkles], full: ['Accesso completo', 'Le IA fanno tutto senza chiedere. Vision AI registra ogni azione.', LockOpen] };

// Cambio delle impostazioni: per ridurre la protezione risponde la finestra di conferma.
export function useChange() {
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState(null);
  const run = async (wait, fn) => { setBusy(true); setMessage(wait); try { setMessage(await fn()); } catch (e) { setMessage(e.message); } setBusy(false); };
  const set = (change) => run('Applico. Se compare la finestra di conferma, rispondi lì.', async () => (await call('setGuard', change)).message);
  return { busy, message, run, set };
}
export function Modes({ mode, disabled, onPick }) {
  return <div className="modes" role="group" aria-label="Modalità">{Object.entries(MODES).map(([id, [name, text, Icon]]) => <button key={id} className={id} aria-pressed={mode === id} disabled={disabled} onClick={() => mode !== id && onPick(id)}><Icon size={22} strokeWidth={1.8} aria-hidden /><b>{name}</b><small>{text}</small></button>)}</div>;
}
