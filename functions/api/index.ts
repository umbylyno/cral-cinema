// CRAL Cinema — API unica (Neon Function "api").
//
// Il frontend non accede mai direttamente al database: ogni lettura e
// scrittura passa da qui. La Function verifica il JWT di Neon Auth (JWKS,
// EdDSA) e applica le regole lato server: profilo attivo per usare il
// sistema, ruolo admin per configurazione e gestione utenti.
//
// Registrazione: l'account si crea su Neon Auth dal client, poi
// POST /activate verifica la parola chiave condivisa (confronto con lo
// SHA-256 salvato in config) e attiva il profilo. Finché il profilo non è
// attivo, ogni altra API risponde 403. Così la parola chiave non sta mai
// nel codice del sito e non servono segreti aggiuntivi nella Function.

import { createHash, timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { Pool } from 'pg';
import { attachDatabasePool } from '@neon/functions';

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
attachDatabasePool(pool);

const jwks = createRemoteJWKSet(new URL(process.env.NEON_AUTH_JWKS_URL!));
const issuer = new URL(process.env.NEON_AUTH_BASE_URL!).origin;

const ALLOWED_ORIGINS = new Set([
  'https://umbylyno.github.io',
  'http://localhost:5173',
]);

const NUMERIC_CONFIG: Record<string, { min: number; max: number }> = {
  max_unpaid_tickets: { min: 0, max: 100 },
  max_tickets_per_request: { min: 1, max: 100 },
  low_stock_threshold: { min: 0, max: 10000 },
  expiry_warning_days: { min: 0, max: 365 },
};

type Profile = {
  id: string;
  email: string;
  full_name: string;
  role: 'user' | 'admin';
  active: boolean;
  created_at: string;
};

function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') ?? '';
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    Vary: 'Origin',
  };
  if (ALLOWED_ORIGINS.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function json(request: Request, status: number, body: unknown): Response {
  return Response.json(body, { status, headers: corsHeaders(request) });
}

function error(request: Request, status: number, message: string): Response {
  return json(request, status, { error: message });
}

async function authenticate(
  request: Request,
): Promise<{ id: string; email: string; name: string } | null> {
  const auth = request.headers.get('authorization');
  if (!auth?.toLowerCase().startsWith('bearer ')) return null;
  try {
    const { payload } = await jwtVerify(auth.slice(7), jwks, { issuer });
    if (!payload.sub || typeof payload.email !== 'string') return null;
    return {
      id: payload.sub,
      email: payload.email,
      name: typeof payload.name === 'string' ? payload.name : '',
    };
  } catch {
    return null;
  }
}

// Crea il profilo alla prima chiamata autenticata (inattivo), poi lo restituisce.
async function ensureProfile(user: {
  id: string;
  email: string;
  name: string;
}): Promise<Profile> {
  const { rows } = await pool.query(
    `insert into public.profiles (id, email, full_name)
     values ($1, $2, $3)
     on conflict (id) do update set email = excluded.email
     returning id, email, full_name, role, active, created_at`,
    [user.id, user.email, user.name],
  );
  return rows[0] as Profile;
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = await request.json();
    return body && typeof body === 'object' ? body : {};
  } catch {
    return {};
  }
}

