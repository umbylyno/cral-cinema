-- CRAL Cinema — Fase 4: vendita in sede, registro, scaduti automatici.
-- Idempotente: può essere rieseguito senza effetti collaterali.
-- Come nelle fasi precedenti, il frontend non accede mai direttamente al
-- database: vendita in sede, registro e annullamenti passano dalla Neon
-- Function "api".

-- Profili senza login (vendita in sede): da questa fase profiles.id è la
-- chiave primaria propria del profilo e il legame con l'account Neon Auth
-- è auth_user_id (NULL finché la persona non si registra). Quando il socio
-- si registra con la stessa email e inserisce la parola chiave, /activate
-- aggancia il profilo esistente invece di crearne uno nuovo: storico e
-- biglietti comprati in sede si ritrovano nel suo account. Niente password
-- temporanee da consegnare a voce.
-- Il backfill auth_user_id = id avviene solo alla creazione della colonna:
-- rieseguire questo script dopo la creazione di profili senza login non
-- deve agganciarli a un account inesistente.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'profiles'
      and column_name = 'auth_user_id'
  ) then
    alter table public.profiles add column auth_user_id uuid;
    update public.profiles set auth_user_id = id;
  end if;
end $$;

-- Un account Auth = un profilo. I NULL multipli (profili senza login)
-- sono ammessi dall'indice univoco.
create unique index if not exists profiles_auth_user_id_key
  on public.profiles (auth_user_id);

-- I nuovi profili (registrazione o vendita in sede) ricevono un id proprio.
alter table public.profiles alter column id set default gen_random_uuid();

-- Canale di vendita e traccia di annullamento sulle assegnazioni.
-- source distingue richiesta online e vendita in sede; sold_by è l'admin
-- che ha registrato la vendita in sede.
alter table public.assignments
  add column if not exists source text not null default 'online'
    check (source in ('online', 'in_person'));
alter table public.assignments
  add column if not exists sold_by uuid references public.profiles(id);
alter table public.assignments
  add column if not exists cancelled_at timestamptz;
alter table public.assignments
  add column if not exists cancelled_by uuid references public.profiles(id);

-- Annullamento: payment_status passa a 'cancelled' invece di un flag
-- separato. Tutte le query esistenti filtrano esplicitamente 'unpaid' o
-- 'paid' (lista da pagare, limite non pagati, totali), quindi le
-- assegnazioni annullate ne restano fuori automaticamente, ma la riga
-- resta nel registro con cancelled_at/cancelled_by come traccia.
-- Il biglietto annullato diventa 'burned': il codice è già stato
-- consegnato e non può tornare a magazzino.
alter table public.assignments
  drop constraint if exists assignments_payment_status_check;
alter table public.assignments
  add constraint assignments_payment_status_check
    check (payment_status in ('unpaid', 'paid', 'cancelled'));

-- Registro admin: filtri per periodo, catena, canale e stato pagamento.
create index if not exists assignments_assigned_at_idx
  on public.assignments (assigned_at desc);
create index if not exists assignments_chain_idx
  on public.assignments (chain_id, assigned_at desc);
create index if not exists assignments_source_idx
  on public.assignments (source, payment_status);

-- Scaduti automatici: nessuno schema nuovo. La Function marca 'expired'
-- i biglietti 'available' con expiry_date passata a ogni chiamata
-- rilevante (sweep lazy), così spariscono dalla disponibilità senza
-- bisogno di un job schedulato.
