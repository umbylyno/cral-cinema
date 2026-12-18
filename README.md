# CRAL Cinema

Webapp per digitalizzare la gestione dei biglietti cinema convenzionati del CRAL aziendale.

## Problema

Oggi i biglietti (solo codice a barre, non nominativi, con scadenza, comprati a lotti dalle catene) vengono consegnati fisicamente da un collega, che annota seriale e acquirente su un foglio. Se il collega non c'è, niente biglietti.

## Sistema

- L'admin carica il PDF del lotto ricevuto dalla catena (un unico PDF con tutti i biglietti); il sistema lo divide in singole pagine ed estrae codice voucher, progressivo, scadenza ed eventuale PIN, con anteprima di conferma e anti-duplicato.
- Catene multiple, ognuna con cinema inclusi, prezzo di vendita al socio e profilo di estrazione proprio.
- L'utente registrato richiede i biglietti della catena scelta: assegnazione atomica, vendita FEFO (prima le scadenze vicine), prezzo fotografato all'assegnazione, PDF del biglietto via email e scaricabile in app.
- Pagamento per ora manuale: assegnazione con stato "da pagare", l'admin spunta quando riceve i soldi. Limite ai biglietti non pagati parametrizzato in configurazione. Pagamento online come evolutiva successiva.
- Vendita in sede contemplata: l'admin marca i biglietti venduti di persona, registrando il nome e creando o associando l'account.
- Registrazione libera protetta da parola chiave condivisa dall'admin (verifica lato server).
- Notifiche email all'admin: nuove richieste, scorte basse, lotti in scadenza.
- Console admin con registro completo seriale → acquirente, giacenze per catena e scadenza, lista "da pagare".

## Stack

Vite + React + TypeScript + Tailwind CSS, hosting GitHub Pages, backend Neon (Postgres serverless con Auth, Object Storage per i PDF e Functions per le operazioni privilegiate: verifica parola chiave, assegnazione atomica, invio email). Scelto dopo confronto con Supabase (limite 2 progetti free già raggiunto), Firebase, Appwrite, Nhost, Convex e auto-ospitamento: Postgres relazionale, niente pausa manuale per inattività (scale-to-zero con risveglio automatico), niente carta richiesta.

## Architettura

- Il frontend (GitHub Pages) parla con **Neon Auth** per registrazione e login e con **una sola Neon Function** (`functions/api`, slug `api`) per tutto il resto. Non accede mai direttamente al database: la Function verifica il JWT di Neon Auth (JWKS) e applica le regole lato server, quindi non servono policy RLS.
- **Registrazione con parola chiave**: l'account si crea su Neon Auth dal client, poi `POST /activate` verifica la parola chiave condivisa confrontandola con lo SHA-256 salvato nella tabella `config` e attiva il profilo. Finché il profilo non è attivo, ogni altra API risponde 403. Scelta rispetto alla creazione utente lato server via API admin di Better Auth: nessun segreto aggiuntivo da gestire nella Function e nessun account orfano utilizzabile, perché un account non attivato non può fare nulla.
- La parola chiave in chiaro non viene mai salvata né restituita: l'admin la imposta dalla console e il server ne conserva solo lo SHA-256.
- Email (invio PDF, notifiche, verifica/reset) rimandata a una fase successiva: il CRAL non ha un dominio per l'invio. Nel frattempo il biglietto si scaricherà dall'app e il reset password lo gestisce l'admin.

## Struttura del repository

- `src/` — frontend React (routing hash: `#/login`, `#/registrazione`, `#/`, `#/admin`, `#/profilo`)
- `functions/api/index.ts` — API unica (Neon Function, runtime Node 24, bundle esbuild → zip `index.mjs`)
- `db/` — script SQL versionati e idempotenti (`001_fase1.sql`: tabelle `profiles` e `config` con seed dei parametri)

## Fasi

1. ✅ Scheletro, account, registrazione con parola chiave, configurazione, console admin (configurazione + gestione utenti).
2. Magazzino: caricamento PDF, estrazione, lotti, FEFO.
3. Richiesta biglietti: assegnazione, "da pagare", PDF via email.
4. Console admin: pagamenti, vendita in sede, registro.
5. Notifiche email.
