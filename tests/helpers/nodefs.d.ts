// Node's fs, as far as the tests use it (the project has no @types/node).
declare module 'node:fs' {
  export function existsSync(path: string): boolean;
  export function readFileSync(path: string): Uint8Array & { buffer: ArrayBuffer; byteOffset: number; byteLength: number };
}
declare module 'node:zlib' {
  export function gunzipSync(data: Uint8Array): Uint8Array & { buffer: ArrayBuffer; byteOffset: number; byteLength: number };
}
