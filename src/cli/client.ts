import net from 'node:net'
import {
  INTAKE_VERSION,
  type IntakeError,
  type IntakeErrorCode,
  type IntakeMethod,
  type IntakeReply,
  type IntakeResults,
  versionMismatchMessage
} from '../engine/intake/protocol'

/** Nothing is listening on the endpoint: the app for this data home isn't running. */
export class NotRunningError extends Error {
  constructor(readonly homeRoot: string) {
    super(`Mainbus isn't running (data home: ${homeRoot}). Start it and try again.`)
    this.name = 'NotRunningError'
  }
}

/** The app answered with an error. */
export class IntakeRequestError extends Error {
  readonly code: IntakeErrorCode
  readonly field: string | undefined
  constructor(error: IntakeError) {
    super(error.message)
    this.name = 'IntakeRequestError'
    this.code = error.code
    this.field = error.field
  }
}

/** The CLI and the app speak different intake protocol versions; `update` says which side is behind. */
export class VersionMismatchError extends IntakeRequestError {
  readonly cliProtocol = INTAKE_VERSION
  readonly update: 'cli' | 'app'
  constructor(
    readonly appProtocol: number,
    error: IntakeError
  ) {
    super({ ...error, message: versionMismatchMessage(INTAKE_VERSION, appProtocol) })
    this.name = 'VersionMismatchError'
    this.update = INTAKE_VERSION < appProtocol ? 'cli' : 'app'
  }
}

const LEGACY_MISMATCH = /^Unsupported protocol version: expected v (\d+)$/

function toRequestError(error: IntakeError): IntakeRequestError {
  if (error.code === 'version_mismatch' && typeof error.protocol === 'number' && error.protocol !== INTAKE_VERSION) {
    return new VersionMismatchError(error.protocol, error)
  }
  // Apps built before the version_mismatch code answered with a plain bad_request.
  const legacy = error.code === 'bad_request' ? LEGACY_MISMATCH.exec(error.message) : null
  if (legacy && Number(legacy[1]) !== INTAKE_VERSION) return new VersionMismatchError(Number(legacy[1]), error)
  return new IntakeRequestError(error)
}

const NOT_LISTENING = new Set(['ENOENT', 'ECONNREFUSED'])

export interface IntakeTarget {
  endpoint: string
  /** Named in the "isn't running" message. */
  homeRoot: string
}

/**
 * Sends one request over a fresh connection and resolves with its result. Never starts the app:
 * with nothing listening it rejects at once with NotRunningError.
 */
export function request<M extends IntakeMethod>(
  target: IntakeTarget,
  method: M,
  params: unknown,
  timeoutMs = 30_000
): Promise<IntakeResults[M]> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(target.endpoint)
    let buffer = ''
    let settled = false
    const settle = (fn: () => void): void => {
      if (settled) return
      settled = true
      socket.destroy()
      fn()
    }

    socket.setTimeout(timeoutMs, () => settle(() => reject(new Error('Mainbus did not answer in time'))))
    socket.on('error', (error: NodeJS.ErrnoException) =>
      settle(() => reject(error.code && NOT_LISTENING.has(error.code) ? new NotRunningError(target.homeRoot) : error))
    )
    socket.on('connect', () => {
      socket.write(`${JSON.stringify({ v: INTAKE_VERSION, id: 1, method, params })}\n`)
    })
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => {
      buffer += chunk
      const end = buffer.indexOf('\n')
      if (end === -1) return
      settle(() => {
        try {
          const reply = JSON.parse(buffer.slice(0, end)) as IntakeReply
          if ('error' in reply) reject(toRequestError(reply.error))
          else resolve(reply.result as IntakeResults[M])
        } catch {
          reject(new Error('Mainbus sent a reply that could not be read'))
        }
      })
    })
    socket.on('close', () => settle(() => reject(new Error('Mainbus closed the connection without answering'))))
  })
}
