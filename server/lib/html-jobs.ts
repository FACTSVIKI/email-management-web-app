import os from 'node:os'
import { Worker } from 'node:worker_threads'
import type { Answer } from './html-worker.ts'
import type { jobs } from './html.ts'
import { config } from '../config.ts'
import { AppError } from './errors.ts'

/**
 * Takes HTML apart in threads of its own. A message can be made to keep a parser busy for minutes,
 * and one such message must neither stop the app for everyone else nor use up its memory.
 */
type Jobs = typeof jobs
interface Job { name: string; args: unknown[]; limit: number; done: (value: unknown) => void; failed: (error: Error) => void }

// Shared hosting shows every processor of the machine, but only lets one site use a small part of it.
const MOST = config.hosted ? 1 : Math.max(1, Math.min(3, os.availableParallelism() - 1))
const MEMORY = config.hosted ? 256 : 512
const LIMIT = 10_000
const fromSource = import.meta.url.endsWith('.ts')
const file = new URL(fromSource ? './html-worker.ts' : './html-worker.js', import.meta.url)

const waiting: Job[] = []
const idle: Worker[] = []
let running = 0

const tooComplex = () => new AppError(422, 'too_complex', 'This HTML is too tangled or too large to work with. Use a simpler version, or paste it as plain text.')
export const isTooComplex = (error: unknown): boolean => error instanceof AppError && error.code === 'too_complex'

function start(): Worker {
  const worker = new Worker(file, { execArgv: fromSource ? ['--import', 'tsx'] : [], resourceLimits: { maxOldGenerationSizeMb: MEMORY, stackSizeMb: 4 } })
  running++
  worker.on('error', () => {})
  worker.once('exit', () => {
    running--
    if (idle.includes(worker)) idle.splice(idle.indexOf(worker), 1)
    next()
  })
  return worker
}

function next(): void {
  while (waiting.length && (idle.length || running < MOST)) run(idle.pop() ?? start(), waiting.shift()!)
}

function run(worker: Worker, job: Job): void {
  const settle = (act: () => void, usable: boolean) => {
    clearTimeout(timer)
    worker.off('message', answered).off('error', broke).off('exit', left)
    if (usable) {
      // Waiting for work must not keep the program from ending.
      worker.unref()
      idle.push(worker)
    } else void worker.terminate()
    act()
    next()
  }
  const answered = (answer: Answer) => settle(() => ('value' in answer ? job.done(answer.value) : job.failed('tooComplex' in answer ? tooComplex() : new Error(answer.problem))), true)
  const broke = (error: unknown) => settle(() => job.failed((error as NodeJS.ErrnoException).code === 'ERR_WORKER_OUT_OF_MEMORY' ? tooComplex() : (error as Error)), false)
  const left = () => settle(() => job.failed(new Error('The HTML helper stopped by itself.')), false)
  const timer = setTimeout(() => settle(() => job.failed(tooComplex()), false), job.limit)
  worker.ref()
  worker.on('message', answered).on('error', broke).on('exit', left)
  worker.postMessage({ name: job.name, args: job.args })
}

export const inHelper = <K extends keyof Jobs>(name: K, args: Parameters<Jobs[K]>, limit = LIMIT): Promise<ReturnType<Jobs[K]>> =>
  new Promise((done, failed) => {
    waiting.push({ name, args, limit, done: done as (value: unknown) => void, failed })
    next()
  })

export const html = {
  cleanMail: (...args: Parameters<Jobs['cleanMail']>) => inHelper('cleanMail', args),
  cleanTemplate: (...args: Parameters<Jobs['cleanTemplate']>) => inHelper('cleanTemplate', args),
  quote: (...args: Parameters<Jobs['quote']>) => inHelper('quote', args),
  localPictures: (...args: Parameters<Jobs['localPictures']>) => inHelper('localPictures', args),
  prepareOutgoing: (...args: Parameters<Jobs['prepareOutgoing']>) => inHelper('prepareOutgoing', args),
  outline: (...args: Parameters<Jobs['outline']>) => inHelper('outline', args),
  importPage: (...args: Parameters<Jobs['importPage']>) => inHelper('importPage', args),
}
