/** What each level gives. Everything that existed before levels stays free; only these are earned.
 *  Hair and accessories follow the level of that agent, rooms the highest level of any agent. */
export type Reward = { kind: 'hairStyle' | 'accessory' | 'scene'; value: string; label: string; level: number }

export const REWARDS: Reward[] = [
  { kind: 'accessory', value: 'flower', label: 'Flower', level: 2 },
  { kind: 'hairStyle', value: 'afro', label: 'Afro hair', level: 3 },
  { kind: 'scene', value: 'arcade', label: 'Arcade room', level: 3 },
  { kind: 'accessory', value: 'wizard', label: 'Wizard hat', level: 4 },
  { kind: 'hairStyle', value: 'braids', label: 'Braids', level: 5 },
  { kind: 'scene', value: 'autumn', label: 'Autumn terrace room', level: 5 },
  { kind: 'accessory', value: 'halo', label: 'Halo', level: 6 },
]

export const isUnlocked = (kind: Reward['kind'], value: string, level: number) =>
  !REWARDS.some((r) => r.kind === kind && r.value === value && r.level > level)
