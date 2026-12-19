import { useEffect, useState } from 'react';
import { api, type MyTicket } from '../lib/api';
import { formatDate, formatEuro } from './HomeView';

function daysUntil(iso: string | null): number | null {
  if (!iso) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const expiry = new Date(`${iso.slice(0, 10)}T00:00:00`);
  return Math.round((expiry.getTime() - today.getTime()) / 86_400_000);
}

export function MyTicketsView() {
  const [tickets, setTickets] = useState<MyTicket[] | null>(null);
  const [unpaidCount, setUnpaidCount] = useState(0);
  const [unpaidTotal, setUnpaidTotal] = useState(0);
  const [warningDays, setWarningDays] = useState(30);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .myTickets()
      .then((data) => {
        setTickets(data.tickets);
        setUnpaidCount(data.unpaid_count);
        setUnpaidTotal(data.unpaid_total_cents);
        setWarningDays(data.expiry_warning_days);
      })
      .catch((err) =>
        setError(err instanceof Error ? err.message : 'Caricamento non riuscito.'),
      );
  }, []);

  async function download(ticket: MyTicket) {
    try {
      const { url } = await api.myTicketPdfUrl(ticket.ticket_id);
      window.open(url, '_blank', 'noopener');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download non riuscito.');
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg bg-white p-6 shadow">
        <h1 className="text-xl font-semibold">I miei biglietti 🎟️</h1>
        {unpaidCount > 0 ? (
          <p className="mt-3 rounded bg-amber-50 px-3 py-2 text-sm text-amber-800">
            Hai <strong>{unpaidCount}</strong>{' '}
            {unpaidCount === 1 ? 'biglietto' : 'biglietti'} da pagare, totale{' '}
            <strong>{formatEuro(unpaidTotal)}</strong> da versare in sede.
          </p>
        ) : (
          tickets &&
          tickets.length > 0 && (
            <p className="mt-3 rounded bg-green-50 px-3 py-2 text-sm text-green-700">
              Nessun biglietto da pagare: sei in pari.
            </p>
          )
        )}
      </div>

      {error && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {!tickets ? (
        <p className="text-sm text-slate-500">Caricamento biglietti…</p>
      ) : tickets.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-white p-6 text-center text-slate-500">
          <p className="text-3xl">🎬</p>
          <p className="mt-2 font-medium">Non hai ancora biglietti</p>
          <p className="text-sm">
            Vai alla pagina <a className="font-medium underline" href="#/">Catene</a> e
            richiedi i primi.
          </p>
        </div>
      ) : (
        tickets.map((ticket) => {
          const days = daysUntil(ticket.expiry_date);
          const expired = days !== null && days < 0;
          const expiringSoon = days !== null && days >= 0 && days <= warningDays;
          return (
            <div key={ticket.assignment_id} className="rounded-lg bg-white p-6 shadow">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-semibold">{ticket.chain_name}</h2>
                {ticket.payment_status === 'cancelled' ? (
                  <span className="rounded bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-600">
                    Annullato
                  </span>
                ) : ticket.payment_status === 'unpaid' ? (
                  <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                    Da pagare · {formatEuro(ticket.price_cents)}
                  </span>
                ) : (
                  <span className="rounded bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800">
                    Pagato · {formatEuro(ticket.price_cents)}
                  </span>
                )}
              </div>
              <p className="mt-2 text-sm text-slate-600">
                {ticket.progressivo && <>Progressivo {ticket.progressivo} · </>}
                {ticket.pin && <>PIN {ticket.pin} · </>}
                Scadenza {formatDate(ticket.expiry_date)} ·{' '}
                {ticket.source === 'in_person'
                  ? 'Acquistato in sede il '
                  : 'Assegnato il '}
                {formatDate(ticket.assigned_at)}
              </p>
              {ticket.payment_status === 'cancelled' && (
                <p className="mt-2 rounded bg-slate-100 px-3 py-2 text-sm text-slate-600">
                  Assegnazione annullata dall’amministratore
                  {ticket.cancelled_at &&
                    ` il ${formatDate(ticket.cancelled_at)}`}
                  : questo biglietto non è più valido.
                </p>
              )}
              {expired && ticket.payment_status !== 'cancelled' && (
                <p className="mt-2 rounded bg-red-50 px-3 py-2 text-sm text-red-700">
                  Questo biglietto è scaduto.
                </p>
              )}
              {expiringSoon && ticket.payment_status !== 'cancelled' && (
                <p className="mt-2 rounded bg-amber-50 px-3 py-2 text-sm text-amber-800">
                  {days === 0
                    ? 'Scade oggi: usalo subito.'
                    : `Scade tra ${days} ${days === 1 ? 'giorno' : 'giorni'}: non aspettare troppo.`}
                </p>
              )}
              {ticket.payment_status !== 'cancelled' && (
                <>
                  <button
                    className="mt-4 rounded bg-slate-900 px-4 py-2 font-medium text-white hover:bg-slate-700"
                    onClick={() => download(ticket)}
                  >
                    Scarica PDF
                  </button>
                  <p className="mt-2 text-xs text-slate-500">
                    Presenta il PDF in biglietteria: contiene il codice da
                    scansionare.
                  </p>
                </>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}
