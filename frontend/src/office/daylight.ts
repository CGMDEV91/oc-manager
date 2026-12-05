/** The room follows the clock of this computer. */
export type Phase = 'morning' | 'day' | 'evening' | 'night'

export const PHASES: { value: Phase; label: string }[] = [
  { value: 'morning', label: 'Morning' }, { value: 'day', label: 'Day' }, { value: 'evening', label: 'Evening' }, { value: 'night', label: 'Night' },
]

export const phaseOf = (hour: number): Phase => (hour >= 6 && hour < 9 ? 'morning' : hour >= 9 && hour < 18 ? 'day' : hour >= 18 && hour < 21 ? 'evening' : 'night')

/** Colour laid over the room; light enough to keep everything readable. */
export const TINT: Record<Phase, string | null> = {
  morning: 'rgba(255, 190, 120, 0.12)', day: null, evening: 'rgba(255, 120, 60, 0.18)', night: 'rgba(20, 30, 90, 0.34)',
}
