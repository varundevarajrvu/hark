/** What the server code expects of Node, set up before any of it loads. Import this file first. */
import { Buffer as BaseBuffer } from 'buffer';

const toString = BaseBuffer.prototype.toString;
// The browser Buffer has no base64url, which the server uses for ids and session tokens.
BaseBuffer.prototype.toString = function (this: Uint8Array, encoding?: string, ...rest: unknown[]) {
  if (encoding !== 'base64url') return (toString as (...a: unknown[]) => string).call(this, encoding, ...rest);
  return (toString as (...a: unknown[]) => string).call(this, 'base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
} as typeof toString;

const key = crypto.getRandomValues(new Uint8Array(32));
Object.assign(globalThis, {
  Buffer: BaseBuffer,
  // What the server reads as process.env (vite.config.ts points it here).
  vectorEnv: {
    VECTOR_MOCK_LLM: '1',
    VECTOR_DATA_DIR: ':memory:',
    VECTOR_BROWSER_PROFILE: 'fresh',
    VECTOR_MASTER_KEY: BaseBuffer.from(key).toString('base64'), // new on every load, gone with the tab
  },
  setImmediate: (fn: () => void) => setTimeout(fn, 0),
});
// Node timers are objects with unref(); browser timers are numbers.
Object.defineProperty(Number.prototype, 'unref', { value(this: number) { return this; }, configurable: true });
