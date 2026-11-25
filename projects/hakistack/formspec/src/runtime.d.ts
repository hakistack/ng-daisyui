/**
 * The only host globals formspec core may use. They exist in every supported runtime (browsers, Node >= 20,
 * Deno, Bun, workers). The core compiles with `lib: ["ES2022"]` and no DOM types, so anything else fails to build.
 */
declare class URL {
  constructor(url: string, base?: string | URL);
  readonly href: string;
  hash: string;
  toString(): string;
}
declare class TextEncoder {
  encode(input?: string): Uint8Array;
}
declare const crypto: {
  readonly subtle: { digest(algorithm: 'SHA-256', data: Uint8Array): Promise<ArrayBuffer> };
};
interface AbortSignal {
  readonly aborted: boolean;
  readonly reason: unknown;
  addEventListener(type: 'abort', listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: 'abort', listener: () => void): void;
}
declare class AbortController {
  readonly signal: AbortSignal;
  abort(reason?: unknown): void;
}
declare function setTimeout(handler: () => void, timeout?: number): unknown;
declare function clearTimeout(id: unknown): void;
