# Tre modalità e registro di rete: piano

**Goal:** modalità Manuale / Automatica / Accesso completo e registro completo di azioni e connessioni.
**Spec:** `docs/superpowers/specs/2026-12-25-modalita-e-rete-design.md`
**Esecuzione:** nella stessa sessione, test prima del codice.

## Vincoli
- Nomi esatti: «Manuale», «Automatica», «Accesso completo». Id: `manual`, `auto`, `full`.
- Nessuna nuova dipendenza. `core/` usato dal controllo va elencato in `FILES` di `guard.js`.
- Test sempre in una home temporanea, mai in `~/.vision-ai`.

## Attenzione a
1. Vecchia configurazione `commands`/`all`: diventa `manual`, mai meno severa.
2. Indirizzi ingannevoli: `github.com@evil.com`, `github.com.evil.com`, `curl $URL`.
3. URL solo citati (`echo`, `git commit -m`): non devono far comparire avvisi.
4. Nome inverso di un IP falsificato: vale solo se confermato dalla risoluzione diretta.
5. Registro molto lungo: lettura solo delle righe nuove e rotazione fatta dalla sola app.

## Compiti
- [ ] **1. Modalità** (`policy.js`, `guard.js`, `hook.js`): `MODES`, `modeOf(config)`, `assess(f, cwd, mode, home, servers)`, `changeGuard({mode, agents, servers})`. Test: migrazione, manuale chiede tutto, completo non chiede mai neanche su errore, conferma quando si allenta.
- [ ] **2. Server** (nuovo `hosts.js`): `hostOf(text)`, `commandHosts(commands, raw)`, `codeHosts(text)`, `serverKind(host, servers) -> 'known'|'local'|'unknown'`. Test: casi 2 e 3.
- [ ] **3. Registro decisioni** (`collector.js`, nuovo `tail.js`): esiti `auto` e `full`, motivo sull'evento, abbinamento per Codex e Cursor. Test: abbinamento, rotazione.
- [ ] **4. Connessioni** (`platform_mac.cpp`, `processes.js`, nuovo `connections.js`): eventi `kind: 'net'`, salvati in `rete.jsonl`, notifica `unknown`. Test: raggruppamento, nome falso, connessione vera vista dal componente nativo.
- [ ] **5. Interfaccia** (`service.js`, `app/`, `ui/`): scelta in prima schermata, Protezione e menu; filtro Rete; server conosciuti.
- [ ] **6. README, prova reale con home temporanea, pacchetto.**