const handler = {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const method = request.method;

    if (method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    if (method === 'GET' && path === '/health') {
      return json(request, 200, { ok: true, service: 'cral-cinema-api' });
    }

    const user = await authenticate(request);
    if (!user) return error(request, 401, 'Accesso non autenticato. Effettua il login.');
    const profile = await ensureProfile(user);

    // Attivazione con parola chiave: unica API concessa ai profili inattivi
    // insieme a /me.
    if (method === 'POST' && path === '/activate') {
      if (profile.active) return json(request, 200, { profile });
      const body = await readBody(request);
      const keyword = typeof body.keyword === 'string' ? body.keyword : '';
      const { rows } = await pool.query(
        "select value from public.config where key = 'registration_keyword_hash'",
      );
      const stored = typeof rows[0]?.value === 'string' ? rows[0].value : '';
      const given = sha256Hex(keyword);
      const match =
        stored.length === given.length &&
        timingSafeEqual(Buffer.from(stored), Buffer.from(given));
      if (!match) return error(request, 403, 'Parola chiave non corretta.');
      const { rows: updated } = await pool.query(
        `update public.profiles set active = true where id = $1
         returning id, email, full_name, role, active, created_at`,
        [profile.id],
      );
      return json(request, 200, { profile: updated[0] });
    }

    if (method === 'GET' && path === '/me') {
      return json(request, 200, { profile });
    }

    if (!profile.active) {
      return error(
        request,
        403,
        'Account non ancora attivato. Inserisci la parola chiave di registrazione.',
      );
    }

    const isAdmin = profile.role === 'admin';
    const requireAdmin = () =>
      isAdmin ? null : error(request, 403, 'Operazione riservata agli amministratori.');

    if (method === 'GET' && path === '/config') {
      const denied = requireAdmin();
      if (denied) return denied;
      const { rows } = await pool.query('select key, value from public.config');
      const config: Record<string, unknown> = {};
      for (const row of rows) {
        if (row.key === 'registration_keyword_hash') {
          config.registration_keyword_set = Boolean(row.value);
        } else {
          config[row.key] = row.value;
        }
      }
      return json(request, 200, { config });
    }

    if (method === 'PUT' && path === '/config') {
      const denied = requireAdmin();
      if (denied) return denied;
      const body = await readBody(request);
      const updates: Array<[string, unknown]> = [];
      for (const [key, value] of Object.entries(body)) {
        if (key === 'registration_keyword') {
          if (typeof value !== 'string' || value.length < 6) {
            return error(request, 400, 'La parola chiave deve avere almeno 6 caratteri.');
          }
          updates.push(['registration_keyword_hash', sha256Hex(value)]);
        } else if (key in NUMERIC_CONFIG) {
          const { min, max } = NUMERIC_CONFIG[key];
          if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) {
            return error(
              request,
              400,
              `Valore non valido per ${key}: intero tra ${min} e ${max}.`,
            );
          }
          updates.push([key, value]);
        } else {
          return error(request, 400, `Parametro di configurazione sconosciuto: ${key}.`);
        }
      }
      if (updates.length === 0) return error(request, 400, 'Nessun parametro da aggiornare.');
      for (const [key, value] of updates) {
        await pool.query(
          `insert into public.config (key, value, updated_at)
           values ($1, $2::jsonb, now())
           on conflict (key) do update set value = excluded.value, updated_at = now()`,
          [key, JSON.stringify(value)],
        );
      }
      return json(request, 200, { ok: true, updated: updates.map(([k]) => k) });
    }

    if (method === 'GET' && path === '/users') {
      const denied = requireAdmin();
      if (denied) return denied;
      const { rows } = await pool.query(
        `select id, email, full_name, role, active, created_at
         from public.profiles order by created_at asc`,
      );
      return json(request, 200, { users: rows });
    }

    const userMatch = path.match(/^\/users\/([0-9a-f-]{36})\/(role|active)$/i);
    if (method === 'PUT' && userMatch) {
      const denied = requireAdmin();
      if (denied) return denied;
      const [, targetId, field] = userMatch;
      const body = await readBody(request);
      if (targetId === profile.id) {
        return error(request, 400, 'Non puoi modificare ruolo o attivazione del tuo account.');
      }
      if (field === 'role') {
        if (body.role !== 'user' && body.role !== 'admin') {
          return error(request, 400, 'Ruolo non valido: usa "user" oppure "admin".');
        }
        const { rows } = await pool.query(
          `update public.profiles set role = $2 where id = $1
           returning id, email, full_name, role, active, created_at`,
          [targetId, body.role],
        );
        if (!rows[0]) return error(request, 404, 'Utente non trovato.');
        return json(request, 200, { profile: rows[0] });
      }
      if (typeof body.active !== 'boolean') {
        return error(request, 400, 'Campo "active" non valido: serve true oppure false.');
      }
      const { rows } = await pool.query(
        `update public.profiles set active = $2 where id = $1
         returning id, email, full_name, role, active, created_at`,
        [targetId, body.active],
      );
      if (!rows[0]) return error(request, 404, 'Utente non trovato.');
      return json(request, 200, { profile: rows[0] });
    }

    return error(request, 404, 'Risorsa non trovata.');
  },
};

export default handler;
