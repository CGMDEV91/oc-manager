/**
 * Character spritesheet, drawn for this project as text pixel grids (original art).
 * A frame is 16x24: head rows 0-9, torso 10-17, legs 18-23. Letters are palette slots, so one sheet serves every
 * look. A sheet is plain data (see `Sheet`): another one with the same frame and layer names replaces the art
 * without code changes.
 *
 * Slots: . transparent, o outline, s/S skin/shade, h/H hair/shade, t/T top/shade, p/P pants/shade, b shoes,
 * e eyes, w highlight, a/A accessory/shade, g glass, c/k/y costume main/dark/detail.
 */
import { flatten, refine, refinedPalette } from './refine'
import { DETAIL } from '../types'
import { hash } from '../rng'

export const FRAME_W = 16
export const FRAME_H = 24

const HEAD_DOWN = [
  '.....oooooo.....',
  '....ohhhhhho....',
  '...ohhhhhhhho...',
  '...ohhwhhhhho...',
  '...ohssssssho...',
  '...ossessesso...',
  '...osssssssso...',
  '....ossSSsso....',
  '.....osssso.....',
  '......oSSo......',
]
const HEAD_DOWN_BLINK = HEAD_DOWN.map((r, i) => (i === 5 ? '...osssssssso...' : r))
const HEAD_UP = [
  '.....oooooo.....',
  '....ohhhhhho....',
  '...ohhhhhhhho...',
  '...ohhwhhhhho...',
  '...ohhhhhhhho...',
  '...ohhhhhhhho...',
  '...ohHhhhhHho...',
  '....ohHHHHho....',
  '......osso......',
  '......oSSo......',
]
const HEAD_LEFT = [
  '.....ooooo......',
  '....ohhhhho.....',
  '...ohhhhhhho....',
  '...ohhhhhwho....',
  '...osshhhhho....',
  '..osesshhhho....',
  '..ossssshhho....',
  '...ossSssho.....',
  '......osso......',
  '......oSSo......',
]
const TORSO_FRONT = [
  '...otttttttto...',
  '..otttttttttto..',
  '..otTttttttTto..',
  '..otTttttttTto..',
  '..otTttttttTto..',
  '..oSoTTTTTToSo..',
  '...oppppppppo...',
  '...opppPPpppo...',
]
const TORSO_LEFT = [
  '.....otttto.....',
  '....otttttto....',
  '....ottTttto....',
  '....ottTttto....',
  '....ottTttto....',
  '....ottSttto....',
  '....opppppo.....',
  '....opppPpo.....',
]
/** Seen from behind with the arms forward on the desk (typing, reading, searching). The body stays still: only a
 *  hand moves, one pixel up, as it presses a key (type-b left, type-c right); type-a is both hands resting. */
const TORSO_TYPE = [
  '...otttttttto...',
  '..otttttttttto..',
  '.otTttttttttTto.',
  '.otTttttttttTto.',
  '.oSttttttttttSo.',
  '..otttttttttto..',
  '...oppppppppo...',
  '...opppPPpppo...',
]
const hands = (r3: string, r4: string) => TORSO_TYPE.map((r, i) => (i === 3 ? r3 : i === 4 ? r4 : r))
const TORSO_TYPE_A = TORSO_TYPE
const TORSO_TYPE_B = hands('.oSTttttttttTto.', '.otttttttttttSo.')   // left hand up, on a key
const TORSO_TYPE_C = hands('.otTttttttttTSo.', '.oSttttttttttto.')   // right hand up
const LEGS_FRONT = [
  '...opppoopppo...',
  '...oppPooPppo...',
  '...oppPooPppo...',
  '...obbboobbbo...',
  '...oooooooooo...',
  '................',
]
const LEGS_FRONT_STEP = [
  '...opppoopppo...',
  '...oppPooPppo...',
  '...oppPoobbbo...',
  '...obbboooooo...',
  '...ooooo........',
  '................',
]
const LEGS_LEFT = [
  '....oppPppo.....',
  '....oppPppo.....',
  '....oppPppo.....',
  '...obbbbbbo.....',
  '...oooooooo.....',
  '................',
]
const LEGS_LEFT_STEP = [
  '....oppPppo.....',
  '...oppo.oppo....',
  '..oppo...oppo...',
  '.obbo.....obbo..',
  '.oooo.....oooo..',
  '................',
]
/** Seen from the front while seated: the lap comes out wider than the body and only the feet hang below it. */
const LEGS_SIT = [
  '..oppppppppppo..',
  '..oPPPPooPPPPo..',
  '...obbo..obbo...',
  '...oooo..oooo...',
  '................',
  '................',
  '................',
  '................',
]
const EMPTY6 = Array(6).fill('................')
const mirror = (rows: string[]) => rows.map((r) => [...r].reverse().join(''))

