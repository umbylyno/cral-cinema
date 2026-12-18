import { useEffect, useMemo, useState } from 'react';
import {
  api,
  ApiError,
  type AppConfig,
  type Batch,
  type Chain,
  type Profile,
  type StockChain,
  type Ticket,
  type UnpaidAssignment,
  type UnpaidUser,
  type TicketInput,
} from '../lib/api';
import { EXTRACTOR_PROFILES, extractTicket } from '../lib/extractors';
import type { ParsedBatchPdf } from '../lib/pdf';
import { formatDate, formatEuro } from './HomeView';

const inputClass =
  'rounded border border-slate-300 px-3 py-2 focus:border-slate-500 focus:outline-none';
const smallInputClass =
  'w-full rounded border border-slate-300 px-2 py-1 text-sm focus:border-slate-500 focus:outline-none';
const buttonClass =
  'rounded bg-slate-900 px-4 py-2 font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50';
const ghostButtonClass =
  'rounded border border-slate-300 px-3 py-1 text-sm hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50';

const TICKET_STATUS_LABEL: Record<Ticket['status'], string> = {
  available: 'Disponibile',
  assigned: 'Assegnato',
  sold_in_person: 'Venduto in sede',
  expired: 'Scaduto',
  burned: 'Bruciato',
};

type Section =
  | 'giacenze'
  | 'dapagare'
  | 'carica'
  | 'catene'
  | 'biglietti'
  | 'config'
  | 'utenti';

const SECTIONS: Array<{ key: Section; label: string }> = [
  { key: 'giacenze', label: 'Giacenze' },
  { key: 'dapagare', label: 'Da pagare' },
  { key: 'carica', label: 'Carica lotto' },
  { key: 'catene', label: 'Catene' },
  { key: 'biglietti', label: 'Biglietti' },
  { key: 'config', label: 'Configurazione' },
  { key: 'utenti', label: 'Utenti' },
];

