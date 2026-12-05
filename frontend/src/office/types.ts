/** Office tab: shared types. The event contract mirrors docs/pixel-office-plan.md §1 (OfficeEvent v1). */

/** Canvas pixels per room pixel: the room is laid out in room pixels and painted with finer ones (ADR-031). */
export const DETAIL = 2
export const SCREEN_W = 240
export const SCREEN_H = 160
export const TILE = 16

export type EventType =
  | 'session.start' | 'session.end' | 'busy' | 'idle' | 'tool.start' | 'tool.end' | 'skill.start' | 'skill.end'
  | 'wait.permission' | 'wait.question' | 'wait.done' | 'error' | 'usage'

/** Tokens of a session, added up. */
export type Tokens = { input: number; output: number; reasoning: number; cached: number }

/** One activity change of one OpenCode session. Never carries text written by the user or the model. */
export type OfficeEvent = {
  type: EventType
  session: string
  ts: number
  /** Which app runs the session. */
  client?: string
  parent?: string
  agent?: string
  tool?: string
  skill?: string
  /** HTTP status or "ERR". */
  code?: number | 'ERR'
  /** The error came from a retry that may still succeed. */
  retry?: boolean
  /** "usage": which model of OpenCode answers, and the tokens so far. */
  provider?: string
  model?: string
  tokens?: Tokens
}

/** What one session is doing right now, as sent by the server when the stream (re)connects. */
export type SessionSnapshot = {
  session: string
  ts: number
  busy: boolean
  client?: string
  parent?: string
  agent?: string
  tool?: string
  skill?: string
  wait?: 'permission' | 'question'
  error?: { code: number | 'ERR'; retry: boolean }
  last_code?: number | 'ERR'
  provider?: string
  model?: string
  tokens?: Tokens
}

export type Dir = 'up' | 'down' | 'left' | 'right'
export type Pt = { x: number; y: number }
export type ToolCategory = 'reading' | 'writing' | 'running' | 'working'

export const toolCategory = (tool?: string): ToolCategory => {
  const t = (tool ?? '').toLowerCase()
  if (/^(read|grep|glob|list|ls|webfetch|websearch|codesearch|lsp)/.test(t)) return 'reading'
  if (/^(edit|write|patch|multiedit|apply_patch|todowrite)/.test(t)) return 'writing'
  if (/^(bash|shell|run|exec)/.test(t)) return 'running'
  return 'working'
}

export type PointKind = 'pc' | 'drawer' | 'coffee' | 'sofa' | 'plant' | 'chat'

/** A place where one character does something. `at` is the tile it stands or sits on. */
export type InteractionPoint = {
  id: string
  kind: PointKind
  at: Pt
  facing: Dir
  /** Desks: the character that owns this PC. Assigned at runtime. */
  desk?: number
  /** Chat: the spot facing this one. */
  pair?: string
}

export type FurnitureKind = 'desk' | 'chair' | 'cabinet' | 'coffee' | 'counter' | 'plant' | 'sofa' | 'table' | 'shelf' | 'board' | 'window' | 'rug' | 'door' | 'clock'
  | 'decor' | 'parasol' | 'ball' | 'starfish' | 'surfboard' | 'console' | 'fireplace' | 'tent' | 'campfire'
export type Furniture = { kind: FurnitureKind; x: number; y: number; w: number; h: number; variant?: number; item?: string
  /** Plants: pot, pine, palm or dome, instead of the one of the room. */
  style?: string
  /** Added by the user (its place in their list), or a preview. */
  tag?: string }

/** A scene is data only: replace the JSON to get another room without touching the logic. */
export type Scene = {
  id: string
  name: string
  /** One string per row, one character per tile: '#' wall, '.' floor, 's' seat (enter only as a destination). */
  tiles: string[]
  palette: {
    floorA: string; floorB: string; floorLine: string; wallTop: string; wallFace: string; wallLine: string; trim: string
    /** Window colours. */
    sky?: string; skyLight?: string; stars?: boolean
    floorStyle?: 'planks' | 'tiles' | 'sand' | 'grass'
    wallStyle?: 'panels' | 'sky' | 'sea' | 'space' | 'forest'
    /** Snow falling behind the windows. */
    snow?: boolean
    /** Desk colours: top, highlight, front. */
    desk?: string[]
    plants?: 'pot' | 'palm' | 'pine' | 'dome'
  }
  door: Pt
  furniture: Furniture[]
  points: InteractionPoint[]
}