/** Frame name -> 24 rows. "left" frames are mirrored at draw time for "right". */
export const FRAMES: Record<string, string[]> = {
  'stand-down': [...HEAD_DOWN, ...TORSO_FRONT, ...LEGS_FRONT],
  'blink-down': [...HEAD_DOWN_BLINK, ...TORSO_FRONT, ...LEGS_FRONT],
  'walk-down-0': [...HEAD_DOWN, ...TORSO_FRONT, ...LEGS_FRONT_STEP],
  'walk-down-1': [...HEAD_DOWN, ...TORSO_FRONT, ...mirror(LEGS_FRONT_STEP)],
  'stand-up': [...HEAD_UP, ...TORSO_FRONT, ...LEGS_FRONT],
  'walk-up-0': [...HEAD_UP, ...TORSO_FRONT, ...LEGS_FRONT_STEP],
  'walk-up-1': [...HEAD_UP, ...TORSO_FRONT, ...mirror(LEGS_FRONT_STEP)],
  'stand-left': [...HEAD_LEFT, ...TORSO_LEFT, ...LEGS_LEFT],
  'walk-left-0': [...HEAD_LEFT, ...TORSO_LEFT, ...LEGS_LEFT_STEP],
  'walk-left-1': [...HEAD_LEFT, ...TORSO_LEFT, ...LEGS_LEFT],
  'type-a': [...HEAD_UP, ...TORSO_TYPE_A, ...EMPTY6],
  'type-b': [...HEAD_UP, ...TORSO_TYPE_B, ...EMPTY6],
  'type-c': [...HEAD_UP, ...TORSO_TYPE_C, ...EMPTY6],
  'sit-front': [...HEAD_DOWN, ...TORSO_FRONT.slice(0, 6), ...LEGS_SIT],
  'sit-front-blink': [...HEAD_DOWN_BLINK, ...TORSO_FRONT.slice(0, 6), ...LEGS_SIT],
}

/** Overlays on the head, drawn above a frame: `<hair style or accessory>-<down|up|left>`. Rows start at the top. */
const E = '................'
/** Only the hair of a head, repainted as skin. */
const shaved = (head: string[]) => head.map((r) => [...r].map((c) => (c === 'h' || c === 'w' ? 's' : c === 'H' ? 'S' : '.')).join(''))

