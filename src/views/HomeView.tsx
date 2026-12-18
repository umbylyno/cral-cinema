import { useEffect, useState } from 'react';
import {
  api,
  type AvailabilityLimits,
  type ChainAvailability,
  type Profile,
} from '../lib/api';

export function formatEuro(cents: number): string {
  return (cents / 100).toLocaleString('it-IT', {
    style: 'currency',
    currency: 'EUR',
  });
}

export function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

export function HomeView({ profile }: { profile: Profile }) {
  const [chains, setChains] = useState<ChainAvailability[] | null>(null);
  const [limits, setLimits] = useState<AvailabilityLimits | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function load() {
    try {
      const data = await api.availability();
      setChains(data.chains);
      setLimits(data.limits);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Caricamento non riuscito.');
    }
  }

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="space-y-4">
      <div className="rounded-lg bg-white p-6 shadow">
        <h1 className="text-xl font-semibold">
          Ciao {profile.full_name || profile.email} 👋
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          Scegli la catena e quanti biglietti vuoi: ti vengono assegnati subito,
          prima quelli con scadenza più vicina. Li paghi in sede, intanto li trovi
          in <a className="font-medium underline" href="#/biglietti">I miei biglietti</a>{' '}
          con il PDF da scaricare e presentare in biglietteria.
        </p>
        {limits && limits.my_unpaid_count > 0 && (
          <p className="mt-3 rounded bg-amber-50 px-3 py-2 text-sm text-amber-800">
            Hai {limits.my_unpaid_count} biglietti da pagare su un massimo di{' '}
            {limits.max_unpaid_tickets}: puoi richiederne ancora{' '}
            {Math.max(0, limits.max_unpaid_tickets - limits.my_unpaid_count)}.
          </p>
        )}
      </div>

      {message && (
        <p className="rounded bg-green-50 px-3 py-2 text-sm text-green-700">{message}</p>
      )}
      {error && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {!chains ? (
        <p className="text-sm text-slate-500">Caricamento disponibilità…</p>
      ) : chains.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-white p-6 text-center text-slate-500">
          <p className="text-3xl">🎟️</p>
          <p className="mt-2 font-medium">Nessuna catena disponibile al momento</p>
          <p className="text-sm">
            L'amministratore sta preparando il magazzino: riprova tra qualche giorno.
          </p>
        </div>
      ) : (
        chains.map((chain) => (
          <ChainCard
            key={chain.id}
            chain={chain}
            limits={limits}
            onDone={async (text) => {
              setMessage(text);
              setError('');
              await load();
            }}
            onError={(text) => {
              setError(text);
              setMessage('');
            }}
          />
        ))
      )}
    </div>
  );
}

function ChainCard({
  chain,
  limits,
  onDone,
  onError,
}: {
  chain: ChainAvailability;
  limits: AvailabilityLimits | null;
  onDone: (text: string) => Promise<void>;
  onError: (text: string) => void;
}) {
  const [quantity, setQuantity] = useState(1);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const maxPerRequest = limits?.max_tickets_per_request ?? 10;
  const remainingUnpaid = limits
    ? Math.max(0, limits.max_unpaid_tickets - limits.my_unpaid_count)
    : maxPerRequest;
  const maxQuantity = Math.max(
    0,
    Math.min(chain.available, maxPerRequest, remainingUnpaid),
  );
  const totalCents = quantity * chain.price_cents;

  async function request() {
    setBusy(true);
    try {
      const { tickets, total_cents } = await api.requestTickets(chain.id, quantity);
      setConfirming(false);
      setQuantity(1);
      await onDone(
        `Assegnati ${tickets.length} biglietti ${chain.name}: totale da pagare ` +
          `${formatEuro(total_cents)} in sede. Li trovi in "I miei biglietti".`,
      );
    } catch (err) {
      setConfirming(false);
      onError(err instanceof Error ? err.message : 'Richiesta non riuscita.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-lg bg-white p-6 shadow">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">{chain.name}</h2>
        <span className="text-lg font-semibold">{formatEuro(chain.price_cents)}</span>
      </div>
      {chain.cinemas && <p className="mt-1 text-sm text-slate-600">{chain.cinemas}</p>}
      {chain.conditions && (
        <p className="mt-1 text-xs text-slate-500">{chain.conditions}</p>
      )}
      <p className="mt-3 text-sm">
        {chain.available > 0 ? (
          <>
            <span className="font-medium text-green-700">
              {chain.available} biglietti disponibili
            </span>
            {chain.nearest_expiry && (
              <span className="text-slate-500">
                {' '}
                · scadenza più vicina {formatDate(chain.nearest_expiry)}
              </span>
            )}
          </>
        ) : (
          <span className="font-medium text-red-700">Esauriti</span>
        )}
      </p>

      {chain.available > 0 &&
        (maxQuantity === 0 ? (
          <p className="mt-4 rounded bg-amber-50 px-3 py-2 text-sm text-amber-800">
            Hai raggiunto il limite di biglietti da pagare: paga quelli in sospeso in
            sede per poterne richiedere altri.
          </p>
        ) : confirming ? (
          <div className="mt-4 rounded border border-slate-200 bg-slate-50 p-4">
            <p className="text-sm">
              Richiedi <strong>{quantity}</strong>{' '}
              {quantity === 1 ? 'biglietto' : 'biglietti'} {chain.name} a{' '}
              {formatEuro(chain.price_cents)} l'uno: totale da pagare in sede{' '}
              <strong>{formatEuro(totalCents)}</strong>.
            </p>
            <p className="mt-1 text-xs text-slate-500">
              I biglietti ti vengono assegnati subito e non possono essere annullati
              dall'app.
            </p>
            <div className="mt-3 flex flex-wrap gap-3">
              <button
                className="rounded bg-slate-900 px-4 py-2 font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
                disabled={busy}
                onClick={request}
              >
                {busy ? 'Richiesta in corso…' : 'Conferma richiesta'}
              </button>
              <button
                className="rounded border border-slate-300 px-3 py-1 text-sm hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                disabled={busy}
                onClick={() => setConfirming(false)}
              >
                Annulla
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Quantità</span>
              <select
                className="rounded border border-slate-300 px-3 py-2 focus:border-slate-500 focus:outline-none"
                value={Math.min(quantity, maxQuantity)}
                onChange={(e) => setQuantity(Number(e.target.value))}
              >
                {Array.from({ length: maxQuantity }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="rounded bg-slate-900 px-4 py-2 font-medium text-white hover:bg-slate-700"
              onClick={() => {
                setQuantity(Math.min(quantity, maxQuantity));
                setConfirming(true);
              }}
            >
              Richiedi · {formatEuro(Math.min(quantity, maxQuantity) * chain.price_cents)}
            </button>
          </div>
        ))}
    </div>
  );
}
