import crypto from 'node:crypto'
import fs from 'node:fs'

// Windows has no such file.
const system = fs.existsSync('/dev/urandom') ? fs.openSync('/dev/urandom', 'r') : null

/**
 * Random bytes straight from the system. Node.js makes its own from a state that it renews once an hour. A host that
 * wakes a saved copy of a started Node.js brings back the same state every time, and with it the same numbers.
 */
export function randomBytes(size: number): Buffer {
  if (system === null) return crypto.randomBytes(size)
  const bytes = Buffer.alloc(size)
  for (let done = 0; done < size; ) {
    const got = fs.readSync(system, bytes, done, size - done, null)
    if (!got) throw new Error('The system gives no random numbers')
    done += got
  }
  return bytes
}