const LAYERS: Record<string, string[]> = {
  'bald-down': shaved(HEAD_DOWN),
  'bald-up': shaved(HEAD_UP),
  'bald-left': shaved(HEAD_LEFT),
  'mohawk-down': shaved(HEAD_DOWN).map((r, i) => (i < 4 ? r.slice(0, 6) + 'ohho' + r.slice(10) : r)),
  'mohawk-up': shaved(HEAD_UP).map((r, i) => (i < 7 ? r.slice(0, 6) + 'ohho' + r.slice(10) : r)),
  'mohawk-left': shaved(HEAD_LEFT).map((r, i) => [r.slice(0, 5) + 'ooooo' + r.slice(10), r.slice(0, 5) + 'hhhhho' + r.slice(11), r.slice(0, 7) + 'hhhho' + r.slice(12)][i] ?? r),
  'bob-down': [E, E, E, '..oh........ho..', '..ohh......hho..', '..ohh......hho..', '..ohh......hho..', '..ohHo....oHho..', '..oooo....oooo..'],
  'bob-up': [E, E, E, '..ohhhhhhhhhho..', '..ohhhhhhhhhho..', '..ohhhhhhhhhho..', '..ohhhhhhhhhho..', '..ohHHHHHHHHho..', '..oooooooooooo..'],
  'bob-left': [E, E, E, '.......hhhhhho..', '.......hhhhhho..', '........hhhhho..', '........hhhhho..', '........hHHHho..', '........oooooo..'],
  'ponytail-down': [E, E, '............oo..', '............ohho', '............ohho', '............ohho', '.............oHo', '.............oo.'],
  'ponytail-up': [E, E, E, E, '......oaao......', '......ohho......', '.....ohhhho.....', '.....ohhhho.....', '......ohho......', '......oHHo......', '.......oo.......'],
  'ponytail-left': [E, E, '...........oo...', '..........oahho.', '...........ohhho', '............ohho', '............ohho', '............oHo.', '.............o..'],
  'bun-down': ['......ohho......', '.....ohhhho.....', '......oHHo......'],
  'bun-up': ['......ohho......', '.....ohhhho.....', '.....ohhhho.....', '......oHHo......'],
  'bun-left': ['.........ohho...', '........ohhhho..', '.........oHHo...'],
  'curly-down': ['...oo.oooo.oo...', '..ohhohhhhohho..', '.ohhhhhhhhhhhho.', '.ohHhhhHhhhhHho.', '.ohho......ohho.', '.oHho......ohHo.', '..oo........oo..'],
  'curly-up': ['...oo.oooo.oo...', '..ohhohhhhohho..', '.ohhhhhhhhhhhho.', '.ohHhhhHhhhhHho.', '.ohhhhHhhhHhhho.', '.ohHhhhhHhhhHho.', '..ohHHhHHhHHho..', '...oooooooooo...'],
  'curly-left': ['...oo.oooo.oo...', '..ohhohhhhohho..', '..ohhhhhhhhhhho.', '..ohhhHhhhHhhho.', '.......hhhhhhho.', '........hHhhHho.', '........ohHHHo..', '.........oooo...'],
  'afro-down': ['....oooooooo....', '..oohhhhhhhhoo..', '.ohhhhhhhhhhhho.', '.ohhhhhhhhhhhho.', '.ohhho....ohhho.', '.ohho......ohho.', '.oHho......ohHo.', '..oo........oo..'],
  'afro-up': ['....oooooooo....', '..oohhhhhhhhoo..', '.ohhhhhhhhhhhho.', '.ohhhhhhhhhhhho.', '.ohhhhhhhhhhhho.', '.ohhhhhhhhhhhho.', '.oHhhhhhhhhhhHo.', '..oHHHHHHHHHHo..', '...oooooooooo...'],
  'afro-left': ['....oooooooo....', '..oohhhhhhhhoo..', '..ohhhhhhhhhhho.', '..ohhhhhhhhhhho.', '.......hhhhhhho.', '........hhhhhho.', '........hhhhHHo.', '.........oHHoo..'],
  'braids-down': [E, E, E, E, '..oh........ho..', '..oh........ho..', '..oH........Ho..', '..oh........ho..', '..oH........Ho..', '..oh........ho..', '..oH........Ho..', '..oa........ao..', '...o........o...'],
  'braids-up': [E, E, E, E, '..ohh......hho..', '..oHH......HHo..', '..ohh......hho..', '..oHH......HHo..', '..ohh......hho..', '..oHH......HHo..', '..ohh......hho..', '..oaa......aao..', '...oo......oo...'],
  'braids-left': [E, E, E, E, '.........hho....', '.........HHo....', '.........hho....', '.........HHo....', '.........hho....', '.........HHo....', '.........hho....', '.........aao....', '..........o.....'],
  'flower-down': [E, '..........oao...', '.........oawao..', '..........oao...'],
  'flower-up': [E, '...oao..........', '..oawao.........', '...oao..........'],
  'flower-left': [E, '........oao.....', '.......oawao....', '........oao.....'],
  'wizard-down': ['.......oo.......', '......oaao......', '.....oaawao.....', '....oaaaaaao....', '..ooAAAAAAAAoo..', '..oooooooooooo..'],
  'wizard-up': ['.......oo.......', '......oaao......', '.....oaaaao.....', '....oaaaaaao....', '..ooAAAAAAAAoo..', '..oooooooooooo..'],
  'wizard-left': ['........oo......', '.......oaao.....', '.....oaawao.....', '....oaaaaaao....', '.ooAAAAAAAAAoo..', '.ooooooooooooo..'],
  'halo-down': ['....aaaaaaaa....', '...a........a...', '....AAAAAAAA....'],
  'halo-up': ['....aaaaaaaa....', '...a........a...', '....AAAAAAAA....'],
  'halo-left': ['....aaaaaaa.....', '...a.......a....', '....AAAAAAA.....'],
  'sunglasses-down': [E, E, E, E, E, '...oooooooooo...', '....ooo..ooo....'],
  'sunglasses-up': [],
  'sunglasses-left': [E, E, E, E, E, '..oooooooo......', '..oooo..........'],
  'beanie-down': ['.....oooooo.....', '....oaaaaaao....', '...oaaaaaaaao...', '...oaaaaaaaao...', '...oAAAAAAAAo...'],
  'beanie-up': ['.....oooooo.....', '....oaaaaaao....', '...oaaaaaaaao...', '...oaaaaaaaao...', '...oaaaaaaaao...', '...oAAAAAAAAo...'],
  'beanie-left': ['.....ooooo......', '....oaaaaao.....', '...oaaaaaaao....', '...oaaaaaaao....', '...oAAAAAAAo....'],
  'crown-down': ['....o..oo..o....', '....aooaaooa....', '....aaaaaaaa....', '....AAAAAAAA....'],
  'crown-up': ['....o..oo..o....', '....aooaaooa....', '....aaaaaaaa....', '....AAAAAAAA....'],
  'crown-left': ['....o..o..o.....', '....aooaooa.....', '....aaaaaaa.....', '....AAAAAAA.....'],
  'bow-down': ['.........oo..oo.', '.........oaooao.', '.........oaAAao.', '.........oaooao.', '..........o..o..'],
  'bow-up': ['.oo..oo.........', '.oaooao.........', '.oaAAao.........', '.oaooao.........', '..o..o..........'],
  'bow-left': ['.......oo..oo...', '.......oaooao...', '.......oaAAao...', '.......oaooao...', '........o..o....'],
  'beard-down': [E, E, E, E, E, E, '....h......h....', '....hhhoohhh....', '.....hhhhhh.....', '......HHHH......'],
  'beard-up': [],
  'beard-left': [E, E, E, E, E, E, '.......h........', '...oohhh........', '....hhhh........', '.....HH.........'],
  'tie-down': [E, E, E, E, E, E, E, E, E, E, '......wAAw......', '.......aa.......', '.......aa.......', '......aaaa......', '.......aa.......'],
  'tie-up': [],
  'tie-left': [E, E, E, E, E, E, E, E, E, E, '.....wa.........', '.....a..........', '.....a..........', '.....a..........'],
  'scarf-down': [E, E, E, E, E, E, E, E, E, '....oaaaaaao....', '....oAAAAAAo....', '........oaao....', '........oaao....', '........oAAo....'],
  'scarf-up': [E, E, E, E, E, E, E, E, E, '....oaaaaaao....', '....oAAAAAAo....'],
  'scarf-left': [E, E, E, E, E, E, E, E, E, '.....oaaaao.....', '.....oAAAAo.....', '.....oaao.......', '.....oAAo.......'],
  'long-down': [E, E, E, E, '..oh........ho..', '..ohh......hho..', '..ohh......hho..', '..ohh......hho..', '..ohHo....oHho..', '..ohHo....oHho..', '..oooo....oooo..'],
  'long-up': [E, E, E, E, '..ohhhhhhhhhho..', '..ohhhhhhhhhho..', '..ohhhhhhhhhho..', '..ohhhhhhhhhho..', '..ohHhhhhhhHho..', '..ohHHHHHHHHho..', '..oooooooooooo..'],
  'long-left': [E, E, E, E, '........hhhho...', '........hhhhho..', '........hhhhho..', '........hhhhho..', '.........hHhho..', '.........hHHho..', '.........ooooo..'],
  'spiky-down': ['....o.oh.oh.o...', '....ohhhhhhho...', '...ohhhhhhhhho..'],
  'spiky-up': ['....o.oh.oh.o...', '....ohhhhhhho...', '...ohhhhhhhhho..'],
  'spiky-left': ['....o.oh.ohho...', '....ohhhhhhhho..', '...ohhhhhhhhho..'],
  'cap-down': ['.....oooooo.....', '....oaaaaaao....', '...oaaaaaaaao...', '...oAAAAAAAAo...', '..ooAAAAAAAAoo..'],
  'cap-up': ['.....oooooo.....', '....oaaaaaao....', '...oaaaaaaaao...', '...oaaaaaaaao...', '...oAAAAAAAAo...'],
  'cap-left': ['.....ooooo......', '....oaaaaao.....', '...oaaaaaaao....', '.ooAAAAAAAAo....', '.oooooooooo.....'],
  'glasses-down': [E, E, E, E, E, '....oooooooo....', '....oegooego....'],
  'glasses-up': [],
  'glasses-left': [E, E, E, E, E, '..oooooooo......', '..ogeo..........'],
  'headphones-down': [E, '....oaaaaaao....', '...oa......ao...', '...o........o...', '..oaa......aao..', '..oaA......Aao..', '..oaA......Aao..', '..ooo......ooo..'],
  'headphones-up': [E, '....oaaaaaao....', '...oa......ao...', '...o........o...', '..oaa......aao..', '..oaA......Aao..', '..oaA......Aao..', '..ooo......ooo..'],
  'headphones-left': [E, '.....aaaa.......', '.......aa.......', '........a.......', '.......ooo......', '......oaaao.....', '......oaAao.....', '.......ooo......'],
}

