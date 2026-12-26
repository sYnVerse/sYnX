import { describe, expect, it } from "vitest";
import {
  computePkceChallenge,
  constantTimeEqual,
  decryptGoogleToken,
  encryptGoogleToken,
  generateOAuthState,
  generatePkceVerifier,
} from "../backend/services/google-crypto.server";

describe("Google Tasks WebCrypto helpers", () => {
  const secret = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY="; // 32-byte base64

  it("encrypts and decrypts refresh tokens with AES-GCM and unique IVs", async () => {
    const token = "1//0gFakeRefreshTokenForTesting";
    const c1 = await encryptGoogleToken({ value: token, secret });
    const c2 = await encryptGoogleToken({ value: token, secret });

    expect(c1.startsWith("v1:")).toBe(true);
    expect(c1).not.toBe(c2);
    expect(c1).not.toContain(token);
    expect(await decryptGoogleToken({ value: c1, secret })).toBe(token);
    expect(await decryptGoogleToken({ value: c2, secret })).toBe(token);
  });

  it("rejects tampered ciphertext and wrong encryption keys", async () => {
    const encrypted = await encryptGoogleToken({ value: "secret-token", secret });
    const parts = encrypted.split(":");
    const tampered = `${parts[0]}:${parts[1]}:AAAA${parts[2].slice(4)}`;
    await expect(decryptGoogleToken({ value: tampered, secret })).rejects.toThrow();
    await expect(decryptGoogleToken({ value: encrypted, secret: "wrong-key" })).rejects.toThrow();
    await expect(decryptGoogleToken({ value: "plaintext", secret })).rejects.toThrow();
  });

  it("generates OAuth state, PKCE S256 challenge, and constant-time equality", async () => {
    const state = generateOAuthState();
    const verifier = generatePkceVerifier();
    const challenge = await computePkceChallenge(verifier);
    expect(state.length).toBeGreaterThanOrEqual(32);
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(challenge).not.toBe(verifier);
    expect(challenge).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(constantTimeEqual({ expected: state, actual: state })).toBe(true);
    expect(constantTimeEqual({ expected: state, actual: `${state}x` })).toBe(false);
  });
});
