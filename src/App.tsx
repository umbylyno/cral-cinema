import { useEffect, useState } from 'react';
import { api, type Profile } from './lib/api';
import { hasSession, signOut } from './lib/auth';
import { LoginView, RegisterView, ActivateView } from './views/AuthViews';
import { HomeView } from './views/HomeView';
import { MyTicketsView } from './views/MyTicketsView';
import { AdminView } from './views/AdminView';
import { ProfileView } from './views/ProfileView';

export type Route = 'login' | 'registrazione' | 'home' | 'biglietti' | 'admin' | 'profilo';

function routeFromHash(): Route {
  const hash = window.location.hash.replace(/^#\/?/, '');
  if (
    hash === 'login' ||
    hash === 'registrazione' ||
    hash === 'biglietti' ||
    hash === 'admin' ||
    hash === 'profilo'
  ) {
    return hash;
  }
  return 'home';
}

export function navigate(route: Route) {
  window.location.hash = route === 'home' ? '#/' : `#/${route}`;
}

export default function App() {
  const [route, setRoute] = useState<Route>(routeFromHash);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const onHash = () => setRoute(routeFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  async function refreshProfile() {
    if (!(await hasSession())) {
      setProfile(null);
      setLoading(false);
      return;
    }
    try {
      const { profile } = await api.me();
      setProfile(profile);
    } catch {
      setProfile(null);
    }
    setLoading(false);
  }

  useEffect(() => {
    void refreshProfile();
  }, []);

  async function handleSignOut() {
    await signOut();
    setProfile(null);
    navigate('login');
  }

  if (loading) {
    return (
      <Shell>
        <p className="text-slate-600">Caricamento…</p>
      </Shell>
    );
  }

  // Senza sessione: solo login e registrazione.
  if (!profile) {
    return (
      <Shell>
        {route === 'registrazione' ? (
          <RegisterView onDone={refreshProfile} />
        ) : (
          <LoginView onDone={refreshProfile} />
        )}
      </Shell>
    );
  }

  // Sessione attiva ma profilo non attivato: serve la parola chiave.
  if (!profile.active) {
    return (
      <Shell profile={profile} onSignOut={handleSignOut}>
        <ActivateView profile={profile} onDone={refreshProfile} />
      </Shell>
    );
  }

  return (
    <Shell profile={profile} onSignOut={handleSignOut} route={route}>
      {route === 'admin' && profile.role === 'admin' ? (
        <AdminView currentUserId={profile.id} />
      ) : route === 'biglietti' ? (
        <MyTicketsView />
      ) : route === 'profilo' ? (
        <ProfileView profile={profile} />
      ) : (
        <HomeView profile={profile} />
      )}
    </Shell>
  );
}

function Shell({
  children,
  profile,
  onSignOut,
  route,
}: {
  children: React.ReactNode;
  profile?: Profile | null;
  onSignOut?: () => void;
  route?: Route;
}) {
  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      <header className="bg-slate-900 text-white">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
          <span className="text-lg font-semibold">🎬 CRAL Cinema</span>
          {profile?.active && (
            <nav className="flex items-center gap-3 text-sm">
              <a className={linkClass(route === 'home')} href="#/">
                Catene
              </a>
              <a className={linkClass(route === 'biglietti')} href="#/biglietti">
                I miei biglietti
              </a>
              {profile.role === 'admin' && (
                <a className={linkClass(route === 'admin')} href="#/admin">
                  Admin
                </a>
              )}
              <a className={linkClass(route === 'profilo')} href="#/profilo">
                Profilo
              </a>
            </nav>
          )}
          {profile && onSignOut && (
            <button
              onClick={onSignOut}
              className="ml-auto rounded bg-slate-700 px-3 py-1 text-sm hover:bg-slate-600"
            >
              Esci
            </button>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-6">{children}</main>
    </div>
  );
}

function linkClass(active: boolean) {
  return active ? 'font-semibold underline' : 'opacity-80 hover:opacity-100';
}
