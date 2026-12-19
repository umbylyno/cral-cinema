# CRAL Cinema

Webapp per digitalizzare la gestione dei biglietti cinema convenzionati del CRAL aziendale.

## Problema

Oggi i biglietti (solo codice a barre, non nominativi, con scadenza, comprati a lotti dalle catene) vengono consegnati fisicamente da un collega, che annota seriale e acquirente su un foglio. Se il collega non c'è, niente biglietti.

## Sistema

- L'admin carica il PDF del lotto ricevuto dalla catena (un unico PDF con tutti i biglietti); il sistema lo divide in singole pagine ed estrae codice voucher, progressivo, scadenza ed eventuale PIN, con anteprima di conferma e anti-duplicato.
- Catene multiple, ognuna con cinema inclusi, prezzo di vendita al socio e profilo di estrazione proprio.
- L'utente registrato richiede i biglietti della catena scelta: assegnazione atomica, vendita FEFO (prima le scadenze vicine), prezzo fotografato all'assegnazione, PDF del biglietto via email e scaricabile in app.
- Pagamento per ora manuale: assegnazione con stato "da pagare", l'admin spunta quando riceve i soldi. Limite ai biglietti non pagati parametrizzato in configurazione. Pagamento online come evolutiva successiva.
- Vendita in sede: l'admin registra la vendita di persona cercando il socio o creando un profilo senza login (nome + email, niente password temporanee); quando la persona si registra con la stessa email e la parola chiave, il profilo si aggancia all'account con storico e biglietti.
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

- `src/` — frontend React (routing hash: `#/login`, `#/registrazione`, `#/`, `#/biglietti`, `#/admin`, `#/profilo`); `src/lib/extractors.ts` profili di estrazione PDF per catena, `src/lib/pdf.ts` lettura/divisione PDF nel browser (pdf.js + pdf-lib, caricati solo nella console admin)
- `functions/api/index.ts` — API unica (Neon Function, runtime Node 24, bundle esbuild ESM → zip `index.mjs`, script `scripts/build-function.mjs`). Driver DB `@neondatabase/serverless` (HTTP): il runtime delle Functions rifiuta i require dinamici dei moduli CommonJS come `pg`. Storage S3 firmato a mano (SigV4 con `node:crypto`), niente AWS SDK per lo stesso motivo
- `db/` — script SQL versionati e idempotenti (`001_fase1.sql`: `profiles` e `config`; `002_fase2.sql`: `chains`, `batches`, `tickets`; `003_fase3.sql`: `assignments`; `004_fase4.sql`: profili senza login con `auth_user_id`, canale di vendita e annullamenti)

## Fasi

1. ✅ Scheletro, account, registrazione con parola chiave, configurazione, console admin (configurazione + gestione utenti).
2. ✅ Magazzino: catene con prezzo proprio, caricamento lotto PDF con divisione in singoli biglietti ed estrazione (codice voucher univoco anti-duplicato, progressivo, scadenza, PIN) con anteprima di conferma, PDF singoli e originale nel bucket privato `tickets` (download solo via URL firmati temporanei), cruscotto giacenze FEFO, elenco biglietti con ricerca, annullamento lotto, vetrina disponibilità per i soci.
3. ✅ Richiesta biglietti: assegnazione atomica FEFO in una sola statement SQL (lock riga profilo per il limite non pagati, `FOR UPDATE SKIP LOCKED` sui biglietti, guardia all-or-nothing), prezzo fotografato, limite biglietti non pagati e per richiesta da configurazione, pagina "I miei biglietti" con totale da pagare, avvisi scadenza e download PDF (URL firmato, solo per il proprietario; il codice voucher completo non passa mai dalle API socio), sezione admin "Da pagare" con totali per socio e spunta pagato singolo o totale.
4. ✅ Vendita in sede, registro ed export: profili senza login agganciabili alla registrazione (`profiles.auth_user_id`, id proprio del profilo), vendita in sede FEFO atomica con pagamento incassato o da pagare (il limite non pagati non si applica in sede ma i da pagare in sede contano per le richieste online), registro admin con filtri (periodo, catena, socio, stato, canale), totali incassato/da incassare per catena e canale, export CSV per Excel italiano (separatore `;`, decimali con virgola, codici voucher solo con spunta esplicita), annullamento assegnazione da admin (biglietto bruciato, riga tracciata nel registro, debito escluso), scaduti automatici con sweep lazy a ogni chiamata rilevante e valore degli scaduti invenduti in giacenze, cambio password dal profilo.
5. Email (invio PDF, notifiche, verifica/reset) con provider da decidere: il CRAL non ha un dominio.
