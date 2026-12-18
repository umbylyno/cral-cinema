import type { Profile } from '../lib/api';

export function ProfileView({ profile }: { profile: Profile }) {
  return (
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
      <p className="mt-4 text-sm text-slate-500">
        Per cambiare password o correggere i dati, contatta l’amministratore del CRAL.
      </p>
    </div>
  );
}
