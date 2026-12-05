/** Rooms available in the Office tab. A new room is a JSON file listed here. */
import type { Scene } from '../types'
import garden from './garden.json'
import night from './night.json'
import office from './office.json'

export const SCENES = [office, night, garden] as Scene[]
export const sceneById = (id: string) => SCENES.find((s) => s.id === id) ?? SCENES[0]