export function AdminView({ currentUserId }: { currentUserId: string }) {
  const [section, setSection] = useState<Section>('giacenze');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  function notify(text: string) {
    setMessage(text);
    setError('');
  }
  function fail(err: unknown) {
    setError(err instanceof Error ? err.message : 'Operazione non riuscita.');
    setMessage('');
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">Console amministratore</h1>
      <nav className="flex flex-wrap gap-2">
        {SECTIONS.map((s) => (
          <button
            key={s.key}
            onClick={() => setSection(s.key)}
            className={
              section === s.key
                ? 'rounded bg-slate-900 px-3 py-1 text-sm font-medium text-white'
                : 'rounded border border-slate-300 bg-white px-3 py-1 text-sm hover:bg-slate-50'
            }
          >
            {s.label}
          </button>
        ))}
      </nav>
      {message && (
        <p className="rounded bg-green-50 px-3 py-2 text-sm text-green-700">{message}</p>
      )}
      {error && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {section === 'giacenze' && <StockSection notify={notify} fail={fail} />}
      {section === 'dapagare' && <UnpaidSection notify={notify} fail={fail} />}
      {section === 'carica' && (
        <UploadSection
          notify={(text) => {
            notify(text);
            setSection('giacenze');
          }}
          fail={fail}
        />
      )}
      {section === 'catene' && <ChainsSection notify={notify} fail={fail} />}
      {section === 'biglietti' && <TicketsSection fail={fail} />}
      {section === 'config' && <ConfigSection notify={notify} fail={fail} />}
      {section === 'utenti' && (
        <UsersSection currentUserId={currentUserId} fail={fail} />
      )}
    </div>
  );
}

type SectionProps = {
  notify: (text: string) => void;
  fail: (err: unknown) => void;
};

// --- Giacenze ---------------------------------------------------------------

function StockSection({ notify, fail }: SectionProps) {
  const [chains, setChains] = useState<StockChain[] | null>(null);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [warningDays, setWarningDays] = useState(30);

  async function load() {
    try {
      const data = await api.stock();
      setChains(data.chains);
      setBatches(data.batches);
      setWarningDays(data.expiry_warning_days);
    } catch (err) {
      fail(err);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function annul(batch: Batch) {
    if (
      !window.confirm(
        `Annullare il lotto "${batch.original_filename}" di ${batch.chain_name}? ` +
          'I biglietti disponibili verranno marcati come bruciati e non saranno più vendibili.',
      )
    ) {
      return;
    }
    try {
      const { burned } = await api.annulBatch(batch.id);
      notify(`Lotto annullato: ${burned} biglietti bruciati.`);
      await load();
    } catch (err) {
      fail(err);
    }
  }

  if (!chains) return <p className="text-sm text-slate-500">Caricamento…</p>;

  return (
    <div className="space-y-6">
      <section className="rounded-lg bg-white p-6 shadow">
        <h2 className="mb-4 font-semibold">Giacenze per catena</h2>
        {chains.length === 0 ? (
          <p className="text-sm text-slate-500">
            Nessuna catena ancora: creala dalla sezione Catene, poi carica il primo
            lotto.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2 pr-3">Catena</th>
                  <th className="py-2 pr-3">Prezzo</th>
                  <th className="py-2 pr-3">Disponibili</th>
                  <th className="py-2 pr-3">Scadenza più vicina</th>
                  <th className="py-2">Altri stati</th>
                </tr>
              </thead>
              <tbody>
                {chains.map((chain) => (
                  <tr key={chain.id} className="border-b border-slate-100">
                    <td className="py-2 pr-3 font-medium">
                      {chain.name}
                      {!chain.active && (
                        <span className="ml-2 text-xs text-slate-400">(disattivata)</span>
                      )}
                    </td>
                    <td className="py-2 pr-3">{formatEuro(chain.price_cents)}</td>
                    <td className="py-2 pr-3">
                      <span
                        className={
                          chain.available > 0
                            ? 'font-semibold text-green-700'
                            : 'font-semibold text-red-700'
                        }
                      >
                        {chain.available}
                      </span>
                      {chain.expiring_soon > 0 && (
                        <span className="ml-2 rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-800">
                          {chain.expiring_soon} in scadenza entro {warningDays} giorni
                        </span>
                      )}
                    </td>
                    <td className="py-2 pr-3">{formatDate(chain.nearest_expiry)}</td>
                    <td className="py-2 text-xs text-slate-500">
                      Assegnati {chain.assigned} · In sede {chain.sold_in_person} ·
                      Scaduti {chain.expired} · Bruciati {chain.burned}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="rounded-lg bg-white p-6 shadow">
        <h2 className="mb-4 font-semibold">Lotti recenti</h2>
        {batches.length === 0 ? (
          <p className="text-sm text-slate-500">Nessun lotto caricato.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {batches.map((batch) => (
              <li key={batch.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
                <span className="min-w-0">
                  <span className="block truncate font-medium">
                    {batch.chain_name} — {batch.original_filename || 'lotto senza nome'}
                  </span>
                  <span className="block text-xs text-slate-500">
                    Caricato il {formatDate(batch.created_at)} · {batch.total} biglietti
                    · scadenza {formatDate(batch.expiry_date)} · disponibili{' '}
                    {batch.available}
                    {batch.status === 'annulled' && ' · ANNULLATO'}
                  </span>
                </span>
                {batch.status === 'active' && (
                  <button
                    onClick={() => annul(batch)}
                    className="ml-auto rounded border border-red-300 px-3 py-1 text-sm text-red-700 hover:bg-red-50"
                  >
                    Annulla lotto
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

// --- Carica lotto -------------------------------------------------------------

type PreviewRow = TicketInput & { warnings: string[]; alreadyInStock: boolean };

function UploadSection({ notify, fail }: SectionProps) {
  const [chains, setChains] = useState<Chain[]>([]);
  const [chainId, setChainId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [parsed, setParsed] = useState<ParsedBatchPdf | null>(null);
  const [rows, setRows] = useState<PreviewRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<'scelta' | 'anteprima'>('scelta');

  useEffect(() => {
    api
      .listChains()
      .then(({ chains }) => {
        setChains(chains);
        const firstActive = chains.find((c) => c.active);
        if (firstActive) setChainId(firstActive.id);
      })
      .catch(fail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const chain = chains.find((c) => c.id === chainId);

  const duplicatesInFile = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of rows) {
      if (row.voucher_code) {
        counts.set(row.voucher_code, (counts.get(row.voucher_code) ?? 0) + 1);
      }
    }
    return new Set([...counts].filter(([, n]) => n > 1).map(([code]) => code));
  }, [rows]);

  const blockingErrors = rows.filter(
    (row) =>
      !row.voucher_code.trim() ||
      duplicatesInFile.has(row.voucher_code) ||
      row.alreadyInStock,
  ).length;

  async function analyze() {
    if (!chain || !file) return;
    setBusy(true);
    try {
      // pdf.js e pdf-lib sono pesanti: caricali solo quando servono.
      const { parseBatchPdf } = await import('../lib/pdf');
      const result = await parseBatchPdf(file);
      const extracted: PreviewRow[] = result.pages.map((items, index) => {
        const ticket = extractTicket(chain.extractor_profile, items);
        return {
          page_number: index + 1,
          voucher_code: ticket.voucherCode,
          progressivo: ticket.progressivo,
          pin: ticket.pin,
          expiry_date: ticket.expiryDate,
          warnings: ticket.warnings,
          alreadyInStock: false,
        };
      });
      const codes = extracted.map((r) => r.voucher_code).filter(Boolean);
      if (codes.length > 0) {
        const { existing } = await api.checkCodes(codes);
        const existingSet = new Set(existing);
        for (const row of extracted) {
          row.alreadyInStock = existingSet.has(row.voucher_code);
        }
      }
      setParsed(result);
      setRows(extracted);
      setStep('anteprima');
    } catch (err) {
      fail(
        err instanceof Error
          ? new Error(`Lettura del PDF non riuscita: ${err.message}`)
          : err,
      );
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!chain || !file || !parsed) return;
    setBusy(true);
    try {
      const tickets: TicketInput[] = rows.map((row) => ({
        page_number: row.page_number,
        voucher_code: row.voucher_code.trim(),
        progressivo: row.progressivo.trim(),
        pin: row.pin.trim(),
        expiry_date: row.expiry_date,
      }));
      const { tickets: loaded } = await api.uploadBatch(
        chain.id,
        file.name,
        file,
        tickets,
        parsed.pagePdfs,
      );
      notify(`Lotto caricato: ${loaded} biglietti disponibili per ${chain.name}.`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        fail(
          new Error(
            'Alcuni codici risultano già a magazzino: lotto non caricato. ' +
              'Ricontrolla l’anteprima, i duplicati sono evidenziati.',
          ),
        );
        // Aggiorna gli avvisi duplicato con lo stato reale del magazzino.
        try {
          const { existing } = await api.checkCodes(
            rows.map((r) => r.voucher_code).filter(Boolean),
          );
          const existingSet = new Set(existing);
          setRows(rows.map((r) => ({ ...r, alreadyInStock: existingSet.has(r.voucher_code) })));
        } catch {
          // L'avviso resta quello già mostrato.
        }
      } else {
        fail(err);
      }
    } finally {
      setBusy(false);
    }
  }

  function updateRow(index: number, field: keyof TicketInput, value: string) {
    setRows(rows.map((row, i) => (i === index ? { ...row, [field]: value } : row)));
  }

  if (step === 'scelta') {
    return (
      <section className="rounded-lg bg-white p-6 shadow">
        <h2 className="mb-2 font-semibold">Carica un lotto di biglietti</h2>
        <p className="mb-4 text-sm text-slate-600">
          Scegli la catena e il PDF unico ricevuto dalla catena: il sistema lo divide
          in singoli biglietti ed estrae codice, progressivo, scadenza ed eventuale
          PIN. Prima della conferma vedrai un'anteprima da controllare.
        </p>
        {chains.length === 0 ? (
          <p className="text-sm text-slate-500">
            Nessuna catena ancora: creala prima dalla sezione Catene.
          </p>
        ) : (
          <div className="space-y-4">
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Catena</span>
              <select
                className={`${inputClass} w-full`}
                value={chainId}
                onChange={(e) => setChainId(e.target.value)}
              >
                {chains.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.active ? '' : ' (disattivata)'} — {formatEuro(c.price_cents)}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              <span className="mb-1 block font-medium">PDF del lotto</span>
              <input
                type="file"
                accept="application/pdf"
                className="block w-full text-sm"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </label>
            <button
              className={buttonClass}
              disabled={!chain || !file || busy}
              onClick={analyze}
            >
              {busy ? 'Analisi in corso…' : 'Analizza PDF'}
            </button>
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="rounded-lg bg-white p-6 shadow">
      <h2 className="mb-2 font-semibold">
        Anteprima lotto — {chain?.name} · {rows.length} biglietti
      </h2>
      <p className="mb-4 text-sm text-slate-600">
        Controlla i dati estratti da <span className="font-medium">{file?.name}</span> e
        correggi dove serve. Le righe evidenziate hanno un problema da risolvere
        prima della conferma.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs text-slate-500">
              <th className="py-2 pr-2">Pag.</th>
              <th className="py-2 pr-2">Codice voucher</th>
              <th className="py-2 pr-2">Progressivo</th>
              <th className="py-2 pr-2">PIN</th>
              <th className="py-2 pr-2">Scadenza</th>
              <th className="py-2">Avvisi</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => {
              const problems = [
                ...row.warnings,
                ...(duplicatesInFile.has(row.voucher_code)
                  ? ['Codice duplicato nel file.']
                  : []),
                ...(row.alreadyInStock ? ['Già a magazzino.'] : []),
              ];
              const blocking =
                !row.voucher_code.trim() ||
                duplicatesInFile.has(row.voucher_code) ||
                row.alreadyInStock;
              return (
                <tr
                  key={row.page_number}
                  className={`border-b border-slate-100 ${blocking ? 'bg-red-50' : ''}`}
                >
                  <td className="py-2 pr-2">{row.page_number}</td>
                  <td className="py-2 pr-2">
                    <input
                      className={`${smallInputClass} min-w-44 font-mono`}
                      value={row.voucher_code}
                      onChange={(e) => updateRow(index, 'voucher_code', e.target.value)}
                    />
                  </td>
                  <td className="py-2 pr-2">
                    <input
                      className={`${smallInputClass} w-24`}
                      value={row.progressivo}
                      onChange={(e) => updateRow(index, 'progressivo', e.target.value)}
                    />
                  </td>
                  <td className="py-2 pr-2">
                    <input
                      className={`${smallInputClass} w-24`}
                      value={row.pin}
                      onChange={(e) => updateRow(index, 'pin', e.target.value)}
                    />
                  </td>
                  <td className="py-2 pr-2">
                    <input
                      type="date"
                      className={`${smallInputClass} w-36`}
                      value={row.expiry_date}
                      onChange={(e) => updateRow(index, 'expiry_date', e.target.value)}
                    />
                  </td>
                  <td className="py-2 text-xs text-amber-700">{problems.join(' ')}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex flex-wrap gap-3">
        <button
          className={buttonClass}
          disabled={busy || blockingErrors > 0}
          onClick={confirm}
        >
          {busy
            ? 'Caricamento in corso…'
            : `Conferma e carica ${rows.length} biglietti`}
        </button>
        <button
          className={ghostButtonClass}
          disabled={busy}
          onClick={() => {
            setStep('scelta');
            setParsed(null);
            setRows([]);
          }}
        >
          Indietro
        </button>
        {blockingErrors > 0 && (
          <p className="self-center text-sm text-red-700">
            {blockingErrors} righe da correggere prima della conferma.
          </p>
        )}
      </div>
    </section>
  );
}

// --- Catene -------------------------------------------------------------------

type ChainDraft = {
  id: string | null;
  name: string;
  cinemas: string;
  conditions: string;
  price_euro: string;
  extractor_profile: string;
  active: boolean;
};

const EMPTY_CHAIN: ChainDraft = {
  id: null,
  name: '',
  cinemas: '',
  conditions: '',
  price_euro: '',
  extractor_profile: 'generico',
  active: true,
};

function ChainsSection({ notify, fail }: SectionProps) {
  const [chains, setChains] = useState<Chain[] | null>(null);
  const [draft, setDraft] = useState<ChainDraft>(EMPTY_CHAIN);
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const { chains } = await api.listChains();
      setChains(chains);
    } catch (err) {
      fail(err);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const priceCents = Math.round(Number(draft.price_euro.replace(',', '.')) * 100);
    if (!draft.name.trim()) return fail(new Error('Il nome della catena è obbligatorio.'));
    if (!Number.isFinite(priceCents) || priceCents < 0) {
      return fail(new Error('Prezzo non valido: inserisci un importo in euro, es. 6,50.'));
    }
    setBusy(true);
    try {
      const payload = {
        name: draft.name.trim(),
        cinemas: draft.cinemas.trim(),
        conditions: draft.conditions.trim(),
        price_cents: priceCents,
        extractor_profile: draft.extractor_profile,
        active: draft.active,
      };
      if (draft.id) {
        await api.updateChain(draft.id, payload);
        notify(`Catena "${payload.name}" aggiornata.`);
      } else {
        await api.createChain(payload);
        notify(`Catena "${payload.name}" creata.`);
      }
      setDraft(EMPTY_CHAIN);
      await load();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  function edit(chain: Chain) {
    setDraft({
      id: chain.id,
      name: chain.name,
      cinemas: chain.cinemas,
      conditions: chain.conditions,
      price_euro: (chain.price_cents / 100).toFixed(2).replace('.', ','),
      extractor_profile: chain.extractor_profile,
      active: chain.active,
    });
  }

  if (!chains) return <p className="text-sm text-slate-500">Caricamento…</p>;

  return (
    <div className="space-y-6">
      <section className="rounded-lg bg-white p-6 shadow">
        <h2 className="mb-4 font-semibold">Catene convenzionate</h2>
        {chains.length === 0 ? (
          <p className="text-sm text-slate-500">
            Nessuna catena ancora: crea la prima con il modulo qui sotto.
          </p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {chains.map((chain) => (
              <li key={chain.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
                <span className="min-w-0">
                  <span className="block font-medium">
                    {chain.name}
                    {!chain.active && (
                      <span className="ml-2 text-xs text-slate-400">(disattivata)</span>
                    )}
                  </span>
                  <span className="block text-xs text-slate-500">
                    {chain.cinemas || 'Cinema non indicati'} · profilo{' '}
                    {chain.extractor_profile} · disponibili {chain.available ?? 0} su{' '}
                    {chain.total ?? 0}
                  </span>
                </span>
                <span className="ml-auto font-semibold">{formatEuro(chain.price_cents)}</span>
                <button className={ghostButtonClass} onClick={() => edit(chain)}>
                  Modifica
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-lg bg-white p-6 shadow">
        <h2 className="mb-4 font-semibold">
          {draft.id ? 'Modifica catena' : 'Nuova catena'}
        </h2>
        <form onSubmit={save} className="space-y-4">
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Nome catena</span>
            <input
              className={`${inputClass} w-full`}
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              placeholder="Es. Happy Maxicinema / Multicinema Modernissimo"
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Cinema inclusi</span>
            <input
              className={`${inputClass} w-full`}
              value={draft.cinemas}
              onChange={(e) => setDraft({ ...draft, cinemas: e.target.value })}
              placeholder="Es. Happy Maxicinema (Afragola), Multicinema Modernissimo (Napoli)"
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Condizioni</span>
            <textarea
              className={`${inputClass} w-full`}
              rows={2}
              value={draft.conditions}
              onChange={(e) => setDraft({ ...draft, conditions: e.target.value })}
              placeholder="Es. Valido tutti i giorni per proiezioni 2D e 3D, esclusi anteprime, eventi speciali, IMAX e poltrone VIP."
            />
          </label>
          <div className="flex flex-wrap gap-4">
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Prezzo di vendita al socio (€)</span>
              <input
                className={`${inputClass} w-32`}
                inputMode="decimal"
                value={draft.price_euro}
                onChange={(e) => setDraft({ ...draft, price_euro: e.target.value })}
                placeholder="6,50"
              />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Profilo di estrazione PDF</span>
              <select
                className={inputClass}
                value={draft.extractor_profile}
                onChange={(e) =>
                  setDraft({ ...draft, extractor_profile: e.target.value })
                }
              >
                {EXTRACTOR_PROFILES.map((profile) => (
                  <option key={profile.key} value={profile.key}>
                    {profile.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 self-end pb-2 text-sm">
              <input
                type="checkbox"
                checked={draft.active}
                onChange={(e) => setDraft({ ...draft, active: e.target.checked })}
              />
              Attiva (visibile ai soci)
            </label>
          </div>
          <div className="flex gap-3">
            <button className={buttonClass} disabled={busy}>
              {busy ? 'Salvataggio…' : draft.id ? 'Salva modifiche' : 'Crea catena'}
            </button>
            {draft.id && (
              <button
                type="button"
                className={ghostButtonClass}
                onClick={() => setDraft(EMPTY_CHAIN)}
              >
                Annulla modifica
              </button>
            )}
          </div>
        </form>
      </section>
    </div>
  );
}

// --- Biglietti ------------------------------------------------------------------

function TicketsSection({ fail }: { fail: (err: unknown) => void }) {
  const [chains, setChains] = useState<Chain[]>([]);
  const [chainId, setChainId] = useState('');
  const [status, setStatus] = useState('');
  const [query, setQuery] = useState('');
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 50;

  async function load(nextPage = page) {
    try {
      const data = await api.listTickets({
        chain_id: chainId,
        status,
        q: query.trim(),
        page: nextPage,
        page_size: pageSize,
      });
      setTickets(data.tickets);
      setTotal(data.total);
      setPage(data.page);
    } catch (err) {
      fail(err);
    }
  }

  useEffect(() => {
    api.listChains().then(({ chains }) => setChains(chains)).catch(fail);
    void load(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function download(ticket: Ticket) {
    try {
      const { url } = await api.ticketPdfUrl(ticket.id);
      window.open(url, '_blank', 'noopener');
    } catch (err) {
      fail(err);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <section className="rounded-lg bg-white p-6 shadow">
      <h2 className="mb-2 font-semibold">Biglietti a magazzino</h2>
      <p className="mb-4 text-sm text-slate-600">
        Ordinati per scadenza crescente (FEFO): i primi sono quelli che verranno
        assegnati per primi.
      </p>
      <form
        className="mb-4 flex flex-wrap gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void load(1);
        }}
      >
        <select
          className={inputClass}
          value={chainId}
          onChange={(e) => setChainId(e.target.value)}
        >
          <option value="">Tutte le catene</option>
          {chains.map((chain) => (
            <option key={chain.id} value={chain.id}>
              {chain.name}
            </option>
          ))}
        </select>
        <select
          className={inputClass}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">Tutti gli stati</option>
          {Object.entries(TICKET_STATUS_LABEL).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <input
          className={`${inputClass} min-w-48 flex-1`}
          placeholder="Cerca per codice o progressivo"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button className={buttonClass}>Cerca</button>
      </form>

      {!tickets ? (
        <p className="text-sm text-slate-500">Caricamento…</p>
      ) : tickets.length === 0 ? (
        <p className="text-sm text-slate-500">Nessun biglietto trovato.</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2 pr-3">Catena</th>
                  <th className="py-2 pr-3">Codice voucher</th>
                  <th className="py-2 pr-3">Progressivo</th>
                  <th className="py-2 pr-3">PIN</th>
                  <th className="py-2 pr-3">Scadenza</th>
                  <th className="py-2 pr-3">Stato</th>
                  <th className="py-2">PDF</th>
                </tr>
              </thead>
              <tbody>
                {tickets.map((ticket) => (
                  <tr key={ticket.id} className="border-b border-slate-100">
                    <td className="py-2 pr-3">{ticket.chain_name}</td>
                    <td className="py-2 pr-3 font-mono text-xs">{ticket.voucher_code}</td>
                    <td className="py-2 pr-3">{ticket.progressivo ?? '—'}</td>
                    <td className="py-2 pr-3">{ticket.pin ?? '—'}</td>
                    <td className="py-2 pr-3">{formatDate(ticket.expiry_date)}</td>
                    <td className="py-2 pr-3">{TICKET_STATUS_LABEL[ticket.status]}</td>
                    <td className="py-2">
                      <button className={ghostButtonClass} onClick={() => download(ticket)}>
                        Scarica
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex items-center gap-3 text-sm">
            <button
              className={ghostButtonClass}
              disabled={page <= 1}
              onClick={() => load(page - 1)}
            >
              Precedente
            </button>
            <span className="text-slate-500">
              Pagina {page} di {totalPages} · {total} biglietti
            </span>
            <button
              className={ghostButtonClass}
              disabled={page >= totalPages}
              onClick={() => load(page + 1)}
            >
              Successiva
            </button>
          </div>
        </>
      )}
    </section>
  );
}

// --- Configurazione -------------------------------------------------------------

const CONFIG_FIELDS: Array<{
  key: keyof Omit<AppConfig, 'registration_keyword_set'>;
  label: string;
  help: string;
}> = [
  {
    key: 'max_unpaid_tickets',
    label: 'Limite biglietti non pagati',
    help: 'Quanti biglietti “da pagare” può avere al massimo un socio.',
  },
  {
    key: 'max_tickets_per_request',
    label: 'Limite per singola richiesta',
    help: 'Quanti biglietti si possono richiedere in una volta.',
  },
  {
    key: 'low_stock_threshold',
    label: 'Soglia scorte basse',
    help: 'Sotto questa giacenza scatta l’avviso scorte basse.',
  },
  {
    key: 'expiry_warning_days',
    label: 'Preavviso scadenza (giorni)',
    help: 'Giorni prima della scadenza in cui avvisare per un lotto.',
  },
];

function ConfigSection({ notify, fail }: SectionProps) {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [keyword, setKeyword] = useState('');

  async function load() {
    try {
      const { config } = await api.getConfig();
      setConfig(config);
      setDraft(
        Object.fromEntries(CONFIG_FIELDS.map((f) => [f.key, String(config[f.key])])),
      );
    } catch (err) {
      fail(err);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const values: Record<string, unknown> = {};
    for (const field of CONFIG_FIELDS) {
      const value = Number(draft[field.key]);
      if (!Number.isInteger(value)) {
        return fail(new Error(`Valore non valido per “${field.label}”.`));
      }
      values[field.key] = value;
    }
    if (keyword) values.registration_keyword = keyword;
    try {
      await api.putConfig(values);
      setKeyword('');
      notify('Configurazione salvata.');
      await load();
    } catch (err) {
      fail(err);
    }
  }

  return (
    <section className="rounded-lg bg-white p-6 shadow">
      <h2 className="mb-4 font-semibold">Configurazione</h2>
      {!config ? (
        <p className="text-sm text-slate-500">Caricamento…</p>
      ) : (
        <form onSubmit={save} className="space-y-4">
          {CONFIG_FIELDS.map((field) => (
            <label key={field.key} className="flex items-start justify-between gap-4">
              <span className="text-sm">
                <span className="font-medium">{field.label}</span>
                <span className="block text-xs text-slate-500">{field.help}</span>
              </span>
              <input
                className="w-28 rounded border border-slate-300 px-2 py-1 focus:border-slate-500 focus:outline-none"
                type="number"
                min={0}
                value={draft[field.key] ?? ''}
                onChange={(e) => setDraft({ ...draft, [field.key]: e.target.value })}
              />
            </label>
          ))}
          <label className="block text-sm">
            <span className="font-medium">Nuova parola chiave di registrazione</span>
            <span className="block text-xs text-slate-500">
              {config.registration_keyword_set
                ? 'Una parola chiave è già impostata (non viene mai mostrata). Compila solo se vuoi cambiarla: chi è già registrato non viene toccato.'
                : 'Nessuna parola chiave impostata.'}
            </span>
            <input
              className="mt-1 w-full rounded border border-slate-300 px-3 py-2 focus:border-slate-500 focus:outline-none"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="Lascia vuoto per non cambiarla"
              autoComplete="off"
            />
          </label>
          <button className={buttonClass}>Salva configurazione</button>
        </form>
      )}
    </section>
  );
}

// --- Utenti ---------------------------------------------------------------------

function UsersSection({
  currentUserId,
  fail,
}: {
  currentUserId: string;
  fail: (err: unknown) => void;
}) {
  const [users, setUsers] = useState<Profile[] | null>(null);

  async function load() {
    try {
      const { users } = await api.listUsers();
      setUsers(users);
    } catch (err) {
      fail(err);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function changeUser(user: Profile, change: 'role' | 'active') {
    try {
      if (change === 'role') {
        await api.setUserRole(user.id, user.role === 'admin' ? 'user' : 'admin');
      } else {
        await api.setUserActive(user.id, !user.active);
      }
      await load();
    } catch (err) {
      fail(err);
    }
  }

  return (
    <section className="rounded-lg bg-white p-6 shadow">
      <h2 className="mb-4 font-semibold">
        Utenti registrati{users ? ` (${users.length})` : ''}
      </h2>
      {!users ? (
        <p className="text-sm text-slate-500">Caricamento…</p>
      ) : users.length === 0 ? (
        <p className="text-sm text-slate-500">Nessun utente registrato.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {users.map((user) => (
            <li key={user.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
              <span className="min-w-0">
                <span className="block truncate font-medium">
                  {user.full_name || user.email}
                </span>
                <span className="block truncate text-xs text-slate-500">{user.email}</span>
              </span>
              <span className="text-xs text-slate-500">
                {user.role === 'admin' ? 'Amministratore' : 'Socio'} ·{' '}
                {user.active ? 'Attivo' : 'Non attivo'}
              </span>
              {user.id !== currentUserId && (
                <span className="ml-auto flex gap-2">
                  <button
                    onClick={() => changeUser(user, 'role')}
                    className="rounded border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50"
                  >
                    {user.role === 'admin' ? 'Rendi socio' : 'Rendi admin'}
                  </button>
                  <button
                    onClick={() => changeUser(user, 'active')}
                    className="rounded border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50"
                  >
                    {user.active ? 'Disattiva' : 'Attiva'}
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// --- Da pagare ----------------------------------------------------------------

function UnpaidSection({ notify, fail }: SectionProps) {
  const [users, setUsers] = useState<UnpaidUser[] | null>(null);
  const [assignments, setAssignments] = useState<UnpaidAssignment[]>([]);
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const data = await api.adminUnpaid();
      setUsers(data.users);
      setAssignments(data.assignments);
    } catch (err) {
      fail(err);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function markOne(assignment: UnpaidAssignment) {
    if (
      !window.confirm(
        `Segnare come pagato il biglietto ${assignment.chain_name}` +
          `${assignment.progressivo ? ` (progressivo ${assignment.progressivo})` : ''} ` +
          `di ${assignment.full_name || assignment.email}, ` +
          `${formatEuro(assignment.price_cents)}?`,
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      await api.markPaid(assignment.assignment_id);
      notify('Biglietto segnato come pagato.');
      await load();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function markAll(user: UnpaidUser) {
    if (
      !window.confirm(
        `Segnare come pagati tutti i ${user.tickets_count} biglietti di ` +
          `${user.full_name || user.email}, totale ${formatEuro(user.total_cents)}?`,
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      const { marked, total_cents } = await api.markAllPaid(user.user_id);
      notify(
        `Segnati come pagati ${marked} biglietti per ${formatEuro(total_cents)}.`,
      );
      await load();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  if (!users) return <p className="text-sm text-slate-500">Caricamento…</p>;

  const grandTotal = users.reduce((sum, u) => sum + u.total_cents, 0);

  return (
    <div className="space-y-6">
      <section className="rounded-lg bg-white p-6 shadow">
        <h2 className="mb-2 font-semibold">Biglietti da pagare</h2>
        {users.length === 0 ? (
          <p className="text-sm text-slate-500">
            Nessun biglietto in sospeso: tutti i soci sono in pari.
          </p>
        ) : (
          <>
            <p className="mb-4 text-sm text-slate-600">
              Totale da incassare: <strong>{formatEuro(grandTotal)}</strong> da{' '}
              {users.length} {users.length === 1 ? 'socio' : 'soci'}. Quando un socio
              paga in sede, spunta i suoi biglietti qui.
            </p>
            <div className="space-y-6">
              {users.map((user) => (
                <div key={user.user_id} className="rounded border border-slate-200 p-4">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="min-w-0">
                      <span className="block truncate font-medium">
                        {user.full_name || user.email}
                      </span>
                      <span className="block truncate text-xs text-slate-500">
                        {user.email} · {user.tickets_count}{' '}
                        {user.tickets_count === 1 ? 'biglietto' : 'biglietti'} · più
                        vecchio del {formatDate(user.oldest_assigned_at)}
                      </span>
                    </span>
                    <span className="ml-auto font-semibold">
                      {formatEuro(user.total_cents)}
                    </span>
                    <button
                      className={buttonClass}
                      disabled={busy}
                      onClick={() => markAll(user)}
                    >
                      Segna tutto pagato
                    </button>
                  </div>
                  <ul className="mt-3 divide-y divide-slate-100">
                    {assignments
                      .filter((a) => a.user_id === user.user_id)
                      .map((assignment) => (
                        <li
                          key={assignment.assignment_id}
                          className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm"
                        >
                          <span>
                            {assignment.chain_name}
                            {assignment.progressivo &&
                              ` · progressivo ${assignment.progressivo}`}
                            {' · scadenza '}
                            {formatDate(assignment.expiry_date)}
                            {' · assegnato il '}
                            {formatDate(assignment.assigned_at)}
                          </span>
                          <span className="ml-auto font-medium">
                            {formatEuro(assignment.price_cents)}
                          </span>
                          <button
                            className={ghostButtonClass}
                            disabled={busy}
                            onClick={() => markOne(assignment)}
                          >
                            Segna pagato
                          </button>
                        </li>
                      ))}
                  </ul>
                </div>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
