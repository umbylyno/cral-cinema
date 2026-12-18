import { useState } from 'react';
import { signIn, signUp } from '../lib/auth';
import { api, type Profile } from '../lib/api';
import { navigate } from '../App';

const inputClass =
  'w-full rounded border border-slate-300 px-3 py-2 focus:border-slate-500 focus:outline-none';
const buttonClass =
  'w-full rounded bg-slate-900 px-3 py-2 font-medium text-white hover:bg-slate-700 disabled:opacity-50';

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-md rounded-lg bg-white p-6 shadow">
      <h1 className="mb-4 text-xl font-semibold">{title}</h1>
      {children}
    </div>
  );
}

function ErrorBox({ message }: { message: string }) {
  if (!message) return null;
  return (
    <p className="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{message}</p>
  );
}

export function LoginView({ onDone }: { onDone: () => Promise<void> }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await signIn(email.trim(), password);
      await onDone();
      navigate('home');
    } catch {
      setError('Credenziali non valide. Controlla email e password.');
    }
    setBusy(false);
  }

  return (
    <Card title="Accedi">
      <ErrorBox message={error} />
      <form onSubmit={submit} className="space-y-3">
        <label className="block text-sm">
          Email
          <input
            className={inputClass}
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
          />
        </label>
        <label className="block text-sm">
          Password
          <input
            className={inputClass}
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
          />
        </label>
        <button className={buttonClass} disabled={busy}>
          {busy ? 'Accesso in corso…' : 'Accedi'}
        </button>
      </form>
      <p className="mt-4 text-sm text-slate-600">
        Non hai un account?{' '}
        <a className="font-medium underline" href="#/registrazione">
          Registrati
        </a>{' '}
        con la parola chiave del CRAL.
      </p>
    </Card>
  );
}

export function RegisterView({ onDone }: { onDone: () => Promise<void> }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [keyword, setKeyword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await signUp(email.trim(), password, name.trim());
      // Account creato: attivazione immediata con la parola chiave.
      // Se è sbagliata, l'account resta inattivo e l'utente può riprovare
      // dalla schermata di attivazione senza registrarsi di nuovo.
      await api.activate(keyword);
      await onDone();
      navigate('home');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Registrazione non riuscita. Riprova o contatta l’amministratore.',
      );
      await onDone();
    }
    setBusy(false);
  }

  return (
    <Card title="Registrati">
      <ErrorBox message={error} />
      <form onSubmit={submit} className="space-y-3">
        <label className="block text-sm">
          Nome e cognome
          <input
            className={inputClass}
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="name"
          />
        </label>
        <label className="block text-sm">
          Email
          <input
            className={inputClass}
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
          />
        </label>
        <label className="block text-sm">
          Password (almeno 8 caratteri)
          <input
            className={inputClass}
            type="password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
          />
        </label>
        <label className="block text-sm">
          Parola chiave del CRAL
          <input
            className={inputClass}
            required
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
          <span className="mt-1 block text-xs text-slate-500">
            Te la fornisce l’amministratore del CRAL: serve a tenere fuori chi non è un
            collega.
          </span>
        </label>
        <button className={buttonClass} disabled={busy}>
          {busy ? 'Registrazione in corso…' : 'Registrati'}
        </button>
      </form>
      <p className="mt-4 text-sm text-slate-600">
        Hai già un account?{' '}
        <a className="font-medium underline" href="#/login">
          Accedi
        </a>
      </p>
    </Card>
  );
}

export function ActivateView({
  profile,
  onDone,
}: {
  profile: Profile;
  onDone: () => Promise<void>;
}) {
  const [keyword, setKeyword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.activate(keyword);
      await onDone();
      navigate('home');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Attivazione non riuscita.');
    }
    setBusy(false);
  }

  return (
    <Card title="Attiva il tuo account">
      <p className="mb-3 text-sm text-slate-600">
        Ciao {profile.full_name || profile.email}, il tuo account esiste ma non è ancora
        attivo. Inserisci la parola chiave del CRAL per completare l’attivazione.
      </p>
      <ErrorBox message={error} />
      <form onSubmit={submit} className="space-y-3">
        <label className="block text-sm">
          Parola chiave del CRAL
          <input
            className={inputClass}
            required
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
        </label>
        <button className={buttonClass} disabled={busy}>
          {busy ? 'Attivazione in corso…' : 'Attiva account'}
        </button>
      </form>
    </Card>
  );
}
