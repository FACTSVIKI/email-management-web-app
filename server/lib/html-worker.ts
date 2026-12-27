import { parentPort } from 'node:worker_threads'
import { TooComplex } from './dom.ts'
import { jobs } from './html.ts'

export type Answer = { value: unknown } | { tooComplex: true } | { problem: string }

parentPort!.on('message', ({ name, args }: { name: keyof typeof jobs; args: unknown[] }) => {
  let answer: Answer
  try {
    answer = { value: (jobs[name] as (...args: unknown[]) => unknown)(...args) }
  } catch (error) {
    answer = error instanceof TooComplex || error instanceof RangeError ? { tooComplex: true } : { problem: String((error as Error).stack ?? error) }
  }
  parentPort!.postMessage(answer)
})
