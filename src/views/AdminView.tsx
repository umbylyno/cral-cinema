import { useEffect, useState } from 'react';
import { api, type AppConfig, type Profile } from '../lib/api';

const inputClass =
  'w-28 rounded border border-slate-300 px-2 py-1 focus:border-slate-500 focus:outline-none';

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

export function AdminView({ currentUserId }: { currentUserId: string }) {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [keyword, setKeyword] = useState('');
  const [users, setUsers] = useState<Profile[]>([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function load() {
    try {
      const [{ config }, { users }] = await Promise.all([api.getConfig(), api.listUsers()]);
      setConfig(config);
      setDraft(
        Object.fromEntries(CONFIG_FIELDS.map((f) => [f.key, String(config[f.key])])),
      );
      setUsers(users);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Caricamento non riuscito.');
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function saveConfig(event: React.FormEvent) {
    event.preventDefault();
    setMessage('');
    setError('');
    const values: Record<string, unknown> = {};
    for (const field of CONFIG_FIELDS) {
      const value = Number(draft[field.key]);
      if (!Number.isInteger(value)) {
        setError(`Valore non valido per “${field.label}”.`);
        return;
      }
      values[field.key] = value;
    }
    if (keyword) values.registration_keyword = keyword;
    try {
      await api.putConfig(values);
      setKeyword('');
      setMessage('Configurazione salvata.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Salvataggio non riuscito.');
    }
  }

  async function changeUser(user: Profile, change: 'role' | 'active') {
    setMessage('');
    setError('');
    try {
      if (change === 'role') {
        await api.setUserRole(user.id, user.role === 'admin' ? 'user' : 'admin');
      } else {
        await api.setUserActive(user.id, !user.active);
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Operazione non riuscita.');
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">Console amministratore</h1>
      {message && (
        <p className="rounded bg-green-50 px-3 py-2 text-sm text-green-700">{message}</p>
      )}
      {error && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <section className="rounded-lg bg-white p-6 shadow">
        <h2 className="mb-4 font-semibold">Configurazione</h2>
        {!config ? (
          <p className="text-sm text-slate-500">Caricamento…</p>
        ) : (
          <form onSubmit={saveConfig} className="space-y-4">
            {CONFIG_FIELDS.map((field) => (
              <label key={field.key} className="flex items-start justify-between gap-4">
                <span className="text-sm">
                  <span className="font-medium">{field.label}</span>
                  <span className="block text-xs text-slate-500">{field.help}</span>
                </span>
                <input
                  className={inputClass}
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
            <button className="rounded bg-slate-900 px-4 py-2 font-medium text-white hover:bg-slate-700">
              Salva configurazione
            </button>
          </form>
        )}
      </section>

      <section className="rounded-lg bg-white p-6 shadow">
        <h2 className="mb-4 font-semibold">Utenti registrati ({users.length})</h2>
        {users.length === 0 ? (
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
    </div>
  );
}
