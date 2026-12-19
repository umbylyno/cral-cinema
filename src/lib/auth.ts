import { createAuthClient } from '@neon/neon-js/auth';
import { AUTH_URL } from './config';

// Client Neon Auth (Better Auth): registrazione, login, sessione.
// La sessione è gestita con cookie dal servizio Auth; per chiamare la
// nostra API recuperiamo il JWT di sessione e lo mandiamo come Bearer.
export const auth = createAuthClient(AUTH_URL);

type AuthResult<T> = { data?: T | null; error?: { message?: string } | null };

// Gli adapter Better Auth possono restituire { data, error } oppure
// lanciare: normalizziamo entrambi i comportamenti.
async function unwrap<T>(promise: Promise<unknown>): Promise<T> {
  const result = (await promise) as AuthResult<T>;
  if (result && typeof result === 'object' && 'error' in result && result.error) {
    throw new Error(result.error.message || 'Operazione non riuscita.');
  }
  return (result?.data ?? result) as T;
}

export async function signUp(email: string, password: string, name: string) {
  return unwrap(auth.signUp.email({ email, password, name }));
}

export async function signIn(email: string, password: string) {
  return unwrap(auth.signIn.email({ email, password }));
}

// Cambio password (Better Auth): serve la password attuale; le altre
// sessioni vengono chiuse, questa resta attiva.
export async function changePassword(currentPassword: string, newPassword: string) {
  return unwrap(
    auth.changePassword({
      currentPassword,
      newPassword,
      revokeOtherSessions: true,
    }),
  );
}

export async function signOut() {
  try {
    await auth.signOut();
  } catch {
    // Se la sessione è già scaduta lato server, per noi è comunque chiusa.
  }
}

export async function getJwt(): Promise<string | null> {
  try {
    const result = (await auth.getSession()) as AuthResult<{
      session?: { token?: string };
      user?: unknown;
    }>;
    return result?.data?.session?.token ?? null;
  } catch {
    return null;
  }
}

export async function hasSession(): Promise<boolean> {
  return (await getJwt()) !== null;
}
