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
//
// Fase 4: profiles.id è la chiave propria del profilo, il legame con
// Neon Auth è auth_user_id. La vendita in sede può creare un profilo
// senza login (auth_user_id NULL): quando la persona si registra con la
// stessa email, /activate aggancia quel profilo invece di crearne uno
// nuovo. Finché il profilo non è agganciato E attivo, le API restano
// chiuse: un profilo senza login non deve diventare una scorciatoia
// per saltare la parola chiave.

import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { neon } from '@neondatabase/serverless';

// Driver HTTP di Neon: puro ESM, niente moduli CommonJS nel bundle (il
// runtime delle Functions rifiuta i require dinamici di pg). Le transazioni
// multi-statement usano sql.transaction; il resto sono query singole.
const sql = neon(process.env.DATABASE_URL!);

const pool = {
  async query<T = Record<string, unknown>>(
    text: string,
    params: unknown[] = [],
  ): Promise<{ rows: T[] }> {
    const rows = (await sql.query(text, params as never[])) as T[];
    return { rows };
  },
};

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
  has_login: boolean;
};

// Profilo interno: linked = agganciato all'account Auth che sta
// chiamando; conflict = email già agganciata a un altro account Auth.
type InternalProfile = Profile & { linked: boolean; conflict: boolean };

const PROFILE_COLUMNS =
  'id, email, full_name, role, active, created_at, (auth_user_id is not null) as has_login';

// Vista pubblica del profilo: finché non è agganciato all'account che
// chiama, risulta non attivo, così il frontend mostra l'attivazione con
// parola chiave anche se l'admin ha attivato il profilo senza login.
function publicProfile(profile: InternalProfile): Profile {
  return {
    id: profile.id,
    email: profile.email,
    full_name: profile.full_name,
    role: profile.role,
    active: profile.active && profile.linked,
    created_at: profile.created_at,
    has_login: profile.has_login,
  };
}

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

// Risolve il profilo dell'account Auth che chiama:
// - agganciato (auth_user_id = sub del JWT): percorso normale;
// - stessa email, auth_user_id NULL: profilo creato dalla vendita in
//   sede, in attesa di aggancio tramite /activate con parola chiave;
// - stessa email agganciata a un altro account: conflitto, tutto chiuso
//   tranne /me e /activate (che risponde con un errore chiaro);
// - nessun profilo: lo crea inattivo, come in fase 1.
async function ensureProfile(user: {
  id: string;
  email: string;
  name: string;
}): Promise<InternalProfile> {
  const { rows: linkedRows } = await pool.query(
    `select ${PROFILE_COLUMNS} from public.profiles where auth_user_id = $1`,
    [user.id],
  );
  if (linkedRows[0]) {
    return { ...(linkedRows[0] as Profile), linked: true, conflict: false };
  }
  const { rows: emailRows } = await pool.query(
    `select ${PROFILE_COLUMNS}, auth_user_id
     from public.profiles where lower(email) = lower($1)`,
    [user.email],
  );
  if (emailRows[0]) {
    const row = emailRows[0] as Profile & { auth_user_id: string | null };
    return {
      ...row,
      linked: false,
      conflict: row.auth_user_id !== null,
    };
  }
  const { rows: inserted } = await pool.query(
    `insert into public.profiles (auth_user_id, email, full_name)
     values ($1, $2, $3)
     on conflict do nothing
     returning ${PROFILE_COLUMNS}`,
    [user.id, user.email, user.name],
  );
  if (inserted[0]) {
    return { ...(inserted[0] as Profile), linked: true, conflict: false };
  }
  // Corsa con un'altra chiamata simultanea: rileggi per auth_user_id.
  const { rows: retry } = await pool.query(
    `select ${PROFILE_COLUMNS} from public.profiles where auth_user_id = $1`,
    [user.id],
  );
  return { ...(retry[0] as Profile), linked: true, conflict: false };
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function sha256HexBytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = await request.json();
    return body && typeof body === 'object' ? body : {};
  } catch {
    return {};
  }
}


// --- Fase 2: magazzino -----------------------------------------------------
//
// I PDF dei biglietti vivono nel bucket privato "tickets" dell'Object
// Storage Neon. Le credenziali S3 sono iniettate dalla piattaforma nelle
// variabili AWS_* della Function: nessun segreto nel codice o nel frontend.
// Upload: il browser manda i PDF alla Function (multipart), che li scrive
// su storage. Niente upload diretto browser->storage, così non dipendiamo
// dalle regole CORS dell'endpoint storage e i controlli (duplicati,
// validazione) avvengono prima di scrivere qualsiasi cosa.
// Download: URL firmato temporaneo rilasciato solo dopo i controlli.

