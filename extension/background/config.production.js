const PRODUCTION_ORIGIN = 'https://scholarcal.com';
const PRODUCTION_HOSTS = new Set(['scholarcal.com', 'www.scholarcal.com']);
const SCHOLARCAL_SUPABASE_ORIGIN = 'https://eyeiwbznnhsdefhqjqow.supabase.co';

function inputWithProtocol(value) {
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(value)) return value;
  return `https://${value}`;
}

/** Normalize the fixed Web Store build origin before attaching credentials. */
export function normalizeScholarCalBase(input) {
  if (typeof input !== 'string' || !input.trim()) {
    throw new Error('SCHOLARCAL_BASE must use the production ScholarCal origin.');
  }

  let parsed;
  try {
    parsed = new URL(inputWithProtocol(input.trim()));
  } catch {
    throw new Error('SCHOLARCAL_BASE is not a valid ScholarCal origin.');
  }

  if (parsed.username || parsed.password || (parsed.pathname !== '/' && parsed.pathname !== '') || parsed.search || parsed.hash) {
    throw new Error('SCHOLARCAL_BASE must contain only an origin, without credentials, a path, query, or hash.');
  }
  if (!PRODUCTION_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error('SCHOLARCAL_BASE must use the production ScholarCal hostname.');
  }
  if (parsed.port && parsed.port !== '443') {
    throw new Error('The production ScholarCal origin cannot use a custom port.');
  }
  return PRODUCTION_ORIGIN;
}

/** Accept only ScholarCal's fixed production Supabase project origin. */
export function normalizeSupabaseOrigin(input) {
  if (typeof input !== 'string' || !input.trim()) {
    throw new Error('The ScholarCal Supabase origin is required.');
  }

  let parsed;
  try {
    parsed = new URL(input.trim());
  } catch {
    throw new Error('The ScholarCal Supabase origin is invalid.');
  }

  if (
    parsed.protocol !== 'https:'
    || parsed.origin !== SCHOLARCAL_SUPABASE_ORIGIN
    || parsed.username
    || parsed.password
    || (parsed.pathname !== '/' && parsed.pathname !== '')
    || parsed.search
    || parsed.hash
  ) {
    throw new Error('The Supabase origin does not match ScholarCal’s configured project.');
  }

  return SCHOLARCAL_SUPABASE_ORIGIN;
}

/** Build the only endpoint that may receive ScholarCal's refresh token. */
export function supabaseRefreshUrl(input) {
  return `${normalizeSupabaseOrigin(input)}/auth/v1/token?grant_type=refresh_token`;
}

/** Construct an API URL while preventing protocol-relative or absolute input. */
export function scholarCalApiUrl(base, path) {
  if (typeof path !== 'string' || !path.startsWith('/api/') || path.startsWith('//')) {
    throw new Error('The extension can only request a relative ScholarCal API path.');
  }
  const url = new URL(path, `${base}/`);
  if (url.origin !== base || !url.pathname.startsWith('/api/')) {
    throw new Error('The ScholarCal API path is not allowed.');
  }
  return url.toString();
}

export function scholarCalConnectionError(error, base) {
  const detail = error instanceof Error && error.message && error.message !== 'Failed to fetch'
    ? ` (${error.message})`
    : '';
  return new Error(
    `Could not reach ScholarCal at ${base}${detail}. Check the configured base URL, deploy the latest ScholarCal server, then reload the extension.`,
    { cause: error },
  );
}