/** A layer from the rows that have pixels: { row: pixels }. */
const at = (rows: Record<number, string>) => {
  const last = Math.max(...Object.keys(rows).map(Number))
  return Array.from({ length: last + 1 }, (_, i) => rows[i] ?? E)
}
/** Short hair cut close: the hair shape in its darker tone. */
const buzz = (head: string[]) => head.map((r) => [...r].map((c) => (c === 'h' || c === 'w' || c === 'H' ? 'H' : '.')).join(''))

/** Hair styles, beards, accessories and costumes added with several accessories at once (0.7.0). */
const MORE: Record<string, string[]> = {
  // Hair
  'buzz-down': buzz(HEAD_DOWN), 'buzz-up': buzz(HEAD_UP), 'buzz-left': buzz(HEAD_LEFT),
  'sidepart-down': at({ 1: '.........H......', 2: '.........H......', 4: '...ohhhhhssho...' }),
  'sidepart-up': at({ 1: '......H.........', 2: '......H.........' }),
  'sidepart-left': at({ 1: '........H.......', 4: '...ohhhhhhho....' }),
  'quiff-down': at({ 0: '....ooooooo.....', 1: '...ohhhhwhhoo...', 2: '...ohhhhhhhhho..', 3: '...ohhwhhhhhho..' }),
  'quiff-up': at({ 0: '.....ooooooo....', 1: '...oohhhhhhho...' }),
  'quiff-left': at({ 0: '..ooooooo.......', 1: '.ohhhwhhhho.....', 2: '..ohhhhhhhho....' }),
  'pigtails-down': at({ 3: '.oo..........oo.', 4: 'oaho........ohao', 5: 'ohho........ohho', 6: 'ohHo........oHho', 7: '.oo..........oo.' }),
  'pigtails-up': at({ 3: '.oo..........oo.', 4: 'oaho........ohao', 5: 'ohho........ohho', 6: 'ohHo........oHho', 7: '.oo..........oo.' }),
  'pigtails-left': at({ 3: '...........oo...', 4: '..........oaho..', 5: '..........ohho..', 6: '..........oHho..', 7: '...........oo...' }),
  'wavy-down': at({ 3: '..oh........ho..', 4: '.ohh........hho.', 5: '..ohh......hho..', 6: '.ohh........hho.', 7: '..ohH......Hho..', 8: '.ohHo......oHho.', 9: '..oo........oo..' }),
  'wavy-up': at({ 3: '..ohhhhhhhhhho..', 4: '.ohhhhhhhhhhhho.', 5: '..ohhhhhhhhhho..', 6: '.ohhhhhhhhhhhho.', 7: '..ohhHhhhhHhho..', 8: '.ohHHHHHHHHHHho.', 9: '..oooooooooooo..' }),
  'wavy-left': at({ 3: '........hhhho...', 4: '........hhhhho..', 5: '.........hhhhho.', 6: '........hhhhho..', 7: '.........hHhhho.', 8: '........ohHHho..', 9: '.........oooo...' }),
  // Beards, in the hair colour (seen from behind there is nothing to draw)
  'stubble-down': at({ 7: '.....H....H.....', 8: '......HHHH......' }),
  'stubble-left': at({ 6: '........H.......', 7: '....HHH.........' }),
  'moustache-down': at({ 6: '......hhhh......', 7: '......h..h......' }),
  'moustache-left': at({ 6: '...hhh..........', 7: '...h............' }),
  'goatee-down': at({ 7: '.......SS.......', 8: '......ohho......', 9: '.......HH.......' }),
  'goatee-left': at({ 7: '...hh...........', 8: '...oHo..........' }),
  'full-down': at({ 6: '....h......h....', 7: '....hhhoohhh....', 8: '.....hhhhhh.....', 9: '......HHHH......' }),
  'full-left': at({ 6: '.......h........', 7: '...oohhh........', 8: '....hhhh........', 9: '.....HH.........' }),
  'longbeard-down': at({ 6: '....h......h....', 7: '....hhhoohhh....', 8: '....ohhhhhho....', 9: '.....ohhhhho....', 10: '.....ohhhho.....', 11: '......ohHo......', 12: '.......oo.......' }),
  'longbeard-left': at({ 6: '.......h........', 7: '...oohhh........', 8: '...ohhhho.......', 9: '...ohhho........', 10: '....ohHo........', 11: '.....oo.........' }),
  // Accessories
  'party-down': at({ 0: '.......oo.......', 1: '......oaao......', 2: '......owwo......', 3: '.....oaaaao.....', 4: '....oAAAAAAo....' }),
  'party-up': at({ 0: '.......oo.......', 1: '......oaao......', 2: '......owwo......', 3: '.....oaaaao.....', 4: '....oAAAAAAo....' }),
  'party-left': at({ 0: '......oo........', 1: '.....oaao.......', 2: '.....owwo.......', 3: '....oaaaao......', 4: '...oAAAAAAo.....' }),
  'bowtie-down': at({ 10: '.....aa..aa.....', 11: '.....aaAAaa.....', 12: '.....aa..aa.....' }),
  'bowtie-left': at({ 10: '.....aa.........', 11: '.....aA.........' }),
  'necklace-down': at({ 10: '....a......a....', 11: '.....a....a.....', 12: '......aawa......' }),
  'necklace-left': at({ 10: '.....a..........', 11: '.....aw.........' }),
  // Costumes: headwear (and a bit more) in the costume's own colours
  'cowboy-down': at({ 0: '.....oooooo.....', 1: '....occkkcco....', 2: '.oooccccccccooo.', 3: 'occccccccccccco.', 4: '.oooooooooooooo.', 9: '......oyyo......', 10: '.....oyyyyo.....', 11: '.......oyo......' }),
  'cowboy-up': at({ 0: '.....oooooo.....', 1: '....occkkcco....', 2: '.oooccccccccooo.', 3: 'occccccccccccco.', 4: '.oooooooooooooo.', 9: '......oyyo......' }),
  'cowboy-left': at({ 0: '.....ooooo......', 1: '....occkkco.....', 2: 'oooocccccccoo...', 3: 'occcccccccccco..', 4: '.ooooooooooooo..', 9: '.....oyyo.......', 10: '.....oyyo.......' }),
  'astronaut-down': at({ 0: '...oooooooooo...', 1: '..occcccccccco..', 2: '.occcwccccccccco'.slice(0, 16), 3: '.occggggggggcco.', 4: '.ocgssssssssgco.', 5: '.ocgsessesssgco.'.replace('sesses', 'sessesso'.slice(0, 6)), 6: '.ocgssssssssgco.', 7: '.occgggggggggco.', 8: '..occcccccccco..', 9: '...oyyyyyyyyo...' }),
  'astronaut-up': at({ 0: '...oooooooooo...', 1: '..occcccccccco..', 2: '.occcwccccccccco'.slice(0, 16), 3: '.occcccccccccco.', 4: '.occcccccccccco.', 5: '.occcccccccccco.', 6: '.occcccccccccco.', 7: '.occkkkkkkkkcco.', 8: '..occcccccccco..', 9: '...oyyyyyyyyo...' }),
  'astronaut-left': at({ 0: '...ooooooooo....', 1: '..occcccccccco...'.slice(0, 16), 2: '.occwccccccccco.', 3: '.oggggccccccco..', 4: '.gssssgcccccco..', 5: '.gessssgccccco..', 6: '.gssssgcccccco..', 7: '.ogggcccccccco..', 8: '..occcccccccco..', 9: '...oyyyyyyyo....' }),
  'frog-down': at({ 0: '..ooo......ooo..', 1: '.oweeooooooeewo.', 2: '.owwwoccccowwwo.', 3: '..occcccccccco..', 4: '..occkcccckcco..', 5: '..oc........co..', 6: '..oc........co..', 7: '..occ......cco..', 8: '...oco....oco...' }),
  'frog-up': at({ 0: '..ooo......ooo..', 1: '.owwwoooooowwwo.', 2: '.owwwoccccowwwo.', 3: '..occcccccccco..', 4: '..occcccccccco..', 5: '..occcccccccco..', 6: '..occkcckcccco..', 7: '..occcccccccco..', 8: '...occcccccco...' }),
  'frog-left': at({ 0: '..ooo.ooo.......', 1: '.oeeooeeoooo....', 2: '.owwowwwocccoo..', 3: '..occcccccccco..', 4: '..ockccccccco...', 5: '..o....cccco....', 6: '..o....cccco....', 7: '..oc...cccco....', 8: '...occcccco.....' }),
  'pirate-down': at({ 0: '..oooooooooooo..', 1: '.okkkkkwwkkkkko.', 2: '.okkkkwkkwkkkko.', 3: '..okkkkkkkkkko..', 4: '...oooooooooo...', 5: '...osskssesso...' }),
  'pirate-up': at({ 0: '..oooooooooooo..', 1: '.okkkkkkkkkkkko.', 2: '.okkkkkkkkkkkko.', 3: '..okkkkkkkkkko..', 4: '...oooooooooo...' }),
  'pirate-left': at({ 0: '.oooooooooo.....', 1: 'okkkkwwkkkko....', 2: 'okkkwkkwkkkko...', 3: '.okkkkkkkkko....', 4: '..ooooooooo.....', 5: '..oskss.........' }),
  'chef-down': at({ 0: '...oo.oooo.oo...', 1: '..occoccccocco..', 2: '..occcccccccco..', 3: '...occcccccco...', 4: '...oooooooooo...' }),
  'chef-up': at({ 0: '...oo.oooo.oo...', 1: '..occoccccocco..', 2: '..occcccccccco..', 3: '...occcccccco...', 4: '...occcccccco...', 5: '...oooooooooo...' }),
  'chef-left': at({ 0: '...oo.oooo.o....', 1: '..occocccccco...', 2: '..occcccccccco..', 3: '...occcccccco...', 4: '...oooooooooo...' }),
  'ninja-down': at({ 0: '.....oooooo.....', 1: '....okkkkkko....', 2: '...okkkkkkkko...', 3: '...okkkkkkkko...', 4: '...oyyyyyyyyo...', 6: '...okkkkkkkko...', 7: '....okkkkkko....', 8: '.....okkkko.....' }),
  'ninja-up': at({ 0: '.....oooooo.....', 1: '....okkkkkko....', 2: '...okkkkkkkko...', 3: '...okkkkkkkko...', 4: '...oyyyyyyyyo...', 5: '...okkkkkkkkoyo.', 6: '...okkkkkkkko.yo', 7: '....okkkkkko....', 8: '.....okkkko.....' }),
  'ninja-left': at({ 0: '.....ooooo......', 1: '....okkkkko.....', 2: '...okkkkkkko....', 3: '...okkkkkkko....', 4: '...oyyyyyyyyo...', 6: '..okkkkkkkko....', 7: '...okkkkkko.....', 8: '......okko......' }),
}
Object.assign(LAYERS, MORE)

