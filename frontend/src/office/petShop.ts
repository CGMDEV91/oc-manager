/** What the pet can wear, eat and learn: names for the care window. Prices come from the server (`state.prices`); the
 *  demo pet uses `PRICES` below, which match backend/app/services/pet_care.py. Everything here is a look, nothing more. */
export type Slot = 'hat' | 'neck' | 'face' | 'room' | 'toy'

export const SLOTS: { id: Slot; label: string; icon: string }[] = [
  { id: 'hat', label: 'Hats', icon: '🎩' }, { id: 'neck', label: 'Neck', icon: '🎀' }, { id: 'face', label: 'Glasses', icon: '👓' },
  { id: 'room', label: 'Rooms', icon: '🏠' }, { id: 'toy', label: 'Toys', icon: '🧸' },
]

export const ITEMS: { id: string; slot: Slot; label: string }[] = [
  { id: 'hat_cap', slot: 'hat', label: 'Cap' }, { id: 'hat_party', slot: 'hat', label: 'Party hat' }, { id: 'hat_crown', slot: 'hat', label: 'Crown' },
  { id: 'hat_wizard', slot: 'hat', label: 'Wizard hat' }, { id: 'hat_chef', slot: 'hat', label: 'Chef hat' }, { id: 'hat_halo', slot: 'hat', label: 'Halo' }, { id: 'hat_flower', slot: 'hat', label: 'Flowers' },
  { id: 'neck_bow', slot: 'neck', label: 'Bow' }, { id: 'neck_scarf', slot: 'neck', label: 'Scarf' }, { id: 'neck_bell', slot: 'neck', label: 'Bell' }, { id: 'neck_tie', slot: 'neck', label: 'Tie' },
  { id: 'face_round', slot: 'face', label: 'Round glasses' }, { id: 'face_shades', slot: 'face', label: 'Shades' }, { id: 'face_heart', slot: 'face', label: 'Heart glasses' }, { id: 'face_star', slot: 'face', label: 'Star glasses' },
  { id: 'room_garden', slot: 'room', label: 'Garden' }, { id: 'room_beach', slot: 'room', label: 'Beach' }, { id: 'room_space', slot: 'room', label: 'Space' },
  { id: 'toy_duck', slot: 'toy', label: 'Rubber duck' }, { id: 'toy_plush', slot: 'toy', label: 'Plush' },
]
export const PRICES: Record<string, number> = {
  hat_cap: 10, hat_party: 15, hat_crown: 25, hat_wizard: 20, hat_chef: 12, hat_halo: 30, hat_flower: 12,
  neck_bow: 8, neck_scarf: 12, neck_bell: 8, neck_tie: 10, face_round: 12, face_shades: 20, face_heart: 15, face_star: 15,
  room_garden: 20, room_beach: 20, room_space: 30, toy_duck: 10, toy_plush: 15,
}
export const itemLabel = (id: string) => ITEMS.find((i) => i.id === id)?.label ?? id

export const FOODS: { id: string; label: string; icon: string }[] = [
  { id: 'biscuit', label: 'Biscuit', icon: '🍪' }, { id: 'fish', label: 'Fish', icon: '🐟' }, { id: 'berry', label: 'Berries', icon: '🍓' },
]

/** The tricks, and the gesture that teaches each one (see stage/gesture.ts). */
export const TRICKS: { id: string; label: string; gesture: string }[] = [
  { id: 'sit', label: 'Sit', gesture: 'swipe down' }, { id: 'high_five', label: 'High five', gesture: 'swipe up' },
  { id: 'spin', label: 'Spin', gesture: 'draw a circle' }, { id: 'roll_over', label: 'Roll over', gesture: 'draw a zigzag' },
  { id: 'bow', label: 'Bow', gesture: 'swipe sideways' },
]

export const PLACE_LABEL: Record<string, string> = { park: 'the park', beach: 'the beach', rooftop: 'the rooftop' }
export const MILESTONES: Record<string, string> = {
  first_trick: 'Learned its first trick', first_accessory: 'Got its first accessory', first_walk: 'Went on its first walk',
  first_present: 'Found its first present', grew_young: 'Grew into a young pet', grew_adult: 'Grew up',
}
export const STAGE_LABEL: Record<string, string> = { baby: 'Baby', young: 'Young', adult: 'Adult' }
