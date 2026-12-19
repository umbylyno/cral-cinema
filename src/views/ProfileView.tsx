import { useState } from 'react';
import type { Profile } from '../lib/api';
import { changePassword } from '../lib/auth';

const inputClass =
  'w-full rounded border border-slate-300 px-3 py-2 focus:border-slate-500 focus:outline-none';

export function ProfileView({ profile }: { profile: Profile }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setMessage('');
    setError('');
    if (newPassword.length < 8) {
      setError('La nuova password deve avere almeno 8 caratteri.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('La nuova password e la conferma non coincidono.');
      return;
    }
    setBusy(true);
    try {
      await changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setMessage(
        'Password cambiata. Le sessioni sugli altri dispositivi sono state chiuse.',
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? `Cambio password non riuscito: ${err.message}`
          : 'Cambio password non riuscito. Controlla la password attuale.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-lg bg-white p-6 shadow">
        <h1 className="mb-4 text-xl font-semibold">Il tuo profilo</h1>
        <dl className="space-y-2 text-sm">
          <div className="flex gap-2">
            <dt className="w-32 font-medium text-slate-500">Nome</dt>
            <dd>{profile.full_name || '—'}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="w-32 font-medium text-slate-500">Email</dt>
            <dd>{profile.email}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="w-32 font-medium text-slate-500">Ruolo</dt>
            <dd>{profile.role === 'admin' ? 'Amministratore' : 'Socio'}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="w-32 font-medium text-slate-500">Stato</dt>
            <dd>{profile.active ? 'Attivo' : 'Non attivo'}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="w-32 font-medium text-slate-500">Registrato il</dt>
            <dd>{new Date(profile.created_at).toLocaleDateString('it-IT')}</dd>
          </div>
        </dl>
      </div>

      <div className="rounded-lg bg-white p-6 shadow">
        <h2 className="mb-2 font-semibold">Cambia password</h2>
        <p className="mb-4 text-sm text-slate-600">
          Se hai dimenticato la password attuale, contatta l’amministratore del
          CRAL: il reset via email non è ancora attivo.
        </p>
        {message && (
          <p className="mb-4 rounded bg-green-50 px-3 py-2 text-sm text-green-700">
            {message}
          </p>
        )}
        {error && (
          <p className="mb-4 rounded bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        <form onSubmit={submit} className="space-y-4">
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Password attuale</span>
            <input
              type="password"
              className={inputClass}
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Nuova password</span>
            <input
              type="password"
              className={inputClass}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
              required
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Ripeti la nuova password</span>
            <input
              type="password"
              className={inputClass}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              autoComplete="new-password"
              required
            />
          </label>
          <button
            className="rounded bg-slate-900 px-4 py-2 font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={busy}
          >
            {busy ? 'Cambio in corso…' : 'Cambia password'}
          </button>
        </form>
      </div>
    </div>
  );
}