export type Sheet = { id: string; frames: Record<string, string[]>; layers: Record<string, string[]> }
export const DEFAULT_SHEET: Sheet = { id: 'default', frames: FRAMES, layers: LAYERS }

export const facingOf = (frame: string): 'down' | 'up' | 'left' =>
  frame.startsWith('type') || frame.includes('-up') ? 'up' : frame.includes('-left') ? 'left' : 'down'

export const HAIR_STYLES = ['short', 'long', 'spiky', 'bob', 'ponytail', 'bun', 'curly', 'mohawk', 'bald', 'afro', 'braids',
  'buzz', 'sidepart', 'quiff', 'pigtails', 'wavy'] as const
export const BEARDS = ['none', 'stubble', 'moustache', 'goatee', 'full', 'longbeard'] as const
/** Accessories, by where they are worn: one of each place at a time, and some places do not go together. */
export const ACCESSORY_GROUPS = {
  head: ['cap', 'beanie', 'crown', 'wizard', 'halo', 'party', 'flower', 'bow'],
  eyes: ['glasses', 'sunglasses'],
  ears: ['headphones'],
  neck: ['tie', 'bowtie', 'scarf', 'necklace'],
} as const
export type Accessory = (typeof ACCESSORY_GROUPS)[keyof typeof ACCESSORY_GROUPS][number]
/** Headphones only fit over a low hat or a hair clip. */
const CLASHES: [Accessory, Accessory][] = [['headphones', 'crown'], ['headphones', 'wizard'], ['headphones', 'halo'], ['headphones', 'party']]
/** Up to 0.6: one accessory, and a beard was one of them. Still read from saved looks. */
export const ACCESSORIES = ['none', 'glasses', 'cap', 'headphones', 'sunglasses', 'beanie', 'crown', 'bow', 'beard', 'tie', 'scarf', 'flower', 'wizard', 'halo'] as const

