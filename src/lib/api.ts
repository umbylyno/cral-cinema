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
};
