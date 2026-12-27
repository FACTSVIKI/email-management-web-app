/**
 * Hosting companies limit how many connections an account may have open, and don't tell the app how many. So everyone who
 * needs a connection takes a place here first. When the server refuses one, there are fewer places from then on and the
 * others wait their turn. After a while one more is tried again, as something else may have used up the connections.
 */
export class Places {
  private readonly most: number
  private readonly calm: number
  private readonly waiting: (() => void)[] = []
  private open: number
  private taken = 0
  private changedAt = 0

  constructor(most: number, calm = 60_000) {
    this.most = this.open = most
    this.calm = calm
  }

  async enter(): Promise<void> {
    if (this.open < this.most && Date.now() - this.changedAt >= this.calm) this.change(this.open + 1)
    if (this.taken < this.open) this.taken++
    // Whoever leaves hands over the place, so it stays taken.
    else await new Promise<void>((resolve) => this.waiting.push(resolve))
  }

  leave(): void {
    const next = this.taken <= this.open ? this.waiting.shift() : undefined
    if (next) next()
    else this.taken--
  }

  /** Called by someone who has a place and was turned away by the server. */
  refused(): void {
    this.change(Math.max(1, Math.min(this.open, this.taken - 1)))
  }

  private change(open: number): void {
    this.open = open
    this.changedAt = Date.now()
  }
}
