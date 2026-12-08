export type Pairs = [string, string][]
export type ControlMessage =
  | { t: 'req'; id: number; enc: 'none'; method: string; url: string; headers: Pairs; body: boolean }
  | { t: 'res'; id: number; enc: 'none'; status: number; headers: Pairs }
  | { t: 'err'; id: number; status: number }
  | { t: 'abort'; id: number }

export const VERSION: number
export const CHUNK: number
export const MAX_REQUEST_BODY: number
export const MAX_IN_FLIGHT: number
export const PING: string
export const PONG: string
export function forwardable(pairs: Iterable<[string, string]> | Pairs): Pairs
export function frame(id: number, bytes?: Uint8Array, last?: boolean): Uint8Array
export function unframe(data: ArrayBuffer | Uint8Array): { id: number; last: boolean; bytes: Uint8Array } | null
export function frames(id: number, bytes: Uint8Array, last?: boolean): Generator<Uint8Array>
export function parse(text: string): ControlMessage | null
export function hashToken(token: string): Promise<string>
export function tunnelId(hash: string): string
export function newToken(): string
export function isToken(t: unknown): t is string
export function same(a: string, b: string): boolean