/** Costumes bring their own headwear and colours; the places they cover take no accessory and hide what is under. */
export const COSTUMES = {
  none: { label: 'None', covers: [], hides: [], colours: {} },
  cowboy: { label: 'Cowboy', covers: ['head', 'ears', 'neck'], hides: [], colours: { c: '#9a6a3a', k: '#5c3a1a', y: '#d9524f', p: '#3d5c8c', b: '#6b4a32' } },
  astronaut: { label: 'Astronaut', covers: ['head', 'eyes', 'ears', 'neck'], hides: ['hair', 'beard'], colours: { c: '#eceef4', k: '#9aa0ad', y: '#e2733a', t: '#eceef4', p: '#dfe2ea', b: '#8a909c' } },
  frog: { label: 'Frog', covers: ['head', 'ears'], hides: ['hair'], colours: { c: '#4caf68', k: '#2f6b3e', y: '#e5484d', t: '#4caf68', p: '#3a8f52', b: '#2f6b3e' } },
  pirate: { label: 'Pirate', covers: ['head', 'eyes'], hides: [], colours: { c: '#2a2430', k: '#22202a', y: '#ffd23f' } },
  chef: { label: 'Chef', covers: ['head'], hides: [], colours: { c: '#f4f1e8', k: '#c9c4b8', y: '#e5484d', t: '#f4f1e8' } },
  ninja: { label: 'Ninja', covers: ['head', 'eyes', 'ears', 'neck'], hides: ['hair', 'beard'], colours: { c: '#2a2a36', k: '#22222c', y: '#e5484d', t: '#2a2a36', p: '#22222c', b: '#1a1a22' } },
} as const satisfies Record<string, { label: string; covers: readonly (keyof typeof ACCESSORY_GROUPS)[]; hides: readonly ('hair' | 'beard')[]; colours: Record<string, string> }>
export type Costume = keyof typeof COSTUMES

