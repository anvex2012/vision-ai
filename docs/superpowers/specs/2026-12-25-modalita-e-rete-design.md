# Tre modalità e registro di rete

**Perché:** decidere quanto le IA possono fare sul computer e vedere tutto quello che fanno, comprese le connessioni.

## Modalità (nomi decisi dall'utente)
| Nome | id | Comportamento |
|---|---|---|
| Manuale | `manual` | ogni azione delle IA protette aspetta il consenso, letture e internet comprese |
| Automatica | `auto` | le azioni sicure passano; per quelle rischiose e per i server sconosciuti compare la finestra attuale |
| Accesso completo | `full` | Vision AI non chiede mai nulla ma registra tutto; restano le conferme proprie dell'IA |

- Scelta nella prima schermata, in Protezione e nel menu della barra. Passare a una modalità meno severa richiede conferma nella finestra di Vision AI.
- Vecchi livelli: `risky` → `auto`; `commands` e `all` → `manual` (mai meno severi di prima). File rovinato: protetto, `auto`.
- Accesso completo resta senza domande anche se il controllo di un'azione fallisce.

## Registro
- Ogni azione controllata salva esito (passata da sola, accettata, negata) e motivo, visibili in Attività.
- Connessioni di IA e processi figli: IA, programma, server, ora. Filtro «Rete», sconosciuti evidenziati, una notifica per server nuovo.
- Server conosciuti: elenco base più quelli aggiunti dall'utente. Aggiungerne uno riduce la protezione, quindi serve conferma.

## Limiti accettati
- Solo IA, non Finder o altre app (servirebbe un'autorizzazione di Apple).
- Una connessione aperta di nascosto da un programma si vede ma non si blocca prima. Quelle brevissime possono sfuggire.

## Approcci
1. **Scelto:** estendere il controllo prima di ogni azione e leggere periodicamente le connessioni dei processi già seguiti. Nessun permesso speciale.
2. Estensione di sistema Apple: controlla tutto il Mac e blocca la rete, ma richiede autorizzazione e firma Apple.
3. Proxy locale: vede i nomi dei server, ma i programmi possono ignorarlo e modifica la rete dell'utente.
