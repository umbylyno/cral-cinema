-- CRAL Cinema — Fase 2: magazzino (catene, lotti, biglietti).
-- Idempotente: può essere rieseguito senza effetti collaterali.
-- Come in fase 1, il frontend non accede mai direttamente al database:
-- tutte le letture e scritture passano dalla Neon Function "api".

-- Catene di cinema convenzionate. Il prezzo è quello di vendita al socio,
-- in centesimi, modificabile dall'admin: l'assegnazione (fase 3) ne
-- fotograferà il valore del momento. extractor_profile indica il profilo
-- di estrazione del PDF del lotto (vedi src/lib/extractors.ts).
create table if not exists public.chains (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  cinemas text not null default '',
  conditions text not null default '',
  price_cents integer not null default 0 check (price_cents >= 0),
  extractor_profile text not null default 'generico',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Un lotto = un PDF ricevuto dalla catena, diviso in singoli biglietti.
-- L'originale resta archiviato nello storage privato come prova.
create table if not exists public.batches (
  id uuid primary key default gen_random_uuid(),
  chain_id uuid not null references public.chains(id),
  uploaded_by uuid references public.profiles(id),
  original_filename text not null default '',
  page_count integer not null default 0,
  expiry_date date,
  status text not null default 'active' check (status in ('active', 'annulled')),
  original_storage_key text,
  created_at timestamptz not null default now()
);

-- Un record per biglietto. voucher_code è univoco in tutto il sistema:
-- è la chiave anti-duplicato, ultima difesa anche se l'anteprima sfugge.
-- Gli stati assigned/sold_in_person arrivano con le fasi 3 e 4.
create table if not exists public.tickets (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.batches(id),
  chain_id uuid not null references public.chains(id),
  page_number integer not null,
  voucher_code text not null unique,
  progressivo text,
  pin text,
  expiry_date date,
  status text not null default 'available'
    check (status in ('available', 'assigned', 'sold_in_person', 'expired', 'burned')),
  storage_key text,
  created_at timestamptz not null default now()
);

-- Vendita FEFO: prima le scadenze più vicine, dentro la catena scelta.
create index if not exists tickets_fefo_idx
  on public.tickets (chain_id, status, expiry_date);
create index if not exists tickets_batch_idx
  on public.tickets (batch_id);
