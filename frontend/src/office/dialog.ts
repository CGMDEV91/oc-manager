/** Bottom dialog box: lines are typed letter by letter, held, then the next one comes; the box hides when idle.
 *  Only the latest few lines wait: stale narration is dropped, never replayed. */
export const CHARS_PER_S = 40
export const HOLD_MS = 1500
export const HIDE_AFTER_MS = 4000
export const MAX_QUEUE = 3

export type DialogView = { text: string; shown: number; visible: boolean }

export class DialogQueue implements DialogView {
  text = ''
  shown = 0
  visible = false
  private queue: string[] = []
  private since = 0
  private doneAt = 0

  push(text: string) {
    this.queue.push(text)
    if (this.queue.length > MAX_QUEUE) this.queue.splice(0, this.queue.length - MAX_QUEUE)
  }

  get pending() { return this.queue.length }

  update(now: number, instant = false) {
    if (this.visible && this.shown < this.text.length) {
      this.shown = instant ? this.text.length : Math.min(this.text.length, Math.floor(((now - this.since) / 1000) * CHARS_PER_S))
      if (this.shown >= this.text.length) this.doneAt = now
      return
    }
    if (this.queue.length && (!this.visible || now - this.doneAt >= HOLD_MS)) {
      this.text = this.queue.shift()!
      this.shown = instant ? this.text.length : 0
      this.visible = true
      this.since = now
      this.doneAt = now
      return
    }
    if (this.visible && now - this.doneAt >= HIDE_AFTER_MS) this.visible = false
  }
}