const STORAGE_BUCKET = 'tickets';
const EXTRACTOR_PROFILES = new Set(['stella-film', 'generico']);
const TICKET_STATUSES = new Set([
  'available',
  'assigned',
  'sold_in_person',
  'expired',
  'burned',
]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Client S3 minimo con firma SigV4 fatta a mano: l'AWS SDK è CommonJS e
// nel bundle ESM della Function i suoi require dinamici vengono rifiutati
// dal runtime Neon. Servono solo tre operazioni (PUT, DELETE, presign GET),
// quindi le firmiamo direttamente con node:crypto e fetch.
function s3Config() {
  return {
    endpoint: process.env.AWS_ENDPOINT_URL_S3!.replace(/\/$/, ''),
    region: process.env.AWS_REGION!,
    accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
  };
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

function signingKey(secret: string, dateStamp: string, region: string): Buffer {
  const kDate = hmac(`AWS4${secret}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, 's3');
  return hmac(kService, 'aws4_request');
}

function amzDates(now: Date): { amzDate: string; dateStamp: string } {
  const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  return { amzDate, dateStamp: amzDate.slice(0, 8) };
}

async function s3Request(
  method: 'PUT' | 'DELETE',
  key: string,
  body?: Uint8Array,
): Promise<void> {
  const { endpoint, region, accessKeyId, secretAccessKey } = s3Config();
  const url = new URL(`${endpoint}/${STORAGE_BUCKET}/${key}`);
  const { amzDate, dateStamp } = amzDates(new Date());
  const payloadHash = sha256HexBytes(body ?? new Uint8Array());
  const headers: Record<string, string> = {
    host: url.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (body) headers['content-type'] = 'application/pdf';
  const signedHeaders = Object.keys(headers).sort().join(';');
  const canonicalHeaders = Object.keys(headers)
    .sort()
    .map((h) => `${h}:${headers[h]}\n`)
    .join('');
  const canonicalRequest = [
    method,
    url.pathname,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    sha256Hex(canonicalRequest),
  ].join('\n');
  const signature = createHmac('sha256', signingKey(secretAccessKey, dateStamp, region))
    .update(stringToSign, 'utf8')
    .digest('hex');
  const response = await fetch(url, {
    method,
    headers: {
      ...headers,
      authorization:
        `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, ` +
        `SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
    body: body ? Buffer.from(body) : undefined,
  });
  if (!response.ok) {
    throw new Error(`Storage ${method} ${key}: HTTP ${response.status}`);
  }
}

function presignGetUrl(key: string, filename: string, expiresSeconds: number): string {
  const { endpoint, region, accessKeyId, secretAccessKey } = s3Config();
  const url = new URL(`${endpoint}/${STORAGE_BUCKET}/${key}`);
  const { amzDate, dateStamp } = amzDates(new Date());
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const params = new URLSearchParams({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${accessKeyId}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expiresSeconds),
    'X-Amz-SignedHeaders': 'host',
    'response-content-disposition': `attachment; filename="${filename}"`,
    'response-content-type': 'application/pdf',
  });
  const canonicalQuery = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  const canonicalRequest = [
    'GET',
    url.pathname,
    canonicalQuery,
    `host:${url.host}\n`,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    sha256Hex(canonicalRequest),
  ].join('\n');
  const signature = createHmac('sha256', signingKey(secretAccessKey, dateStamp, region))
    .update(stringToSign, 'utf8')
    .digest('hex');
  return `${url.origin}${url.pathname}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

async function putPdf(key: string, bytes: Uint8Array): Promise<void> {
  await s3Request('PUT', key, bytes);
}

async function deleteQuietly(keys: string[]): Promise<void> {
  for (const key of keys) {
    try {
      await s3Request('DELETE', key);
    } catch {
      // Pulizia best effort: un oggetto orfano nel bucket privato è
      // innocuo, non deve far fallire la risposta all'admin.
    }
  }
}

function isPdf(bytes: Uint8Array): boolean {
  return (
    bytes.length > 4 &&
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 // F
  );
}

type ChainInput = {
  name: string;
  cinemas: string;
  conditions: string;
  price_cents: number;
  extractor_profile: string;
  active: boolean;
};

function parseChainInput(
  body: Record<string, unknown>,
): ChainInput | string {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) return 'Il nome della catena è obbligatorio.';
  const price = body.price_cents;
  if (!Number.isInteger(price) || (price as number) < 0 || (price as number) > 100000) {
    return 'Prezzo non valido: centesimi interi, da 0 in su.';
  }
  const profile =
    typeof body.extractor_profile === 'string' ? body.extractor_profile : 'generico';
  if (!EXTRACTOR_PROFILES.has(profile)) {
    return `Profilo di estrazione sconosciuto: ${profile}.`;
  }
  return {
    name,
    cinemas: typeof body.cinemas === 'string' ? body.cinemas.trim() : '',
    conditions: typeof body.conditions === 'string' ? body.conditions.trim() : '',
    price_cents: price as number,
    extractor_profile: profile,
    active: body.active !== false,
  };
}

// --- Fase 3: richiesta biglietti, "da pagare", download socio ----------
//
// Assegnazione atomica in UNA sola statement SQL: blocco della riga del
// profilo (serializza le richieste dello stesso socio, così il controllo
// del limite non pagati non ha race), selezione FEFO con FOR UPDATE SKIP
// LOCKED (due soci in contemporanea non ricevono mai lo stesso biglietto),
// guardia sul conteggio (o tutti i biglietti richiesti o nessuno, mai
// assegnazioni parziali), prezzo fotografato dalla catena. Il voucher_code
// completo non viene mai restituito dalle API socio: sta solo nel PDF.

async function readNumericConfig(): Promise<Record<string, number>> {
  const { rows } = await pool.query<{ key: string; value: unknown }>(
    "select key, value from public.config where key <> 'registration_keyword_hash'",
  );
  const config: Record<string, number> = {};
  for (const row of rows) {
    if (typeof row.value === 'number') config[row.key] = row.value;
  }
  return config;
}

type AssignedTicket = {
  assignment_id: string;
  ticket_id: string;
  chain_id: string;
  chain_name: string;
  progressivo: string | null;
  pin: string | null;
  expiry_date: string | null;
  price_cents: number;
  payment_status: 'unpaid' | 'paid' | 'cancelled';
  source: 'online' | 'in_person';
  assigned_at: string;
  cancelled_at: string | null;
};

const MY_TICKETS_SQL = `
  select a.id as assignment_id, a.ticket_id, a.chain_id,
         c.name as chain_name, t.progressivo, t.pin, t.expiry_date,
         a.price_cents, a.payment_status, a.source, a.assigned_at,
         a.cancelled_at
  from public.assignments a
  join public.tickets t on t.id = a.ticket_id
  join public.chains c on c.id = a.chain_id`;

// --- Fase 4: scaduti automatici ------------------------------------------
//
// Sweep lazy: a ogni chiamata rilevante (disponibilità, giacenze,
// richiesta, vendita in sede, registro, elenco biglietti) i biglietti
// disponibili con scadenza passata diventano 'expired'. Una sola UPDATE
// economica, nessun job schedulato da mantenere; la selezione FEFO
// escludeva già gli scaduti, qui si allineano anche giacenze e conteggi.
async function sweepExpired(): Promise<void> {
  await pool.query(
    `update public.tickets set status = 'expired'
     where status = 'available'
       and expiry_date is not null
       and expiry_date < current_date`,
  );
}

// --- Fase 4: registro ------------------------------------------------------
//
// Equivalente digitale del foglio seriale -> acquirente: filtri condivisi
// tra elenco ed export CSV. Le assegnazioni annullate sono escluse di
// default (include_cancelled=1 per vederle, oppure payment_status
// esplicito). Il codice voucher non compare nelle righe normali: solo
// nell'export con include_codes=1, perché quel file diventerebbe un
// mazzo di biglietti utilizzabili.
const REGISTRY_FROM = `
  from public.assignments a
  join public.profiles p on p.id = a.user_id
  join public.tickets t on t.id = a.ticket_id
  join public.chains c on c.id = a.chain_id
  left join public.profiles sb on sb.id = a.sold_by`;

function parseRegistryFilters(
  params: URLSearchParams,
): { whereSql: string; values: unknown[] } | string {
  const where: string[] = [];
  const values: unknown[] = [];
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const chainId = params.get('chain_id') ?? '';
  const userId = params.get('user_id') ?? '';
  const q = (params.get('q') ?? '').trim();
  const paymentStatus = params.get('payment_status') ?? '';
  const source = params.get('source') ?? '';
  const includeCancelled =
    params.get('include_cancelled') === '1' ||
    params.get('include_cancelled') === 'true';

  if (from && !DATE_RE.test(from)) return 'Data iniziale non valida (AAAA-MM-GG).';
  if (to && !DATE_RE.test(to)) return 'Data finale non valida (AAAA-MM-GG).';
  if (from && to && from > to) {
    return 'Intervallo non valido: la data iniziale è dopo quella finale.';
  }
  if (chainId && !UUID_RE.test(chainId)) return 'Catena non valida.';
  if (userId && !UUID_RE.test(userId)) return 'Socio non valido.';
  if (
    paymentStatus &&
    !['unpaid', 'paid', 'cancelled'].includes(paymentStatus)
  ) {
    return 'Stato pagamento non valido.';
  }
  if (source && !['online', 'in_person'].includes(source)) {
    return 'Canale non valido.';
  }

  if (from) {
    values.push(from);
    where.push(`a.assigned_at >= $${values.length}::date`);
  }
  if (to) {
    values.push(to);
    where.push(`a.assigned_at < ($${values.length}::date + interval '1 day')`);
  }
  if (chainId) {
    values.push(chainId);
    where.push(`a.chain_id = $${values.length}`);
  }
  if (userId) {
    values.push(userId);
    where.push(`a.user_id = $${values.length}`);
  }
  if (q) {
    values.push(`%${q}%`);
    where.push(
      `(p.full_name ilike $${values.length} or p.email ilike $${values.length}` +
        ` or t.progressivo ilike $${values.length})`,
    );
  }
  if (paymentStatus) {
    values.push(paymentStatus);
    where.push(`a.payment_status = $${values.length}`);
  } else if (!includeCancelled) {
    where.push(`a.payment_status <> 'cancelled'`);
  }
  if (source) {
    values.push(source);
    where.push(`a.source = $${values.length}`);
  }
  return {
    whereSql: where.length ? `where ${where.join(' and ')}` : '',
    values,
  };
}

// CSV per Excel italiano: separatore punto e virgola, decimali con la
// virgola, BOM UTF-8 e righe CRLF, intestazioni in italiano.
function csvField(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  return /[";\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function formatCsvDateTime(value: unknown): string {
  if (!value) return '';
  const date = new Date(value as string);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('it-IT', {
    timeZone: 'Europe/Rome',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(date)
    .replace(',', '');
}

function formatCsvDate(value: unknown): string {
  if (!value) return '';
  const text =
    value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : text;
}

function buildRegistryCsv(
  rows: Array<Record<string, unknown>>,
  includeCodes: boolean,
): string {
  const header = [
    'Data',
    'Socio',
    'Email',
    'Catena',
    'Progressivo',
    'Scadenza biglietto',
    'Prezzo (euro)',
    'Stato pagamento',
    'Canale',
    'Registrato da',
    'Annullata',
    ...(includeCodes ? ['Codice voucher'] : []),
  ];
  const paymentLabel: Record<string, string> = {
    paid: 'Pagato',
    unpaid: 'Da pagare',
    cancelled: 'Annullata',
  };
  const lines = [header.map(csvField).join(';')];
  for (const row of rows) {
    const fields = [
      formatCsvDateTime(row.assigned_at),
      row.full_name,
      row.email,
      row.chain_name,
      row.progressivo,
      formatCsvDate(row.expiry_date),
      ((row.price_cents as number) / 100).toFixed(2).replace('.', ','),
      paymentLabel[row.payment_status as string] ?? row.payment_status,
      row.source === 'in_person' ? 'In sede' : 'Online',
      row.sold_by_name,
      row.cancelled_at ? 'Sì' : 'No',
      ...(includeCodes ? [row.voucher_code] : []),
    ];
    lines.push(fields.map(csvField).join(';'));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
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

    // Attivazione con parola chiave: unica API concessa ai profili non
    // attivi (o non ancora agganciati) insieme a /me. Con la parola chiave
    // corretta, un profilo creato dalla vendita in sede con la stessa
    // email viene agganciato a questo account: nome già presente
    // conservato, storico e biglietti restano suoi.
    if (method === 'POST' && path === '/activate') {
      if (profile.linked && profile.active) {
        return json(request, 200, { profile: publicProfile(profile) });
      }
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
      if (profile.conflict) {
        return error(
          request,
          409,
          'Questa email è già associata a un altro account: contatta ' +
            'l’amministratore del CRAL per risolvere la situazione.',
        );
      }
      const { rows: updated } = await pool.query(
        `update public.profiles
         set active = true,
             auth_user_id = $2,
             full_name = case when full_name = '' then $3 else full_name end
         where id = $1 and (auth_user_id is null or auth_user_id = $2)
         returning ${PROFILE_COLUMNS}`,
        [profile.id, user.id, user.name],
      );
      if (!updated[0]) {
        return error(
          request,
          409,
          'Profilo già associato a un altro account: contatta ' +
            'l’amministratore del CRAL.',
        );
      }
      return json(request, 200, {
        profile: publicProfile({
          ...(updated[0] as Profile),
          linked: true,
          conflict: false,
        }),
      });
    }

    if (method === 'GET' && path === '/me') {
      return json(request, 200, { profile: publicProfile(profile) });
    }

    if (!profile.linked || !profile.active) {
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
      const { rows } = await pool.query<{ key: string; value: unknown }>(
        'select key, value from public.config',
      );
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
        `select ${PROFILE_COLUMNS}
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
           returning ${PROFILE_COLUMNS}`,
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
         returning ${PROFILE_COLUMNS}`,
        [targetId, body.active],
      );
      if (!rows[0]) return error(request, 404, 'Utente non trovato.');
      return json(request, 200, { profile: rows[0] });
    }


    // --- Fase 2: disponibilità per i soci --------------------------------
    if (method === 'GET' && path === '/availability') {
      await sweepExpired();
      const { rows } = await pool.query(
        `select c.id, c.name, c.cinemas, c.conditions, c.price_cents,
                count(t.id) filter (where t.status = 'available')::int as available,
                min(t.expiry_date) filter (where t.status = 'available') as nearest_expiry
         from public.chains c
         left join public.tickets t on t.chain_id = c.id
         where c.active
         group by c.id
         order by c.name asc`,
      );
      const config = await readNumericConfig();
      const { rows: unpaidRows } = await pool.query(
        `select count(*)::int as n from public.assignments
         where user_id = $1 and payment_status = 'unpaid'`,
        [profile.id],
      );
      return json(request, 200, {
        chains: rows,
        limits: {
          max_unpaid_tickets: config.max_unpaid_tickets ?? 4,
          max_tickets_per_request: config.max_tickets_per_request ?? 10,
          expiry_warning_days: config.expiry_warning_days ?? 30,
          my_unpaid_count: unpaidRows[0]?.n ?? 0,
        },
      });
    }

    // --- Fase 2: catene (admin) -------------------------------------------
    if (method === 'GET' && path === '/admin/chains') {
      const denied = requireAdmin();
      if (denied) return denied;
      const { rows } = await pool.query(
        `select c.*,
                count(t.id) filter (where t.status = 'available')::int as available,
                count(t.id)::int as total
         from public.chains c
         left join public.tickets t on t.chain_id = c.id
         group by c.id
         order by c.name asc`,
      );
      return json(request, 200, { chains: rows });
    }

    if (method === 'POST' && path === '/admin/chains') {
      const denied = requireAdmin();
      if (denied) return denied;
      const input = parseChainInput(await readBody(request));
      if (typeof input === 'string') return error(request, 400, input);
      const { rows } = await pool.query(
        `insert into public.chains (name, cinemas, conditions, price_cents, extractor_profile, active)
         values ($1, $2, $3, $4, $5, $6) returning *`,
        [input.name, input.cinemas, input.conditions, input.price_cents, input.extractor_profile, input.active],
      );
      return json(request, 201, { chain: rows[0] });
    }

    const chainMatch = path.match(/^\/admin\/chains\/([0-9a-f-]{36})$/i);
    if (method === 'PUT' && chainMatch) {
      const denied = requireAdmin();
      if (denied) return denied;
      const input = parseChainInput(await readBody(request));
      if (typeof input === 'string') return error(request, 400, input);
      const { rows } = await pool.query(
        `update public.chains
         set name = $2, cinemas = $3, conditions = $4, price_cents = $5,
             extractor_profile = $6, active = $7, updated_at = now()
         where id = $1 returning *`,
        [chainMatch[1], input.name, input.cinemas, input.conditions, input.price_cents, input.extractor_profile, input.active],
      );
      if (!rows[0]) return error(request, 404, 'Catena non trovata.');
      return json(request, 200, { chain: rows[0] });
    }

    // --- Fase 2: controllo duplicati per l'anteprima ----------------------
    if (method === 'POST' && path === '/admin/batches/check-codes') {
      const denied = requireAdmin();
      if (denied) return denied;
      const body = await readBody(request);
      const codes = Array.isArray(body.codes)
        ? body.codes.filter((c): c is string => typeof c === 'string' && c.length > 0)
        : [];
      if (codes.length === 0 || codes.length > 500) {
        return error(request, 400, 'Elenco codici non valido (da 1 a 500).');
      }
      const { rows } = await pool.query(
        'select voucher_code from public.tickets where voucher_code = any($1)',
        [codes],
      );
      return json(request, 200, { existing: rows.map((r) => r.voucher_code) });
    }

    // --- Fase 2: caricamento lotto (multipart) ----------------------------
    // Campi: metadata (JSON), original (PDF del lotto), ticket_pdf ripetuto
    // una volta per biglietto, nello stesso ordine di metadata.tickets.
    if (method === 'POST' && path === '/admin/batches') {
      const denied = requireAdmin();
      if (denied) return denied;
      let form: FormData;
      try {
        form = await request.formData();
      } catch {
        return error(request, 400, 'Richiesta non valida: atteso multipart/form-data.');
      }
      let metadata: Record<string, unknown>;
      try {
        metadata = JSON.parse(String(form.get('metadata') ?? ''));
      } catch {
        return error(request, 400, 'Metadati del lotto non validi.');
      }
      const chainId = typeof metadata.chain_id === 'string' ? metadata.chain_id : '';
      if (!UUID_RE.test(chainId)) return error(request, 400, 'Catena non valida.');
      const { rows: chainRows } = await pool.query(
        'select id from public.chains where id = $1',
        [chainId],
      );
      if (!chainRows[0]) return error(request, 404, 'Catena non trovata.');

      const ticketInputs = Array.isArray(metadata.tickets) ? metadata.tickets : [];
      if (ticketInputs.length === 0 || ticketInputs.length > 200) {
        return error(request, 400, 'Numero di biglietti non valido (da 1 a 200).');
      }
      type TicketInput = {
        page_number: number;
        voucher_code: string;
        progressivo: string | null;
        pin: string | null;
        expiry_date: string | null;
      };
      const tickets: TicketInput[] = [];
      const seen = new Set<string>();
      for (const raw of ticketInputs) {
        const t = (raw ?? {}) as Record<string, unknown>;
        const code = typeof t.voucher_code === 'string' ? t.voucher_code.trim() : '';
        if (!code) return error(request, 400, 'Un biglietto è senza codice voucher.');
        if (seen.has(code)) {
          return error(request, 400, 'Codice voucher duplicato dentro il lotto.');
        }
        seen.add(code);
        const expiry =
          typeof t.expiry_date === 'string' && DATE_RE.test(t.expiry_date)
            ? t.expiry_date
            : null;
        tickets.push({
          page_number: Number.isInteger(t.page_number) ? (t.page_number as number) : tickets.length + 1,
          voucher_code: code,
          progressivo:
            typeof t.progressivo === 'string' && t.progressivo.trim()
              ? t.progressivo.trim()
              : null,
          pin: typeof t.pin === 'string' && t.pin.trim() ? t.pin.trim() : null,
          expiry_date: expiry,
        });
      }

      const originalFile = form.get('original');
      const ticketFiles = form.getAll('ticket_pdf');
      if (!(originalFile instanceof File) || ticketFiles.length !== tickets.length) {
        return error(
          request,
          400,
          'File PDF mancanti: serve l\'originale e un PDF per biglietto.',
        );
      }
      const originalBytes = new Uint8Array(await originalFile.arrayBuffer());
      const ticketBytes: Uint8Array[] = [];
      let totalSize = originalBytes.length;
      for (const file of ticketFiles) {
        if (!(file instanceof File)) return error(request, 400, 'File biglietto non valido.');
        const bytes = new Uint8Array(await file.arrayBuffer());
        totalSize += bytes.length;
        ticketBytes.push(bytes);
      }
      if (totalSize > 25 * 1024 * 1024) {
        return error(request, 400, 'Lotto troppo grande: massimo 25 MB complessivi.');
      }
      if (!isPdf(originalBytes) || ticketBytes.some((b) => !isPdf(b))) {
        return error(request, 400, 'Uno dei file caricati non è un PDF.');
      }

      // Anti-duplicato prima di scrivere qualsiasi cosa.
      const { rows: existing } = await pool.query(
        'select voucher_code from public.tickets where voucher_code = any($1)',
        [tickets.map((t) => t.voucher_code)],
      );
      if (existing.length > 0) {
        return json(request, 409, {
          error: 'Alcuni codici sono già a magazzino: lotto non caricato.',
          conflicts: existing.map((r) => r.voucher_code),
        });
      }

      const batchId = randomUUID();
      const ticketIds = tickets.map(() => randomUUID());
      const originalKey = `batches/${batchId}/original.pdf`;
      const ticketKeys = ticketIds.map((id) => `tickets/${id}.pdf`);
      const uploadedKeys: string[] = [];
      try {
        await putPdf(originalKey, originalBytes);
        uploadedKeys.push(originalKey);
        for (let i = 0; i < tickets.length; i++) {
          await putPdf(ticketKeys[i], ticketBytes[i]);
          uploadedKeys.push(ticketKeys[i]);
        }
      } catch {
        await deleteQuietly(uploadedKeys);
        return error(request, 502, 'Scrittura dei PDF su storage non riuscita. Riprova.');
      }

      const expiryDates = tickets
        .map((t) => t.expiry_date)
        .filter((d): d is string => Boolean(d))
        .sort();
      try {
        const results = await sql.transaction([
          sql.query(
            `insert into public.batches
               (id, chain_id, uploaded_by, original_filename, page_count, expiry_date, original_storage_key)
             values ($1, $2, $3, $4, $5, $6, $7) returning *`,
            [
              batchId,
              chainId,
              profile.id,
              typeof metadata.original_filename === 'string'
                ? metadata.original_filename.slice(0, 255)
                : '',
              tickets.length,
              expiryDates[0] ?? null,
              originalKey,
            ],
          ),
          ...tickets.map((ticket, i) =>
            sql.query(
              `insert into public.tickets
                 (id, batch_id, chain_id, page_number, voucher_code, progressivo, pin, expiry_date, storage_key)
               values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
              [
                ticketIds[i],
                batchId,
                chainId,
                ticket.page_number,
                ticket.voucher_code,
                ticket.progressivo,
                ticket.pin,
                ticket.expiry_date,
                ticketKeys[i],
              ],
            ),
          ),
        ]);
        const batchRows = results[0] as unknown as Record<string, unknown>[];
        return json(request, 201, { batch: batchRows[0], tickets: tickets.length });
      } catch (err) {
        await deleteQuietly(uploadedKeys);
        const code = (err as { code?: string }).code;
        if (code === '23505') {
          return error(
            request,
            409,
            'Un codice voucher è già a magazzino: lotto non caricato.',
          );
        }
        return error(request, 500, 'Caricamento del lotto non riuscito.');
      }
    }

    // --- Fase 2: cruscotto giacenze (admin) -------------------------------
    if (method === 'GET' && path === '/admin/stock') {
      const denied = requireAdmin();
      if (denied) return denied;
      await sweepExpired();
      const { rows: configRows } = await pool.query(
        "select value from public.config where key = 'expiry_warning_days'",
      );
      const warningDays =
        typeof configRows[0]?.value === 'number' ? configRows[0].value : 30;
      const { rows: chains } = await pool.query(
        `select c.id, c.name, c.active, c.price_cents,
                count(t.id) filter (where t.status = 'available')::int as available,
                count(t.id) filter (where t.status = 'assigned')::int as assigned,
                count(t.id) filter (where t.status = 'sold_in_person')::int as sold_in_person,
                count(t.id) filter (where t.status = 'expired')::int as expired,
                (count(t.id) filter (where t.status = 'expired') * c.price_cents)::int
                  as expired_value_cents,
                count(t.id) filter (where t.status = 'burned')::int as burned,
                min(t.expiry_date) filter (where t.status = 'available') as nearest_expiry,
                count(t.id) filter (
                  where t.status = 'available'
                    and t.expiry_date is not null
                    and t.expiry_date <= current_date + $1::int
                )::int as expiring_soon
         from public.chains c
         left join public.tickets t on t.chain_id = c.id
         group by c.id
         order by c.name asc`,
        [warningDays],
      );
      const { rows: batches } = await pool.query(
        `select b.id, b.chain_id, c.name as chain_name, b.original_filename,
                b.page_count, b.expiry_date, b.status, b.created_at,
                count(t.id) filter (where t.status = 'available')::int as available,
                count(t.id)::int as total
         from public.batches b
         join public.chains c on c.id = b.chain_id
         left join public.tickets t on t.batch_id = b.id
         group by b.id, c.name
         order by b.created_at desc
         limit 20`,
      );
      return json(request, 200, { chains, batches, expiry_warning_days: warningDays });
    }

    // --- Fase 2: elenco biglietti (admin, ordine FEFO) --------------------
    if (method === 'GET' && path === '/admin/tickets') {
      const denied = requireAdmin();
      if (denied) return denied;
      await sweepExpired();
      const params = url.searchParams;
      const chainId = params.get('chain_id') ?? '';
      const status = params.get('status') ?? '';
      const q = (params.get('q') ?? '').trim();
      const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);
      const pageSize = Math.min(
        100,
        Math.max(1, Number.parseInt(params.get('page_size') ?? '50', 10) || 50),
      );
      if (chainId && !UUID_RE.test(chainId)) {
        return error(request, 400, 'Catena non valida.');
      }
      if (status && !TICKET_STATUSES.has(status)) {
        return error(request, 400, 'Stato biglietto non valido.');
      }
      const where: string[] = [];
      const values: unknown[] = [];
      if (chainId) {
        values.push(chainId);
        where.push(`t.chain_id = $${values.length}`);
      }
      if (status) {
        values.push(status);
        where.push(`t.status = $${values.length}`);
      }
      if (q) {
        values.push(`%${q}%`);
        where.push(
          `(t.voucher_code ilike $${values.length} or t.progressivo ilike $${values.length})`,
        );
      }
      const whereSql = where.length ? `where ${where.join(' and ')}` : '';
      const { rows: countRows } = await pool.query(
        `select count(*)::int as total from public.tickets t ${whereSql}`,
        values,
      );
      const { rows } = await pool.query(
        `select t.id, t.batch_id, t.chain_id, c.name as chain_name, t.page_number,
                t.voucher_code, t.progressivo, t.pin, t.expiry_date, t.status,
                t.created_at
         from public.tickets t
         join public.chains c on c.id = t.chain_id
         ${whereSql}
         order by t.expiry_date asc nulls last, t.created_at asc, t.page_number asc
         limit $${values.length + 1} offset $${values.length + 2}`,
        [...values, pageSize, (page - 1) * pageSize],
      );
      return json(request, 200, {
        tickets: rows,
        total: countRows[0].total,
        page,
        page_size: pageSize,
      });
    }

    // --- Fase 2: download PDF singolo (admin, URL firmato) ----------------
    const ticketPdfMatch = path.match(/^\/admin\/tickets\/([0-9a-f-]{36})\/pdf$/i);
    if (method === 'GET' && ticketPdfMatch) {
      const denied = requireAdmin();
      if (denied) return denied;
      const { rows } = await pool.query<{
        storage_key: string | null;
        progressivo: string | null;
      }>(
        'select storage_key, progressivo from public.tickets where id = $1',
        [ticketPdfMatch[1]],
      );
      if (!rows[0]?.storage_key) return error(request, 404, 'Biglietto non trovato.');
      const filename = rows[0].progressivo
        ? `biglietto-${rows[0].progressivo}.pdf`
        : 'biglietto.pdf';
      const downloadUrl = presignGetUrl(rows[0].storage_key, filename, 300);
      return json(request, 200, { url: downloadUrl, expires_in_seconds: 300 });
    }

    // --- Fase 2: annullamento lotto (admin) -------------------------------
    const annulMatch = path.match(/^\/admin\/batches\/([0-9a-f-]{36})\/annul$/i);
    if (method === 'POST' && annulMatch) {
      const denied = requireAdmin();
      if (denied) return denied;
      // Una sola statement atomica: brucia i disponibili e annulla il
      // lotto solo se è attivo e senza biglietti assegnati/venduti.
      const { rows } = await pool.query<{
        batch_status: string | null;
        used: number;
        burned: number;
        annulled: boolean;
      }>(
        `with b as (select id, status from public.batches where id = $1),
         used as (
           select count(*)::int as n from public.tickets
           where batch_id = $1 and status in ('assigned', 'sold_in_person')
         ),
         burned as (
           update public.tickets set status = 'burned'
           where batch_id = $1 and status = 'available'
             and exists (select 1 from b where status = 'active')
             and (select n from used) = 0
           returning id
         ),
         upd as (
           update public.batches set status = 'annulled'
           where id = $1 and status = 'active' and (select n from used) = 0
           returning id
         )
         select (select status from b) as batch_status,
                (select n from used) as used,
                (select count(*)::int from burned) as burned,
                exists (select 1 from upd) as annulled`,
        [annulMatch[1]],
      );
      const result = rows[0];
      if (!result?.batch_status) return error(request, 404, 'Lotto non trovato.');
      if (result.batch_status === 'annulled') {
        return error(request, 409, 'Lotto già annullato.');
      }
      if (result.used > 0) {
        return error(
          request,
          409,
          'Il lotto ha biglietti già assegnati o venduti: non può essere annullato.',
        );
      }
      return json(request, 200, { ok: true, burned: result.burned });
    }

    // --- Fase 3: richiesta biglietti (socio) ------------------------------
    if (method === 'POST' && path === '/requests') {
      await sweepExpired();
      const body = await readBody(request);
      const chainId = typeof body.chain_id === 'string' ? body.chain_id : '';
      const quantity = body.quantity;
      if (!UUID_RE.test(chainId)) return error(request, 400, 'Catena non valida.');
      if (!Number.isInteger(quantity) || (quantity as number) < 1 || (quantity as number) > 1000) {
        return error(request, 400, 'Quantità non valida: indica quanti biglietti vuoi.');
      }
      const qty = quantity as number;
      const { rows } = await pool.query(
        `with cfg as (
           select
             coalesce((select (value #>> '{}')::int from public.config
                       where key = 'max_unpaid_tickets'), 4) as max_unpaid,
             coalesce((select (value #>> '{}')::int from public.config
                       where key = 'max_tickets_per_request'), 10) as max_per_request
         ),
         chain as (
           select id, name, price_cents, active
           from public.chains where id = $1 for share
         ),
         prof as (
           select id from public.profiles where id = $2 for update
         ),
         unpaid as (
           select count(*)::int as n
           from public.assignments a cross join prof
           where a.user_id = $2 and a.payment_status = 'unpaid'
         ),
         picked as (
           select t.id, t.progressivo, t.pin, t.expiry_date, t.created_at, t.page_number
           from public.tickets t
           cross join cfg cross join chain cross join unpaid
           where t.chain_id = $1
             and t.status = 'available'
             and (t.expiry_date is null or t.expiry_date >= current_date)
             and chain.active
             and $3::int <= cfg.max_per_request
             and unpaid.n + $3::int <= cfg.max_unpaid
           order by t.expiry_date asc nulls last, t.created_at asc, t.page_number asc
           limit $3::int
           for update of t skip locked
         ),
         guard as (select count(*)::int as n from picked),
         upd as (
           update public.tickets t set status = 'assigned'
           from picked p
           where t.id = p.id and (select n from guard) = $3::int
           returning t.id
         ),
         ins as (
           insert into public.assignments (ticket_id, user_id, chain_id, price_cents)
           select upd.id, $2::uuid, $1::uuid, (select price_cents from chain)
           from upd
           returning id, ticket_id, price_cents, assigned_at
         )
         select
           (select name from chain) as chain_name,
           (select active from chain) as chain_active,
           (select max_unpaid from cfg) as max_unpaid,
           (select max_per_request from cfg) as max_per_request,
           (select n from unpaid) as unpaid_count,
           (select count(*)::int from public.tickets
            where chain_id = $1 and status = 'available'
              and (expiry_date is null or expiry_date >= current_date)) as available_count,
           coalesce((
             select jsonb_agg(
               jsonb_build_object(
                 'assignment_id', ins.id,
                 'ticket_id', ins.ticket_id,
                 'chain_id', $1::uuid,
                 'chain_name', (select name from chain),
                 'progressivo', p.progressivo,
                 'pin', p.pin,
                 'expiry_date', p.expiry_date,
                 'price_cents', ins.price_cents,
                 'payment_status', 'unpaid',
                 'source', 'online',
                 'assigned_at', ins.assigned_at,
                 'cancelled_at', null
               )
               order by p.expiry_date asc nulls last, p.created_at asc, p.page_number asc
             )
             from ins join picked p on p.id = ins.ticket_id
           ), '[]'::jsonb) as assigned`,
        [chainId, profile.id, qty],
      );
      const result = rows[0] as {
        chain_name: string | null;
        chain_active: boolean | null;
        max_unpaid: number;
        max_per_request: number;
        unpaid_count: number;
        available_count: number;
        assigned: AssignedTicket[];
      };
      if (!result.chain_name) return error(request, 404, 'Catena non trovata.');
      if (!result.chain_active) {
        return error(request, 409, 'Questa catena non è al momento disponibile.');
      }
      if (qty > result.max_per_request) {
        return error(
          request,
          400,
          `Puoi richiedere al massimo ${result.max_per_request} biglietti per volta.`,
        );
      }
      if (result.unpaid_count + qty > result.max_unpaid) {
        const remaining = Math.max(0, result.max_unpaid - result.unpaid_count);
        return error(
          request,
          409,
          remaining > 0
            ? `Hai già ${result.unpaid_count} biglietti da pagare: con il limite di ` +
                `${result.max_unpaid} puoi richiederne ancora ${remaining}. ` +
                'Paga i biglietti in sospeso in sede per sbloccare nuove richieste.'
            : `Hai già ${result.unpaid_count} biglietti da pagare, il massimo consentito ` +
                `è ${result.max_unpaid}: paga i biglietti in sospeso in sede per ` +
                'poterne richiedere altri.',
        );
      }
      if (result.assigned.length < qty) {
        return error(
          request,
          409,
          result.available_count < qty
            ? `Biglietti disponibili insufficienti per questa catena: ne restano ${result.available_count}.`
            : 'Disponibilità insufficiente in questo momento: riprova tra poco o riduci la quantità.',
        );
      }
      return json(request, 201, {
        tickets: result.assigned,
        total_cents: result.assigned.reduce((sum, t) => sum + t.price_cents, 0),
      });
    }

    // --- Fase 3: i miei biglietti (socio) ---------------------------------
    if (method === 'GET' && path === '/my/tickets') {
      const { rows } = await pool.query(
        `${MY_TICKETS_SQL}
         where a.user_id = $1
         order by a.assigned_at desc, t.expiry_date asc nulls last`,
        [profile.id],
      );
      const config = await readNumericConfig();
      const tickets = rows as AssignedTicket[];
      return json(request, 200, {
        tickets,
        unpaid_count: tickets.filter((t) => t.payment_status === 'unpaid').length,
        unpaid_total_cents: tickets
          .filter((t) => t.payment_status === 'unpaid')
          .reduce((sum, t) => sum + t.price_cents, 0),
        expiry_warning_days: config.expiry_warning_days ?? 30,
      });
    }

    const myPdfMatch = path.match(/^\/my\/tickets\/([0-9a-f-]{36})\/pdf$/i);
    if (method === 'GET' && myPdfMatch) {
      const { rows } = await pool.query<{
        storage_key: string | null;
        progressivo: string | null;
      }>(
        `select t.storage_key, t.progressivo
         from public.assignments a
         join public.tickets t on t.id = a.ticket_id
         where a.ticket_id = $1 and a.user_id = $2
           and a.payment_status <> 'cancelled'`,
        [myPdfMatch[1], profile.id],
      );
      // 404 anche se il biglietto esiste ma è di un altro socio: non
      // riveliamo l'esistenza di biglietti altrui.
      if (!rows[0]?.storage_key) return error(request, 404, 'Biglietto non trovato.');
      const filename = rows[0].progressivo
        ? `biglietto-${rows[0].progressivo}.pdf`
        : 'biglietto.pdf';
      const downloadUrl = presignGetUrl(rows[0].storage_key, filename, 300);
      return json(request, 200, { url: downloadUrl, expires_in_seconds: 300 });
    }

    // --- Fase 3: da pagare (admin) ----------------------------------------
    if (method === 'GET' && path === '/admin/unpaid') {
      const denied = requireAdmin();
      if (denied) return denied;
      const { rows: users } = await pool.query(
        `select p.id as user_id, p.full_name, p.email,
                count(a.id)::int as tickets_count,
                sum(a.price_cents)::int as total_cents,
                min(a.assigned_at) as oldest_assigned_at
         from public.assignments a
         join public.profiles p on p.id = a.user_id
         where a.payment_status = 'unpaid'
         group by p.id, p.full_name, p.email
         order by min(a.assigned_at) asc`,
      );
      const { rows: assignments } = await pool.query(
        `select a.id as assignment_id, a.user_id, p.full_name, p.email,
                a.chain_id, c.name as chain_name, t.progressivo, t.expiry_date,
                a.price_cents, a.assigned_at
         from public.assignments a
         join public.profiles p on p.id = a.user_id
         join public.tickets t on t.id = a.ticket_id
         join public.chains c on c.id = a.chain_id
         where a.payment_status = 'unpaid'
         order by a.assigned_at asc`,
      );
      return json(request, 200, { users, assignments });
    }

    const markPaidMatch = path.match(
      /^\/admin\/assignments\/([0-9a-f-]{36})\/mark-paid$/i,
    );
    if (method === 'POST' && markPaidMatch) {
      const denied = requireAdmin();
      if (denied) return denied;
      const { rows } = await pool.query(
        `update public.assignments
         set payment_status = 'paid', paid_at = now(), paid_marked_by = $2
         where id = $1 and payment_status = 'unpaid'
         returning id, payment_status, paid_at`,
        [markPaidMatch[1], profile.id],
      );
      if (rows[0]) {
        return json(request, 200, { ok: true, already_paid: false, assignment: rows[0] });
      }
      const { rows: existing } = await pool.query(
        'select id, payment_status, paid_at from public.assignments where id = $1',
        [markPaidMatch[1]],
      );
      if (!existing[0]) return error(request, 404, 'Assegnazione non trovata.');
      if (existing[0].payment_status === 'cancelled') {
        return error(request, 409, 'Assegnazione annullata: non può essere segnata come pagata.');
      }
      // Idempotente: già pagato, nessuna modifica.
      return json(request, 200, { ok: true, already_paid: true, assignment: existing[0] });
    }

    const markAllPaidMatch = path.match(
      /^\/admin\/users\/([0-9a-f-]{36})\/mark-all-paid$/i,
    );
    if (method === 'POST' && markAllPaidMatch) {
      const denied = requireAdmin();
      if (denied) return denied;
      const { rows: userRows } = await pool.query(
        'select id from public.profiles where id = $1',
        [markAllPaidMatch[1]],
      );
      if (!userRows[0]) return error(request, 404, 'Utente non trovato.');
      const { rows } = await pool.query(
        `update public.assignments
         set payment_status = 'paid', paid_at = now(), paid_marked_by = $2
         where user_id = $1 and payment_status = 'unpaid'
         returning price_cents`,
        [markAllPaidMatch[1], profile.id],
      );
      return json(request, 200, {
        ok: true,
        marked: rows.length,
        total_cents: rows.reduce(
          (sum: number, r: { price_cents: number }) => sum + r.price_cents,
          0,
        ),
      });
    }

    // --- Fase 4: ricerca profili per la vendita in sede (admin) -----------
    if (method === 'GET' && path === '/admin/users/search') {
      const denied = requireAdmin();
      if (denied) return denied;
      const q = (url.searchParams.get('q') ?? '').trim();
      const { rows } = await pool.query(
        `select ${PROFILE_COLUMNS}
         from public.profiles
         where $1 = '' or full_name ilike '%' || $1 || '%'
            or email ilike '%' || $1 || '%'
         order by full_name asc, email asc
         limit 20`,
        [q],
      );
      return json(request, 200, { users: rows });
    }

    // --- Fase 4: vendita in sede (admin) ----------------------------------
    // Stessa assegnazione atomica FEFO della richiesta online, ma senza
    // limite ai non pagati: l'admin è presente e decide lui. Se sceglie
    // "da pagare", quei biglietti contano poi nel limite per le richieste
    // online del socio. Il profilo può essere esistente (profile_id) o
    // nuovo senza login (full_name + email): se l'email esiste già, il
    // profilo viene riusato, mai duplicato.
    if (method === 'POST' && path === '/admin/in-person-sale') {
      const denied = requireAdmin();
      if (denied) return denied;
      await sweepExpired();
      const body = await readBody(request);
      const chainId = typeof body.chain_id === 'string' ? body.chain_id : '';
      const quantity = body.quantity;
      const payment = body.payment;
      if (!UUID_RE.test(chainId)) return error(request, 400, 'Catena non valida.');
      if (
        !Number.isInteger(quantity) ||
        (quantity as number) < 1 ||
        (quantity as number) > 100
      ) {
        return error(request, 400, 'Quantità non valida: da 1 a 100 biglietti.');
      }
      if (payment !== 'paid' && payment !== 'unpaid') {
        return error(request, 400, 'Pagamento non valido: "paid" oppure "unpaid".');
      }
      const qty = quantity as number;

      let target: Profile | null = null;
      let profileCreated = false;
      const profileId = typeof body.profile_id === 'string' ? body.profile_id : '';
      if (profileId) {
        if (!UUID_RE.test(profileId)) return error(request, 400, 'Profilo non valido.');
        const { rows } = await pool.query(
          `select ${PROFILE_COLUMNS} from public.profiles where id = $1`,
          [profileId],
        );
        if (!rows[0]) return error(request, 404, 'Profilo non trovato.');
        target = rows[0] as Profile;
      } else {
        const fullName =
          typeof body.full_name === 'string' ? body.full_name.trim() : '';
        const email =
          typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        if (!fullName) return error(request, 400, 'Il nome del socio è obbligatorio.');
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return error(request, 400, 'Email non valida.');
        }
        const { rows: inserted } = await pool.query(
          `insert into public.profiles (email, full_name)
           select $1, $2
           where not exists (
             select 1 from public.profiles where lower(email) = $1
           )
           on conflict (email) do nothing
           returning ${PROFILE_COLUMNS}`,
          [email, fullName],
        );
        if (inserted[0]) {
          target = inserted[0] as Profile;
          profileCreated = true;
        } else {
          const { rows: existing } = await pool.query(
            `select ${PROFILE_COLUMNS} from public.profiles
             where lower(email) = $1`,
            [email],
          );
          if (!existing[0]) {
            return error(request, 409, 'Profilo non creato: riprova.');
          }
          target = existing[0] as Profile;
        }
      }

      const { rows } = await pool.query(
        `with chain as (
           select id, name, price_cents, active
           from public.chains where id = $1 for share
         ),
         prof as (
           select id from public.profiles where id = $2 for update
         ),
         picked as (
           select t.id, t.progressivo, t.pin, t.expiry_date, t.created_at, t.page_number
           from public.tickets t
           cross join chain cross join prof
           where t.chain_id = $1
             and t.status = 'available'
             and (t.expiry_date is null or t.expiry_date >= current_date)
             and chain.active
           order by t.expiry_date asc nulls last, t.created_at asc, t.page_number asc
           limit $3::int
           for update of t skip locked
         ),
         guard as (select count(*)::int as n from picked),
         upd as (
           update public.tickets t set status = 'sold_in_person'
           from picked p
           where t.id = p.id and (select n from guard) = $3::int
           returning t.id
         ),
         ins as (
           insert into public.assignments
             (ticket_id, user_id, chain_id, price_cents, payment_status,
              paid_at, paid_marked_by, source, sold_by)
           select upd.id, $2::uuid, $1::uuid, (select price_cents from chain),
                  $4::text,
                  case when $4::text = 'paid' then now() end,
                  case when $4::text = 'paid' then $5::uuid end,
                  'in_person', $5::uuid
           from upd
           returning id, ticket_id, price_cents, assigned_at
         )
         select
           (select name from chain) as chain_name,
           (select active from chain) as chain_active,
           (select count(*)::int from public.tickets
            where chain_id = $1 and status = 'available'
              and (expiry_date is null or expiry_date >= current_date))
             as available_count,
           coalesce((
             select jsonb_agg(
               jsonb_build_object(
                 'assignment_id', ins.id,
                 'ticket_id', ins.ticket_id,
                 'chain_id', $1::uuid,
                 'chain_name', (select name from chain),
                 'progressivo', p.progressivo,
                 'pin', p.pin,
                 'expiry_date', p.expiry_date,
                 'price_cents', ins.price_cents,
                 'payment_status', $4::text,
                 'source', 'in_person',
                 'assigned_at', ins.assigned_at,
                 'cancelled_at', null
               )
               order by p.expiry_date asc nulls last, p.created_at asc, p.page_number asc
             )
             from ins join picked p on p.id = ins.ticket_id
           ), '[]'::jsonb) as assigned`,
        [chainId, target.id, qty, payment, profile.id],
      );
      const result = rows[0] as {
        chain_name: string | null;
        chain_active: boolean | null;
        available_count: number;
        assigned: AssignedTicket[];
      };
      if (!result.chain_name) return error(request, 404, 'Catena non trovata.');
      if (!result.chain_active) {
        return error(request, 409, 'Questa catena non è al momento disponibile.');
      }
      if (result.assigned.length < qty) {
        return error(
          request,
          409,
          result.available_count < qty
            ? `Biglietti disponibili insufficienti per questa catena: ne restano ${result.available_count}.`
            : 'Disponibilità insufficiente in questo momento: riprova tra poco o riduci la quantità.',
        );
      }
      return json(request, 201, {
        profile: target,
        profile_created: profileCreated,
        tickets: result.assigned,
        total_cents: result.assigned.reduce((sum, t) => sum + t.price_cents, 0),
        payment_status: payment,
      });
    }

    // --- Fase 4: registro ed export CSV (admin) ---------------------------
    if (
      method === 'GET' &&
      (path === '/admin/registry' || path === '/admin/registry/export')
    ) {
      const denied = requireAdmin();
      if (denied) return denied;
      await sweepExpired();
      const filters = parseRegistryFilters(url.searchParams);
      if (typeof filters === 'string') return error(request, 400, filters);
      const { whereSql, values } = filters;

      if (path === '/admin/registry/export') {
        const includeCodes = url.searchParams.get('include_codes') === '1';
        const { rows } = await pool.query(
          `select a.assigned_at, p.full_name, p.email, c.name as chain_name,
                  t.progressivo, t.expiry_date, a.price_cents,
                  a.payment_status, a.source,
                  sb.full_name as sold_by_name, a.cancelled_at
                  ${includeCodes ? ', t.voucher_code' : ''}
           ${REGISTRY_FROM}
           ${whereSql}
           order by a.assigned_at asc, a.id asc
           limit 10000`,
          values,
        );
        const csv = buildRegistryCsv(
          rows as Array<Record<string, unknown>>,
          includeCodes,
        );
        return new Response(csv, {
          status: 200,
          headers: {
            ...corsHeaders(request),
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition':
              'attachment; filename="registro-biglietti.csv"',
          },
        });
      }

      const page = Math.max(
        1,
        Number.parseInt(url.searchParams.get('page') ?? '1', 10) || 1,
      );
      const pageSize = Math.min(
        100,
        Math.max(
          1,
          Number.parseInt(url.searchParams.get('page_size') ?? '50', 10) || 50,
        ),
      );
      const { rows: totalsRows } = await pool.query(
        `select count(*)::int as total_rows,
                count(*) filter (where a.payment_status = 'paid')::int as paid_count,
                coalesce(sum(a.price_cents) filter
                  (where a.payment_status = 'paid'), 0)::int as paid_cents,
                count(*) filter (where a.payment_status = 'unpaid')::int as unpaid_count,
                coalesce(sum(a.price_cents) filter
                  (where a.payment_status = 'unpaid'), 0)::int as unpaid_cents,
                count(*) filter (where a.payment_status = 'cancelled')::int as cancelled_count,
                coalesce(sum(a.price_cents) filter
                  (where a.payment_status = 'cancelled'), 0)::int as cancelled_cents
         ${REGISTRY_FROM}
         ${whereSql}`,
        values,
      );
      const { rows: byChain } = await pool.query(
        `select c.id as chain_id, c.name as chain_name,
                count(*) filter (where a.payment_status <> 'cancelled')::int as tickets_count,
                coalesce(sum(a.price_cents) filter
                  (where a.payment_status = 'paid'), 0)::int as paid_cents,
                coalesce(sum(a.price_cents) filter
                  (where a.payment_status = 'unpaid'), 0)::int as unpaid_cents,
                count(*) filter (where a.payment_status = 'cancelled')::int as cancelled_count
         ${REGISTRY_FROM}
         ${whereSql}
         group by c.id, c.name
         order by c.name asc`,
        values,
      );
      const { rows: bySource } = await pool.query(
        `select a.source,
                count(*) filter (where a.payment_status <> 'cancelled')::int as tickets_count,
                coalesce(sum(a.price_cents) filter
                  (where a.payment_status = 'paid'), 0)::int as paid_cents,
                coalesce(sum(a.price_cents) filter
                  (where a.payment_status = 'unpaid'), 0)::int as unpaid_cents,
                count(*) filter (where a.payment_status = 'cancelled')::int as cancelled_count
         ${REGISTRY_FROM}
         ${whereSql}
         group by a.source
         order by a.source asc`,
        values,
      );
      const { rows } = await pool.query(
        `select a.id as assignment_id, a.assigned_at, a.user_id,
                p.full_name, p.email,
                (p.auth_user_id is not null) as has_login,
                a.chain_id, c.name as chain_name, t.progressivo,
                t.expiry_date, a.price_cents, a.payment_status, a.source,
                sb.full_name as sold_by_name, a.cancelled_at,
                (a.payment_status = 'cancelled') as cancelled
         ${REGISTRY_FROM}
         ${whereSql}
         order by a.assigned_at desc, a.id desc
         limit $${values.length + 1} offset $${values.length + 2}`,
        [...values, pageSize, (page - 1) * pageSize],
      );
      return json(request, 200, {
        rows,
        totals: totalsRows[0],
        by_chain: byChain,
        by_source: bySource,
        page,
        page_size: pageSize,
      });
    }

    // --- Fase 4: annullamento assegnazione (admin) ------------------------
    // Il biglietto viene bruciato (il codice è già stato consegnato e non
    // può tornare a magazzino) e l'assegnazione resta nel registro come
    // annullata: debito e totali la escludono. Se era già pagata, la
    // risposta lo segnala: l'eventuale rimborso si gestisce fuori sistema.
    const cancelMatch = path.match(
      /^\/admin\/assignments\/([0-9a-f-]{36})\/cancel$/i,
    );
    if (method === 'POST' && cancelMatch) {
      const denied = requireAdmin();
      if (denied) return denied;
      const { rows } = await pool.query(
        `with target as (
           select id, ticket_id, payment_status
           from public.assignments where id = $1
         ),
         upd as (
           update public.assignments
           set payment_status = 'cancelled', cancelled_at = now(),
               cancelled_by = $2
           where id = $1 and payment_status <> 'cancelled'
           returning id, ticket_id
         ),
         burn as (
           update public.tickets set status = 'burned'
           where id in (select ticket_id from upd)
           returning id
         )
         select (select payment_status from target) as previous_status,
                exists (select 1 from upd) as cancelled`,
        [cancelMatch[1], profile.id],
      );
      const result = rows[0] as {
        previous_status: string | null;
        cancelled: boolean;
      };
      if (!result?.previous_status) {
        return error(request, 404, 'Assegnazione non trovata.');
      }
      if (!result.cancelled) {
        return error(request, 409, 'Assegnazione già annullata.');
      }
      return json(request, 200, {
        ok: true,
        previous_status: result.previous_status,
        was_paid: result.previous_status === 'paid',
      });
    }

    return error(request, 404, 'Risorsa non trovata.');
  },
};

export default handler;
