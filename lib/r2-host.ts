type Env = Record<string, string | undefined>;
export const envValue = (env: Env, n: string) => (env[n] ?? '').trim().replace(/^(["'])(.*)\1$/, '$2');

/** The R2 address for this account. Null when it isn't set, or isn't a real R2 address. (Also used by middleware.) */
export function r2Host(env: Env = process.env): string | null {
  const own = envValue(env, 'R2_ENDPOINT').replace(/^https:\/\//, '').replace(/\/.*$/, '').toLowerCase();
  const host = own || `${envValue(env, 'R2_ACCOUNT_ID').toLowerCase()}.r2.cloudflarestorage.com`;
  return /^[a-f0-9]{32}(\.[a-z]{2,8})?\.r2\.cloudflarestorage\.com$/.test(host) ? host : null;
}
/** For the pages' security policy: only this one bucket, not all of R2. */
export function r2Source(env: Env = process.env): string | undefined {
  const host = r2Host(env), bucket = envValue(env, 'R2_BUCKET');
  return host && /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) ? `https://${host}/${bucket}/` : undefined;
}
