/** The parts of node:crypto the server uses, on audited pure-JavaScript implementations. */
import { gcm } from '@noble/ciphers/aes.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { scryptAsync } from '@noble/hashes/scrypt.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { Buffer } from 'buffer';

const TAG_BYTES = 16;
const bytes = (data: string | Uint8Array): Uint8Array => (typeof data === 'string' ? Buffer.from(data, 'utf8') : data);

export const randomBytes = (size: number): Buffer => Buffer.from(crypto.getRandomValues(new Uint8Array(size)));

export function createHash(algorithm: string) {
  if (algorithm !== 'sha256') throw new Error(`Unsupported hash: ${algorithm}`);
  const hash = sha256.create();
  return {
    update(data: string | Uint8Array) {
      hash.update(bytes(data));
      return this;
    },
    digest: (encoding: 'hex' | 'base64') => Buffer.from(hash.digest()).toString(encoding),
  };
}

export const hkdfSync = (_digest: 'sha256', key: Uint8Array, salt: Uint8Array, info: string, length: number): Uint8Array =>
  hkdf(sha256, key, salt, bytes(info), length);

export function scrypt(
  password: string, salt: Uint8Array, dkLen: number, opts: { N: number; r: number; p: number },
  done: (err: Error | null, key: Buffer) => void,
): void {
  scryptAsync(bytes(password), salt, { N: opts.N, r: opts.r, p: opts.p, dkLen })
    .then((key) => done(null, Buffer.from(key)), (err: Error) => done(err, Buffer.alloc(0)));
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ (b[i] ?? 0);
  return diff === 0;
}

export function createCipheriv(_algorithm: 'aes-256-gcm', key: Uint8Array, iv: Uint8Array) {
  let aad: Uint8Array | undefined;
  let text = Buffer.alloc(0);
  let tag = Buffer.alloc(0);
  return {
    setAAD: (data: Uint8Array) => void (aad = data),
    update(data: string | Uint8Array) {
      text = Buffer.concat([text, bytes(data)]);
      return Buffer.alloc(0);
    },
    final() {
      const sealed = Buffer.from(gcm(key, iv, aad).encrypt(text));
      tag = sealed.subarray(-TAG_BYTES);
      return sealed.subarray(0, -TAG_BYTES);
    },
    getAuthTag: () => tag,
  };
}

export function createDecipheriv(_algorithm: 'aes-256-gcm', key: Uint8Array, iv: Uint8Array) {
  let aad: Uint8Array | undefined;
  let tag = Buffer.alloc(0);
  let sealed = Buffer.alloc(0);
  return {
    setAAD: (data: Uint8Array) => void (aad = data),
    setAuthTag: (data: Uint8Array) => void (tag = Buffer.from(data)),
    update(data: Uint8Array) {
      sealed = Buffer.concat([sealed, data]);
      return Buffer.alloc(0);
    },
    final: () => Buffer.from(gcm(key, iv, aad).decrypt(Buffer.concat([sealed, tag]))),
  };
}