export type Look = {
  skin: string; hair: string; top: string; pants: string; shoes: string; accent: string
  hairStyle: (typeof HAIR_STYLES)[number]
  /** Colour of the eyes (dark by default). */
  eyes?: string
  beard?: (typeof BEARDS)[number]
  /** Several at once, one per place (see ACCESSORY_GROUPS). */
  accessories?: Accessory[]
  costume?: Costume
  /** Looks saved before 0.7: read by `normalLook`, never written again. */
  accessory?: (typeof ACCESSORIES)[number]
}
export type FullLook = Required<Omit<Look, 'accessory'>>

export const groupOf = (a: Accessory) => (Object.keys(ACCESSORY_GROUPS) as (keyof typeof ACCESSORY_GROUPS)[])
  .find((g) => (ACCESSORY_GROUPS[g] as readonly string[]).includes(a))!
/** Whether `a` can be added to what is worn now: free place, no clash, not under the costume. */
export function fits(a: Accessory, worn: readonly Accessory[], costume: Costume = 'none') {
  const group = groupOf(a)
  if ((COSTUMES[costume].covers as readonly string[]).includes(group)) return false
  return !worn.some((w) => w !== a && (groupOf(w) === group || CLASHES.some(([x, y]) => (x === a && y === w) || (x === w && y === a))))
}
/** Puts on (or takes off) an accessory: one in its place takes the place of the one there. */
export function toggle(worn: readonly Accessory[], a: Accessory): Accessory[] {
  if (worn.includes(a)) return worn.filter((w) => w !== a)
  const rest = worn.filter((w) => groupOf(w) !== groupOf(a) && !CLASHES.some(([x, y]) => (x === a && y === w) || (x === w && y === a)))
  return [...rest, a]
}

const OUTLINE = '#1d1628'
export const EYES = OUTLINE
export const LOOK_OPTIONS = {
  skin: ['#f4cfa8', '#e3b084', '#c98d60', '#94603f', '#f7dcc6'],
  hair: ['#2c2333', '#6e4128', '#c98431', '#ead57e', '#9b3d52', '#3d5c8c', '#e4e4ec'],
  top: ['#d9524f', '#4d7fd8', '#4caf68', '#e2a63a', '#9b64c8', '#3db3b0', '#e07aa8', '#5c6372'],
  pants: ['#3b405e', '#5b4737', '#2f4b3b', '#4b4b54'],
  shoes: ['#3a2a2a', '#22222c', '#6b4a32'],
  accent: ['#e5484d', '#ffd23f', '#3db3b0', '#4d7fd8', '#e07aa8', '#f4f1e8'],
  eyes: [OUTLINE, '#5b3a22', '#3d6fb8', '#3f8f5a', '#7a8494', '#8a4fb8'],
}

/** Deterministic default look for an agent name. */
export function defaultLook(agent: string): Look {
  const h = hash(agent)
  const pick = <T,>(list: T[], shift: number) => list[(h >>> shift) % list.length]
  return { skin: pick(LOOK_OPTIONS.skin, 0), hair: pick(LOOK_OPTIONS.hair, 5), top: pick(LOOK_OPTIONS.top, 10), pants: pick(LOOK_OPTIONS.pants, 15), shoes: pick(LOOK_OPTIONS.shoes, 20),
    accent: pick(LOOK_OPTIONS.accent, 3), hairStyle: pick(HAIR_STYLES.slice(0, 3), 7), accessory: pick(ACCESSORIES.slice(0, 4), 12) }
}

/** Every field set, whatever version saved the look: one accessory and "beard" as an accessory become the new fields. */
export function normalLook(look: Look): FullLook {
  const legacy = look.accessory && look.accessory !== 'none' && look.accessory !== 'beard' ? [look.accessory as Accessory] : []
  const costume = look.costume && look.costume in COSTUMES ? look.costume : 'none'
  const worn = (look.accessories ?? legacy).filter((a, i, all) => groupOf(a) && all.indexOf(a) === i)
  return {
    skin: look.skin, hair: look.hair, top: look.top, pants: look.pants, shoes: look.shoes, accent: look.accent, hairStyle: look.hairStyle,
    eyes: look.eyes ?? EYES, beard: look.beard ?? (look.accessory === 'beard' ? 'full' : 'none'), costume,
    accessories: worn.filter((a) => fits(a, worn.filter((w) => w !== a), costume)),
  }
}

