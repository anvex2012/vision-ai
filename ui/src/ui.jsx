// Created by anvex2012
import { Component, useEffect, useRef } from 'react';
import { X } from 'lucide-react';

export const Head = ({ title, children, text }) => <header className="head"><div><h1>{title}</h1>{text ? <p>{text}</p> : null}</div>{children}</header>;
// Un errore in una vista non deve lasciare la finestra vuota.
export class Boundary extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  render() { return this.state.error ? <p className="empty" role="alert">{`Questa vista non si apre: ${this.state.error.message}`}</p> : this.props.children; }
}
export const Empty = ({ children }) => <p className="empty">{children}</p>;

export function Panel({ title, onClose, children }) {
  const ref = useRef(null);
  useEffect(() => { const f = (e) => { if (e.key === 'Escape') onClose(); }; addEventListener('keydown', f); return () => removeEventListener('keydown', f); }, [onClose]);
  useEffect(() => { ref.current?.scrollTo(0, 0); }, [title]);
  return <aside className="panel" ref={ref} aria-label="Dettaglio"><header><h2>{title}</h2><button className="icon" onClick={onClose} aria-label="Chiudi il dettaglio"><X size={17} aria-hidden /></button></header>{children}</aside>;
}
export const Facts = ({ items }) => <dl>{items.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
export const Lines = ({ title, items, danger }) => (items.length ? <section><h3>{title}</h3><ul className={danger ? 'danger' : ''}>{items.map((x, i) => <li key={i}>{x}</li>)}</ul></section> : null);
export const Switch = ({ checked, disabled, onChange, label }) => <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className="switch" onClick={() => onChange(!checked)}><i /></button>;
