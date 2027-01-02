import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it } from 'node:test'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'

const exec = promisify(execFile)
const root = fileURLToPath(new URL('../', import.meta.url))

it('native requests do not keep the cookie a gateway answers with (zennotesios#131)', {
  skip: process.platform !== 'darwin', timeout: 180_000
}, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'native-request-cookies-'))
  const seen = {}
  const server = createServer((request, response) => {
    seen[request.url] = request.headers.cookie ?? null
    response.writeHead(200, { 'set-cookie': 'gateway=made-up; Path=/' }).end()
  }).listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const binary = join(directory, 'tests')
    await exec('xcrun', ['swiftc', 'ios/App/App/NativeRequestCookies.swift', 'tooling/native-request-cookies-tests.swift',
      '-o', binary], { cwd: root })
    // Its cookie file goes to the temporary folder, not to this Mac's Library.
    await exec(binary, [`http://127.0.0.1:${server.address().port}/`], {
      env: { ...process.env, CFFIXED_USER_HOME: directory }, timeout: 60_000
    })
    assert.deepEqual(seen, {
      // Shows that a kept cookie would have been seen.
      '/before': 'earlier=1',
      '/first-shared': null, '/second-shared': null, '/first-default': null, '/second-default': null
    })
  } finally {
    server.close()
    await rm(directory, { recursive: true, force: true })
  }
})

it('is turned off after Capacitor allows all cookies, before the page loads', () => {
  const controller = readFileSync(join(root, 'ios/App/App/ZNViewController.swift'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  // The first statement: not commented out, deferred or under a condition.
  assert.match(controller, /func capacitorDidLoad\(\) \{\s*NativeRequestCookies\.turnOff\(\)\s*\n/)
})
