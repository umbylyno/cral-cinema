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

## Fasi

1. Scheletro, account, registrazione con parola chiave, configurazione.
2. Magazzino: caricamento PDF, estrazione, lotti, FEFO.
3. Richiesta biglietti: assegnazione, "da pagare", PDF via email.
4. Console admin: pagamenti, vendita in sede, registro.
5. Notifiche email.
