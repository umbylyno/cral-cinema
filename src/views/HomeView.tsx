import { useEffect, useState } from 'react';
import { api, type ChainAvailability, type Profile } from '../lib/api';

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
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .availability()
      .then(({ chains }) => setChains(chains))
      .catch((err) =>
        setError(err instanceof Error ? err.message : 'Caricamento non riuscito.'),
      );
  }, []);

  return (
    <div className="space-y-4">
      <div className="rounded-lg bg-white p-6 shadow">
        <h1 className="text-xl font-semibold">
          Ciao {profile.full_name || profile.email} 👋
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          Il tuo account è attivo
          {profile.role === 'admin' ? ' con ruolo amministratore' : ''}. Qui sotto
          trovi le catene convenzionate e i biglietti disponibili in magazzino.
        </p>
      </div>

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
          <div key={chain.id} className="rounded-lg bg-white p-6 shadow">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-semibold">{chain.name}</h2>
              <span className="text-lg font-semibold">{formatEuro(chain.price_cents)}</span>
            </div>
            {chain.cinemas && (
              <p className="mt-1 text-sm text-slate-600">{chain.cinemas}</p>
            )}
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
          </div>
        ))
      )}

      <p className="text-center text-xs text-slate-500">
        La richiesta dei biglietti dall'app arriva con la prossima fase: per ora
        questa è la vetrina del magazzino.
      </p>
    </div>
  );
}
