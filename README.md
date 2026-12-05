# Gestionale San Vincenzo (MVP)

Applicazione gestionale **money-only** per la San Vincenzo:
- movimenti di entrata/uscita con categorie configurabili;
- gestione famiglie e spese per famiglia;
- snapshot banca/cassa con **data inizio** e **data fine** libere (qualsiasi anno 2000–2100, anche oltre il 2027) e calcolo movimento annuo;
- export report annuale in formato stampa A4 (compatibile con salvataggio PDF da browser) con logo parrocchiale;
- autenticazione base con due profili: `consultazione` (sola lettura) e `modifica` (scrittura).

## Regole funzionali importanti

- **Saldo famiglia**: rappresenta **solo** la somma delle spese registrate per quella famiglia.
- **Eliminazione categorie**: una categoria non può essere eliminata se è già usata in almeno un movimento o in una spesa famiglia. L'app mostra un messaggio di errore in italiano.

## Requisiti

- Node.js 20+
- PostgreSQL 14+ per deployment multi-client

## Configurazione database

- `DATABASE_URL`: connessione Postgres (consigliato e previsto per produzione/multi-terminale)
- `DB_CLIENT=sqlite` + `DB_PATH`: fallback locale per sviluppo/test rapidi

Esempio Postgres:

```bash
export DATABASE_URL="postgres://utente:password@host:5432/san_vincenzo"
```

Esempio fallback SQLite:

```bash
export DB_CLIENT=sqlite
export DB_PATH=./data.sqlite
```

## Avvio locale (consigliato con Postgres)

```bash
npm install
npm run dev
```

L'app parte su `http://localhost:3000` ed esegue automaticamente migrazioni + seed.

## Credenziali iniziali

Gli utenti vengono creati automaticamente al primo avvio (solo se non esistono già):

- Profilo modifica: `operatore` / `modifica123`
- Profilo consultazione: `consultazione` / `consultazione123`

**Produzione (`NODE_ENV=production`):** obbligatori `SESSION_SECRET`, `MODIFICA_PASSWORD` e `CONSULTAZIONE_PASSWORD` (niente default da README). Impostali **prima del primo avvio**; un cambio env successivo non aggiorna hash già seedati (`ON CONFLICT DO NOTHING`).

In sviluppo puoi sovrascrivere le password con:

- `MODIFICA_PASSWORD`
- `CONSULTAZIONE_PASSWORD`
- `SESSION_SECRET`

## Test

```bash
npm test
```

I test coprono:
- calcoli core (saldi e movimento annuo, anche multi-anno);
- snapshot banca/cassa su anni successivi al 2027;
- blocco permessi in scrittura per profilo `consultazione`;
- guard su eliminazione categorie referenziate;
- CSRF sui POST e rate limit/lockout del login.

## Checklist produzione (internet / PaaS)

Prima di esporre il gestionale su Internet (Railway, Render, o host simile):

1. **HTTPS** terminato dall'host (certificato gestito dalla piattaforma).
2. `NODE_ENV=production`
3. `SESSION_SECRET` lungo e casuale (obbligatorio; l'app non parte senza).
4. `MODIFICA_PASSWORD` e `CONSULTAZIONE_PASSWORD` forti, impostati **prima del primo avvio**.
5. `DATABASE_URL` verso Postgres (niente SQLite in produzione multi-utente).
6. `TRUST_PROXY=1` se l'app sta dietro reverse proxy (Railway/Render): serve per IP reali (rate limit login) e cookie `secure`.
7. Verificare che cookie di sessione siano `HttpOnly` + `SameSite=Lax` + `Secure` (già configurati in codice in produzione).

Sicurezza applicativa già inclusa: rate limit/lockout sul login, header di sicurezza (CSP base, `X-Frame-Options`, ecc.), token CSRF sui form POST, log dei login falliti senza password.

## Note hosting concorrente (multi-terminale)

- Per uso contemporaneo da più terminali/operatori, usare **Postgres** tramite `DATABASE_URL`.
- Evitare SQLite in deployment condiviso: è previsto solo come fallback locale.
- Le migrazioni sono separate per engine (`*.postgres.sql` e `*.sqlite.sql`) e vengono applicate automaticamente all'avvio.
- Su host PaaS con più istanze, la sessione in-memory e il rate limit login non sono condivisi: usare **una sola istanza** app finché non si introduce uno store sessione esterno.

## Note UI/UX (uso operativo)

- Tutte le pagine mostrano navigazione coerente e stato attivo della sezione corrente.
- Nei form principali (`Movimenti`, `Famiglie`, `Categorie`, `Snapshot`) gli errori sono mostrati in italiano, vicino al contesto, con indicazioni su come correggere.
- In `Movimenti`, il tipo `entrata/uscita` filtra automaticamente le categorie disponibili per ridurre errori di selezione.
- In caso di errore di compilazione, i valori già inseriti restano nel form per evitare reinserimento manuale.
- Le tabelle mostrano messaggi di stato chiari quando non sono presenti dati.

## Export report annuale (stampa/PDF)

Dalla **Dashboard** è disponibile il pulsante:

- **"Esporta report annuale (stampa/PDF)"**

In dashboard puoi scegliere l'anno (default `2027`) per aggiornare la vista snapshot e aprire il report su route:

- `GET /?year=2028`
- `GET /report/esporta?year=2028`

Nella pagina **Snapshot banca/cassa** inserisci **data inizio**, **importo inizio**, **data fine** e **importo fine** (date libere, non limitate al 2027).

Il report include:
- periodo/anno;
- totale entrate, totale uscite (uscite movimenti + spese famiglie), saldo finale;
- dettaglio spese famiglie (quota inclusa nel totale uscite);
- sezione **Spese per famiglie** con totale per ogni famiglia e dettaglio voci (data/descrizione/importo);
- snapshot banca/cassa dell'anno selezionato (preferenza `01/01` e `31/12`, altrimenti prima/ultima data disponibile nell'anno);
- tabella movimenti dell'anno.

### Logo report

Il logo usato nell'header del report è servito come asset statico in:

- `public/Logo-SSVP.png`

Nel repository è presente anche il file sorgente:

- `Logo-SSVP.png`

Se devi sostituirlo, mantieni **lo stesso nome** in `public/Logo-SSVP.png` per non dover cambiare codice.