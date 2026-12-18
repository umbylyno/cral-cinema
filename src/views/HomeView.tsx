import type { Profile } from '../lib/api';

export function HomeView({ profile }: { profile: Profile }) {
  return (
    <div className="space-y-4">
      <div className="rounded-lg bg-white p-6 shadow">
        <h1 className="text-xl font-semibold">
          Ciao {profile.full_name || profile.email} 👋
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          Il tuo account è attivo
          {profile.role === 'admin' ? ' con ruolo amministratore' : ''}. Da qui potrai
          richiedere i biglietti cinema convenzionati del CRAL, senza passare
          fisicamente in sede.
        </p>
      </div>
      <div className="rounded-lg border border-dashed border-slate-300 bg-white p-6 text-center text-slate-500">
        <p className="text-3xl">🎟️</p>
        <p className="mt-2 font-medium">Biglietti in arrivo nelle prossime fasi</p>
        <p className="text-sm">
          Stiamo preparando il magazzino dei biglietti: presto vedrai qui le catene
          disponibili, i prezzi e le scadenze.
        </p>
      </div>
    </div>
  );
}
