/** node:fs, node:path and node:os. The demo keeps nothing on disk, so any real file access is a bug. */
const noDisk = (): never => {
  throw new Error('The web demo has no disk.');
};
export const mkdirSync = noDisk, readFileSync = noDisk, writeFileSync = noDisk, chmodSync = noDisk, closeSync = noDisk;
export const openSync = noDisk, readlinkSync = noDisk, rmSync = noDisk, writeSync = noDisk;
export const existsSync = (): boolean => false;
export default { resolve: (...parts: string[]) => parts.at(-1) ?? '', join: (...parts: string[]) => parts.join('/') };
