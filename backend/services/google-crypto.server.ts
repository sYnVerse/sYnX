/**
 * WebCrypto AES-GCM encryption for Google Tasks refresh tokens plus PKCE/state helpers.
 * Uses only standard WebCrypto APIs available in Cloudflare Workers and Node 22+.
 */

const TOKEN_FORMAT_PREFIX = "v1";
const IV_BYTE_LENGTH = 12;

export interface TokenCipherInput {
  value: string;
  secret: string;
}

export interface SecretComparisonInput {
  expected: string;
  actual: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function parseHexKey(hex: string): Uint8Array | null {
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) return null;
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function parseBase64Key(encoded: string): Uint8Array | null {
  try {
    const decoded = base64ToBytes(encoded);
    return decoded.byteLength === 32 ? decoded : null;
  } catch {
    return null;
  }
}

async function importAesKey(secret: string): Promise<CryptoKey> {
  const trimmed = secret.trim();
  if (!trimmed) {
    throw new Error("GOOGLE_TASKS_TOKEN_KEY is empty");
  }
  const direct = parseHexKey(trimmed) ?? parseBase64Key(trimmed);
  const rawBytes =
    direct ??
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(trimmed))
    );
  const keyBuffer = new Uint8Array(rawBytes).buffer;
  return crypto.subtle.importKey(
    "raw",
    keyBuffer,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

/**
 * Encrypts a refresh token using AES-256-GCM with a fresh random 12-byte IV.
 * Output format: `v1:<iv_base64>:<ciphertext_and_tag_base64>`.
 */
export async function encryptGoogleToken(
  inputOrPlaintext: TokenCipherInput | string,
  secretArg?: string
): Promise<string> {
  const plaintext = typeof inputOrPlaintext === "string" ? inputOrPlaintext : inputOrPlaintext.value;
  const secret = typeof inputOrPlaintext === "string" ? (secretArg ?? "") : inputOrPlaintext.secret;
  if (!plaintext) {
    throw new Error("Cannot encrypt empty token");
  }
  const key = await importAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTE_LENGTH));
  const encoded = new TextEncoder().encode(plaintext);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv.buffer },
    key,
    encoded
  );
  return `${TOKEN_FORMAT_PREFIX}:${bytesToBase64(iv)}:${bytesToBase64(new Uint8Array(ciphertext))}`;
}

/**
 * Decrypts a token encrypted with `encryptGoogleToken`.
 * Throws if format is invalid, key is wrong, or ciphertext was tampered with.
 */
export async function decryptGoogleToken(
  inputOrPayload: TokenCipherInput | string,
  secretArg?: string
): Promise<string> {
  const payload = typeof inputOrPayload === "string" ? inputOrPayload : inputOrPayload.value;
  const secret = typeof inputOrPayload === "string" ? (secretArg ?? "") : inputOrPayload.secret;
  const parts = payload.split(":");
  if (parts.length !== 3 || parts[0] !== TOKEN_FORMAT_PREFIX) {
    throw new Error("Unsupported encrypted token format");
  }
  const iv = new Uint8Array(base64ToBytes(parts[1]));
  const ciphertext = new Uint8Array(base64ToBytes(parts[2]));
  if (iv.byteLength !== IV_BYTE_LENGTH || ciphertext.byteLength < 16) {
    throw new Error("Malformed encrypted token payload");
  }
  const key = await importAesKey(secret);
  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: iv.buffer },
    key,
    ciphertext.buffer
  );
  return new TextDecoder().decode(decrypted);
}

export function generateOAuthState(): string {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export function generatePkceVerifier(): string {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(48)));
}

export async function computePkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier)
  );
  return bytesToBase64Url(new Uint8Array(digest));
}

export function constantTimeEqual(
  inputOrA: SecretComparisonInput | string,
  bArg?: string
): boolean {
  const a = typeof inputOrA === "string" ? inputOrA : inputOrA.expected;
  const b = typeof inputOrA === "string" ? (bArg ?? "") : inputOrA.actual;
  const enc = new TextEncoder();
  const aBytes = enc.encode(a);
  const bBytes = enc.encode(b);
  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
}
