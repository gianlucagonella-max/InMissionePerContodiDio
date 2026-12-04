# Gestionale San Vincenzo (MVP)

Applicazione gestionale **money-only** per la San Vincenzo:
- movimenti di entrata/uscita con categorie configurabili;
- gestione famiglie e spese per famiglia;
- snapshot banca/cassa (01/01/2027 e 31/12/2027) con calcolo movimento annuo;
- autenticazione base con due profili: `consultazione` (sola lettura) e `modifica` (scrittura).

## Requisiti

- Node.js 20+

## Avvio locale

```bash
npm install
npm run dev
```

L'app parte su `http://localhost:3000`.

## Credenziali iniziali

Gli utenti vengono creati automaticamente al primo avvio:

- Profilo modifica: `operatore` / `modifica123`
- Profilo consultazione: `consultazione` / `consultazione123`

Puoi sovrascrivere le password con variabili ambiente:

- `MODIFICA_PASSWORD`
- `CONSULTAZIONE_PASSWORD`

Puoi anche impostare:

- `SESSION_SECRET` per la sessione
- `DB_PATH` per cambiare il percorso del file SQLite (default: `./data.sqlite`)

## Test

```bash
npm test
```

I test coprono:
- calcoli core (saldi e movimento annuo);
- blocco permessi in scrittura per profilo `consultazione`.