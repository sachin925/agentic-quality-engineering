export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var ${name} (see .env.example)`);
  return v;
}

export async function http<T>(url: string, init: RequestInit & { expect?: 'json' | 'text' } = {}): Promise<T> {
  const res = await fetch(url, init);
  const body = await res.text();
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${url} -> ${res.status}: ${body.slice(0, 500)}`);
  return (init.expect === 'text' ? body : body ? JSON.parse(body) : undefined) as T;
}

export const basic = (user: string, token: string) => `Basic ${Buffer.from(`${user}:${token}`).toString('base64')}`;
