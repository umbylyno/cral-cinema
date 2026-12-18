-- CRAL Cinema — Fase 1: profili utente e configurazione.
-- Idempotente: può essere rieseguito senza effetti collaterali.
-- Il frontend non accede mai direttamente al database: tutte le letture e
-- scritture passano dalla Neon Function "api", che applica le regole lato
-- server. Per questo non servono policy RLS in questa fase.

create table if not exists public.profiles (
  id uuid primary key,
  email text not null unique,
  full_name text not null default '',
  role text not null default 'user' check (role in ('user', 'admin')),
  active boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.config (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- Parametri di sistema modificabili dall'admin (vedi console admin).
-- registration_keyword_hash è lo SHA-256 esadecimale della parola chiave di
-- registrazione: la parola chiave in chiaro non viene mai salvata né restituita.
insert into public.config (key, value) values
  ('max_unpaid_tickets', '4'::jsonb),
  ('max_tickets_per_request', '10'::jsonb),
  ('low_stock_threshold', '10'::jsonb),
  ('expiry_warning_days', '30'::jsonb),
  ('registration_keyword_hash', '"86e2bcb92323c602d2f425112c9ec1b42e254cd448a947c569886e659ed10a84"'::jsonb)
on conflict (key) do nothing;
