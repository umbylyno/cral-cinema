-- CRAL Cinema — Fase 3: richiesta biglietti e "da pagare".
-- Idempotente: può essere rieseguito senza effetti collaterali.
-- Come nelle fasi precedenti, il frontend non accede mai direttamente al
-- database: assegnazione e pagamenti passano dalla Neon Function "api".

-- Un'assegnazione = un biglietto dato a un socio. ticket_id è univoco:
-- un biglietto non può essere assegnato due volte, nemmeno in concorrenza.
-- price_cents è la fotografia del prezzo della catena al momento della
-- richiesta: se il prezzo cambia dopo, chi deve ancora pagare deve
-- l'importo di quando ha preso il biglietto.
-- payment_status parte "unpaid" (da pagare): l'admin lo spunta dalla
-- console quando riceve i soldi. Il pagamento online è un'evolutiva
-- successiva e farà passare lo stesso campo a "paid" in automatico.
create table if not exists public.assignments (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null unique references public.tickets(id),
  user_id uuid not null references public.profiles(id),
  chain_id uuid not null references public.chains(id),
  price_cents integer not null check (price_cents >= 0),
  payment_status text not null default 'unpaid'
    check (payment_status in ('unpaid', 'paid')),
  assigned_at timestamptz not null default now(),
  paid_at timestamptz,
  paid_marked_by uuid references public.profiles(id)
);

-- Limite biglietti non pagati per socio e lista "da pagare" dell'admin.
create index if not exists assignments_user_payment_idx
  on public.assignments (user_id, payment_status);
create index if not exists assignments_payment_idx
  on public.assignments (payment_status, assigned_at);
