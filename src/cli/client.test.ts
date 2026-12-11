import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { INTAKE_VERSION } from '../engine/intake/protocol'
import { intakeEndpoint } from '../engine/intake/endpoint'
import { IntakeRequestError, request, VersionMismatchError } from './client'

let tmp: string
let server: net.Server

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mainbus-cli-'))
})
afterEach(async () => {
  await new Promise((r) => server.close(r))
  fs.rmSync(tmp, { recursive: true, force: true })
})

async function reply(error: unknown): Promise<unknown> {
  const endpoint = intakeEndpoint(tmp)
  server = net.createServer((socket) => {
    socket.on('data', () => socket.write(`${JSON.stringify({ id: 1, error })}\n`))
  })
  await new Promise<void>((r) => server.listen(endpoint, r))
  return request({ endpoint, homeRoot: tmp }, 'list', {}).catch((e) => e)
}

describe('request errors', () => {
  it('maps a newer app protocol to "update the CLI"', async () => {
    const err = await reply({ code: 'version_mismatch', protocol: INTAKE_VERSION + 1, message: 'x' })
    expect(err).toBeInstanceOf(VersionMismatchError)
    expect((err as VersionMismatchError).update).toBe('cli')
    expect((err as Error).message).toContain('Update the mainbus CLI')
  })
  it('maps an older app protocol to "update the app"', async () => {
    const err = await reply({ code: 'version_mismatch', protocol: INTAKE_VERSION - 1, message: 'x' })
    expect(err).toBeInstanceOf(VersionMismatchError)
    expect((err as VersionMismatchError).update).toBe('app')
    expect((err as Error).message).toContain('Update Mainbus')
  })
  it('recognizes the legacy bad_request reply', async () => {
    const err = await reply({ code: 'bad_request', message: `Unsupported protocol version: expected v ${INTAKE_VERSION + 1}` })
    expect(err).toBeInstanceOf(VersionMismatchError)
    expect((err as VersionMismatchError).update).toBe('cli')
  })
  it('leaves an ordinary bad_request alone', async () => {
    const err = await reply({ code: 'bad_request', message: 'Expected something' })
    expect(err).toBeInstanceOf(IntakeRequestError)
    expect(err).not.toBeInstanceOf(VersionMismatchError)
  })
})