export function shade(hex: string, f = 0.72) {
  const n = parseInt(hex.slice(1), 16)
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * f))).toString(16).padStart(2, '0')
  return `#${c(n >> 16)}${c((n >> 8) & 255)}${c(n & 255)}`
}

export function paletteOf(given: Look): Record<string, string> {
  const look = normalLook(given)
  const own: Record<string, string> = COSTUMES[look.costume].colours
  const top = own.t ?? look.top, pants = own.p ?? look.pants
  return {
    o: OUTLINE, e: look.eyes, w: '#ffffff',
    s: look.skin, S: shade(look.skin, 0.82), h: look.hair, H: shade(look.hair), t: top, T: shade(top),
    p: pants, P: shade(pants), b: own.b ?? look.shoes, a: look.accent, A: shade(look.accent), g: '#bfe6ff',
    c: own.c ?? '#d8d8e0', k: own.k ?? '#55556a', y: own.y ?? '#e5484d',
  }
}

/** Problems of a sheet: every frame is 16x24 with known slots, and it has the same names as the default one. */
export function validateSheet(sheet: Sheet = DEFAULT_SHEET) {
  const slots = new Set(['.', ...Object.keys(paletteOf(defaultLook('x')))])
  const errors: string[] = []
  const check = (name: string, rows: string[]) => rows.forEach((r, i) => {
    if (r.length !== FRAME_W) errors.push(`${name} row ${i}: ${r.length} wide`)
    for (const ch of r) if (!slots.has(ch)) errors.push(`${name} row ${i}: slot "${ch}"`)
  })
  for (const name of Object.keys(DEFAULT_SHEET.frames)) {
    const rows = sheet.frames[name]
    if (!rows) errors.push(`${name}: missing`)
    else if (rows.length !== FRAME_H) errors.push(`${name}: ${rows.length} rows`)
    if (rows) check(name, rows)
  }
  for (const name of Object.keys(DEFAULT_SHEET.layers)) {
    const rows = sheet.layers[name]
    if (!rows) errors.push(`${name}: missing`)
    else if (rows.length > FRAME_H) errors.push(`${name}: ${rows.length} rows`)
    if (rows) check(name, rows)
  }
  return errors
}

/** Where each place is painted, bottom to top: the neck under the beard, glasses over it, then headphones and hats. */
const ORDER: (keyof typeof ACCESSORY_GROUPS)[] = ['neck', 'eyes', 'ears', 'head']

/** The pixel rows to paint for a frame, bottom to top: body, hair style, beard, accessories, costume. */
export function layersOf(frame: string, given: Look, sheet: Sheet = DEFAULT_SHEET): string[][] {
  const side = facingOf(frame)
  const look = normalLook(given)
  const hides: readonly string[] = COSTUMES[look.costume].hides
  const neck = look.accessories.filter((a) => groupOf(a) === 'neck')
  const rest = ORDER.slice(1).flatMap((g) => look.accessories.filter((a) => groupOf(a) === g))
  return [
    sheet.frames[frame],
    hides.includes('hair') ? undefined : sheet.layers[`${look.hairStyle}-${side}`],
    ...neck.map((a) => sheet.layers[`${a}-${side}`]),
    hides.includes('beard') || look.beard === 'none' ? undefined : sheet.layers[`${look.beard}-${side}`],
    ...rest.map((a) => sheet.layers[`${a}-${side}`]),
    look.costume === 'none' ? undefined : sheet.layers[`${look.costume}-${side}`],
  ].filter((l): l is string[] => !!l && l.length > 0)
}

type Canvas = HTMLCanvasElement | OffscreenCanvas
const cache = new Map<string, Canvas>()

function makeCanvas(w: number, h: number): Canvas | null {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h)
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

/** A frame painted with a look at twice the grid's size, cached. Returns null where canvas is unavailable (tests). */
export function frameCanvas(frame: string, look: Look, sheet: Sheet = DEFAULT_SHEET): Canvas | null {
  const n = normalLook(look)
  const k = `${sheet.id}|${frame}|${Object.values(paletteOf(n)).join()}|${n.hairStyle}|${n.beard}|${n.accessories.join('+')}|${n.costume}`
  const hit = cache.get(k)
  if (hit) return hit
  const cv = makeCanvas(FRAME_W * DETAIL, FRAME_H * DETAIL)
  const ctx = cv?.getContext('2d') as CanvasRenderingContext2D | null
  if (!cv || !ctx) return null
  const pal = refinedPalette(paletteOf(look), shade)
  refine(flatten(layersOf(frame, look, sheet))).forEach((row, y) => [...row].forEach((ch, x) => {
    if (ch === '.') return
    ctx.fillStyle = pal[ch]
    ctx.fillRect(x, y, 1, 1)
  }))
  if (cache.size > 2000) cache.clear()
  cache.set(k, cv)
  return cv
}
