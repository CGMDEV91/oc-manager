/** Rooms available in the Office tab. A new room is a JSON file listed here. */
import type { Scene } from '../types'
import beach from './beach.json'
import cabin from './cabin.json'
import forest from './forest.json'
import garden from './garden.json'
import night from './night.json'
import office from './office.json'
import space from './space.json'

export const SCENES = [office, night, garden, beach, space, cabin, forest] as Scene[]
export const sceneById = (id: string) => SCENES.find((s) => s.id === id) ?? SCENES[0]
