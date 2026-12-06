/** The other pets to choose from, original art. Same size and rules as the leaf-tailed critter: 12x9, facing left,
 *  o outline, c coat, b belly, l detail, e eye. */
import { PET_COLOURS, PET_FRAMES, type PetMood } from './pet'

export type PetKind = 'critter' | 'cat' | 'dog' | 'robot'
export const PET_KINDS: { value: PetKind; label: string }[] = [
  { value: 'critter', label: 'Leaf critter' }, { value: 'cat', label: 'Cat' }, { value: 'dog', label: 'Dog' }, { value: 'robot', label: 'Little robot' },
]

type Frames = Record<PetMood, string[]>

const cat: Frames = {
  sit: ['.o...o......', '.oo.oo......', '.occcco.....', 'oceccecoooo.', 'occllccooco.', '.occcco..oo.', '.obbbbcoooo.', '.obbbbcco...', '.oo..oo.....'],
  walk: ['.o...o....o.', '.oo.oo...oco', '.occcco..oco', 'oceccecoooo.', 'occllccccco.', '.occccccccco', '..obbbbccco.', '..oc.ooc.o..', '..oo..oo....'],
  sleep: ['............', '............', '............', '..o..o......', '.ocoocooooo.', 'occcccccccco', 'ocooccoccllo', 'obbbbcccccco', '.oooooooooo.'],
  cheer: ['o.o..o....o.', 'cooooo...oco', '.occcco..oco', 'oceccecoooo.', 'occooccccco.', '.obbbbcccco.', '..obbbccco..', '..oo..oo....', '..oo..oo....'],
}

const dog: Frames = {
  sit: ['..oooo......', '.occcco.....', 'olceceo.....', 'olcccclo....', '.ooccclo....', '..obbccooo..', '..obbccccco.', '..obbccccco.', '..oo.oo.oo..'],
  walk: ['..oooo......', '.occcco....o', 'olceceo...oc', 'olcccclo..o.', '.oocccloooo.', '..obbccccco.', '..obbccccco.', '..oc.oo.co..', '..oo....oo..'],
  sleep: ['............', '............', '............', '..oooo......', '.occccooooo.', 'olooccccccco', 'olccccccclco', 'obbbbccccclo', '.oooooooooo.'],
  cheer: ['o.oooo.o....', '.occcco....o', 'olceceo...oc', 'olclllco..o.', '.ooccccoooo.', '..obbccccco.', '..obbccccco.', '..oo....oo..', '..oo....oo..'],
}

const robot: Frames = {
  sit: ['.....l......', '.....o......', '..oooooo....', '..ocecec....', '..occcccoo..', '..oooooooo..', '..obbbbco...', '..obllbco...', '..oo..oo....'],
  walk: ['.....l......', '.....o......', '..oooooo....', '..ocecec....', '..occcccoo..', '..oooooooo..', '..obbbbco...', '..obllbco...', '.oo....oo...'],
  sleep: ['............', '............', '.....o......', '..oooooo....', '..occccco...', '..ocoocoo...', '..oooooooo..', '..obbbbco...', '..oooooooo..'],
  cheer: ['l....l....l.', '.....o......', '..oooooo....', 'o.ocecec..o.', '.ooccccooo..', '..oooooooo..', '..obbbbco...', '..obllbco...', '..oo..oo....'],
}

export const PET_ART: Record<PetKind, { frames: Frames; colours: Record<string, string> }> = {
  critter: { frames: PET_FRAMES, colours: PET_COLOURS },
  cat: { frames: cat, colours: { o: '#3e2418', c: '#f2c48a', b: '#fff8f0', l: '#f2a0b4', e: '#3e2418' } },
  dog: { frames: dog, colours: { o: '#1d1628', c: '#c58a4e', b: '#f6e6c8', l: '#7a4c2e', e: '#1d1628' } },
  robot: { frames: robot, colours: { o: '#1d1628', c: '#a8b4c8', b: '#dde3ee', l: '#5fd0c4', e: '#e5484d' } },
}
