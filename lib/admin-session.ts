const ADMIN_USERNAME = 'admin';
const ADMIN_ROLE = 'super-admin';
export const ADMIN_SESSION_COOKIE_NAME = 'sims4_admin_session';
export const ADMIN_REMEMBER_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
const ADMIN_SESSION_MAX_AGE_SECONDS = 12 * 60 * 60;
export const ADMIN_SESSION_SECRET_MIN_LENGTH = 32;

export type AdminRole = typeof ADMIN_ROLE;

export type AdminSessionClaims = {
  sub: typeof ADMIN_USERNAME;
  role: AdminRole;
  iat: number;
  exp: number;
  remember: boolean;
};

export type AdminUser = {
  username: typeof ADMIN_USERNAME;
  role: AdminRole;
};

const encoder = new TextEncoder();

function getSessionSecret(): string {
  const secret = process.env.ADMIN_SESSION_SECRET ?? '';
  if (secret.length < ADMIN_SESSION_SECRET_MIN_LENGTH) {
    throw new Error(`ADMIN_SESSION_SECRET must have at least ${ADMIN_SESSION_SECRET_MIN_LENGTH} characters`);
  }
  return secret;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function base64UrlToBytes(value: string): Uint8Array {
  const padded = value.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function base64UrlEncodeText(value: string): string {
  return bytesToBase64Url(encoder.encode(value));
}

function base64UrlDecodeText(value: string): string {
  return new TextDecoder().decode(base64UrlToBytes(value));
}

async function signPayload(payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(getSessionSecret()),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return bytesToBase64Url(new Uint8Array(signature));
}

function signaturesMatch(left: string, right: string): boolean {
  const leftBytes = base64UrlToBytes(left);
  const rightBytes = base64UrlToBytes(right);
  if (leftBytes.length !== rightBytes.length) {
    return false;
  }

  let diff = 0;
  for (let index = 0; index < leftBytes.length; index += 1) {
    diff |= leftBytes[index] ^ rightBytes[index];
  }
  return diff === 0;
}

function isAdminSessionClaims(value: unknown): value is AdminSessionClaims {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const candidate = value as Partial<AdminSessionClaims>;
  return (
    candidate.sub === ADMIN_USERNAME &&
    candidate.role === ADMIN_ROLE &&
    typeof candidate.iat === 'number' &&
    typeof candidate.exp === 'number' &&
    typeof candidate.remember === 'boolean'
  );
}

export function getAdminUser(): AdminUser {
  return {
    username: ADMIN_USERNAME,
    role: ADMIN_ROLE,
  };
}

export function isValidAdminPassword(username: string, password: string): boolean {
  return username === ADMIN_USERNAME && password === process.env.ADMIN_PASSWORD;
}

export async function createAdminSessionToken(options: { remember: boolean }): Promise<string> {
  const issuedAt = Math.floor(Date.now() / 1000);
  const claims: AdminSessionClaims = {
    sub: ADMIN_USERNAME,
    role: ADMIN_ROLE,
    iat: issuedAt,
    exp: issuedAt + (options.remember ? ADMIN_REMEMBER_MAX_AGE_SECONDS : ADMIN_SESSION_MAX_AGE_SECONDS),
    remember: options.remember,
  };
  const payload = base64UrlEncodeText(JSON.stringify(claims));
  const signature = await signPayload(payload);
  return `${payload}.${signature}`;
}

export async function verifyAdminSessionToken(token: string | undefined | null): Promise<AdminSessionClaims | null> {
  if (!token) {
    return null;
  }

  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra !== undefined) {
    return null;
  }

  try {
    const expectedSignature = await signPayload(payload);
    if (!signaturesMatch(signature, expectedSignature)) {
      return null;
    }

    const claims = JSON.parse(base64UrlDecodeText(payload)) as unknown;
    if (!isAdminSessionClaims(claims)) {
      return null;
    }
    if (claims.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }

    return claims;
  } catch {
    return null;
  }
}
export function getBasicAuthUser(authHeader: string | null): AdminUser | null {
  if (!authHeader?.startsWith('Basic ')) {
    return null;
  }

  const encoded = authHeader.slice('Basic '.length).trim();
  if (!encoded) {
    return null;
  }

  try {
    const decoded = atob(encoded);
    const separatorIndex = decoded.indexOf(':');
    if (separatorIndex === -1) {
      return null;
    }

    const username = decoded.slice(0, separatorIndex);
    const password = decoded.slice(separatorIndex + 1);
    return isValidAdminPassword(username, password) ? getAdminUser() : null;
  } catch {
    return null;
  }
}
