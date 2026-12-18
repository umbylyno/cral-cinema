import { API_URL } from './config';
import { getJwt } from './auth';

export type Profile = {
  id: string;
  email: string;
  full_name: string;
  role: 'user' | 'admin';
  active: boolean;
  created_at: string;
};

export type AppConfig = {
  max_unpaid_tickets: number;
  max_tickets_per_request: number;
  low_stock_threshold: number;
  expiry_warning_days: number;
  registration_keyword_set: boolean;
};

export type Chain = {
  id: string;
  name: string;
  cinemas: string;
  conditions: string;
  price_cents: number;
  extractor_profile: string;
  active: boolean;
  available?: number;
  total?: number;
  nearest_expiry?: string | null;
};

export type ChainAvailability = {
  id: string;
  name: string;
  cinemas: string;
  conditions: string;
  price_cents: number;
  available: number;
  nearest_expiry: string | null;
};

export type StockChain = {
  id: string;
  name: string;
  active: boolean;
  price_cents: number;
  available: number;
  assigned: number;
  sold_in_person: number;
  expired: number;
  burned: number;
  nearest_expiry: string | null;
  expiring_soon: number;
};

export type Batch = {
  id: string;
  chain_id: string;
  chain_name: string;
  original_filename: string;
  page_count: number;
  expiry_date: string | null;
  status: 'active' | 'annulled';
  created_at: string;
  available: number;
  total: number;
};

export type Ticket = {
  id: string;
  batch_id: string;
  chain_id: string;
  chain_name: string;
  page_number: number;
  voucher_code: string;
  progressivo: string | null;
  pin: string | null;
  expiry_date: string | null;
  status: 'available' | 'assigned' | 'sold_in_person' | 'expired' | 'burned';
  created_at: string;
};

export type TicketInput = {
  page_number: number;
  voucher_code: string;
  progressivo: string;
  pin: string;
  expiry_date: string;
};

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const jwt = await getJwt();
  const response = await fetch(`${API_URL}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as {
    error?: string;
  } & T;
  if (!response.ok) {
    throw new ApiError(response.status, data.error || `Errore ${response.status}.`);
  }
  return data;
}

async function callForm<T>(path: string, form: FormData): Promise<T> {
  const jwt = await getJwt();
  const response = await fetch(`${API_URL}${path}`, {
    method: 'POST',
    headers: { ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}) },
    body: form,
  });
  const data = (await response.json().catch(() => ({}))) as {
    error?: string;
    conflicts?: string[];
  } & T;
  if (!response.ok) {
    const error = new ApiError(
      response.status,
      data.error || `Errore ${response.status}.`,
    ) as ApiError & { conflicts?: string[] };
    error.conflicts = data.conflicts;
    throw error;
  }
  return data;
}

export const api = {
  me: () => call<{ profile: Profile }>('GET', '/me'),
  activate: (keyword: string) =>
    call<{ profile: Profile }>('POST', '/activate', { keyword }),
  getConfig: () => call<{ config: AppConfig }>('GET', '/config'),
  putConfig: (values: Record<string, unknown>) =>
    call<{ ok: boolean }>('PUT', '/config', values),
  listUsers: () => call<{ users: Profile[] }>('GET', '/users'),
  setUserRole: (id: string, role: 'user' | 'admin') =>
    call<{ profile: Profile }>('PUT', `/users/${id}/role`, { role }),
  setUserActive: (id: string, active: boolean) =>
    call<{ profile: Profile }>('PUT', `/users/${id}/active`, { active }),

  // Fase 2: magazzino
  availability: () => call<{ chains: ChainAvailability[] }>('GET', '/availability'),
  listChains: () => call<{ chains: Chain[] }>('GET', '/admin/chains'),
  createChain: (chain: Partial<Chain>) =>
    call<{ chain: Chain }>('POST', '/admin/chains', chain),
  updateChain: (id: string, chain: Partial<Chain>) =>
    call<{ chain: Chain }>('PUT', `/admin/chains/${id}`, chain),
  checkCodes: (codes: string[]) =>
    call<{ existing: string[] }>('POST', '/admin/batches/check-codes', { codes }),
  uploadBatch: (
    chainId: string,
    originalFilename: string,
    original: File,
    tickets: TicketInput[],
    ticketPdfs: Uint8Array[],
  ) => {
    const form = new FormData();
    form.set(
      'metadata',
      JSON.stringify({
        chain_id: chainId,
        original_filename: originalFilename,
        tickets,
      }),
    );
    form.set('original', original);
    ticketPdfs.forEach((bytes, index) => {
      form.append(
        'ticket_pdf',
        new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' }),
        `biglietto-${index + 1}.pdf`,
      );
    });
    return callForm<{ batch: Batch; tickets: number }>('/admin/batches', form);
  },
  stock: () =>
    call<{ chains: StockChain[]; batches: Batch[]; expiry_warning_days: number }>(
      'GET',
      '/admin/stock',
    ),
  listTickets: (filters: {
    chain_id?: string;
    status?: string;
    q?: string;
    page?: number;
    page_size?: number;
  }) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) {
      if (value !== undefined && value !== '') params.set(key, String(value));
    }
    return call<{ tickets: Ticket[]; total: number; page: number; page_size: number }>(
      'GET',
      `/admin/tickets?${params}`,
    );
  },
  ticketPdfUrl: (id: string) =>
    call<{ url: string }>('GET', `/admin/tickets/${id}/pdf`),
  annulBatch: (id: string) =>
    call<{ ok: boolean; burned: number }>('POST', `/admin/batches/${id}/annul`, {}),
};
