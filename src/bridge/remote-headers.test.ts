import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { it } from 'node:test'
import { loadMobileModule } from '../../tooling/load-mobile-module.ts'

// Extra headers for a self-hosted server behind an access gateway (#131).
// The package stores and sends them (its remote-headers.test.ts); this is the
// iPhone's side: that they go to the Keychain and out through CapacitorHttp.

const SECRET = 'made-up-secret'
const HEADERS = [
  { name: 'CF-Access-Client-Id', value: 'made-up-id.access' },
  { name: 'CF-Access-Client-Secret', value: SECRET }
]

async function app() {
  const keychain = new Map<string, string>()
  const preferences = new Map<string, string>()
  const requests: Array<{ url: string; headers: Record<string, string>; disableRedirects?: boolean }> = []
  let prefix = 'capacitor-storage_'
  let access: unknown = null
  const api = await loadMobileModule([
    './src/bridge/host.ts',
    '@zennotes/portable-vault/host',
    '@zennotes/portable-vault/bridge'
  ], {
    '@capacitor/core': {
      Capacitor: { isNativePlatform: () => true },
      CapacitorHttp: {
        request: async (options: (typeof requests)[number]) => {
          requests.push(options)
          return { status: 200, headers: { 'content-type': 'application/json' }, data: {} }
        }
      }
    },
    '@capacitor/app': { App: {} },
    '@capacitor/clipboard': { Clipboard: {} },
    '@capacitor/filesystem': { Directory: {}, Encoding: {}, Filesystem: {} },
    '@capacitor/preferences': {
      Preferences: {
        get: async ({ key }: { key: string }) => ({ value: preferences.get(key) ?? null }),
        set: async ({ key, value }: { key: string; value: string }) => { preferences.set(key, value) },
        remove: async ({ key }: { key: string }) => { preferences.delete(key) }
      }
    },
    '@capacitor/share': { Share: {} },
    '@aparajita/capacitor-secure-storage': {
      KeychainAccess: { whenUnlockedThisDeviceOnly: 'device-only' },
      SecureStorage: {
        setKeyPrefix: async (next: string) => { prefix = next },
        setSynchronize: async (sync: boolean) => { assert.equal(sync, false) },
        setDefaultKeychainAccess: async (next: unknown) => { access = next },
        getItem: async (key: string) => keychain.get(prefix + key) ?? null,
        setItem: async (key: string, value: string) => { keychain.set(prefix + key, value) },
        removeItem: async (key: string) => keychain.delete(prefix + key),
        keys: async () => [...keychain.keys()]
      }
    },
    '../viewport': { isPhoneDevice: () => true },
    './background-sync': { leaveApp: () => {}, returnToApp: () => {} },
    './native-fs': { isNotFoundError: () => false, putFile: async () => ({ status: 200 }) }
  })
  const bridge = api.createPortableBridge({ ...api.iphoneHost, vaults: {} })
  return { bridge, keychain, preferences, requests, access: () => access }
}

it('keeps the values in this device\'s Keychain and out of preferences', async () => {
  const { bridge, keychain, preferences, access } = await app()
  assert.equal(bridge.getCapabilities().supportsRemoteHeaders, true)
  const saved = await bridge.saveRemoteWorkspaceProfile({ baseUrl: 'https://notes.example.test', headers: HEADERS })
  assert.deepEqual([...keychain.keys()], [`zennotes.cloud.remote-headers.${saved.id}`])
  assert.ok([...keychain.values()][0]!.includes(SECRET))
  assert.equal(access(), 'device-only')
  assert.ok(![...preferences.values()].join('').includes(SECRET))
  await bridge.deleteRemoteWorkspaceProfile(saved.id)
  assert.equal(keychain.size, 0)
})

it('sends them on the native request, which may not follow a redirect with them', async () => {
  const { bridge, requests } = await app()
  await bridge.connectRemoteWorkspace('https://notes.example.test', null, HEADERS)
  await bridge.disconnectRemoteWorkspace().catch(() => {})
  assert.ok(requests.length >= 2)
  for (const request of requests) {
    assert.equal(request.headers['CF-Access-Client-Secret'], SECRET)
    assert.equal(request.disableRedirects, true)
    assert.equal(request.headers['Cache-Control'], 'no-store')
  }
})

// URLSession caches an answer on disk with its request's headers, the server
// token's too, which no test here can see. Seen and checked on a simulator.
it('the native side keeps no answers on disk, and removes the ones it had', () => {
  const delegate = readFileSync(new URL('../../ios/App/App/AppDelegate.swift', import.meta.url), 'utf8')
  const launch = delegate.slice(delegate.indexOf('didFinishLaunchingWithOptions'))
  assert.match(launch, /^[^}]*keepResponsesOffDisk\(\)/)
  assert.match(delegate, /URLCache\.shared = URLCache\(memoryCapacity: [^)]*diskCapacity: 0\)/)
  for (const file of ['Cache.db', 'Cache.db-wal', 'Cache.db-shm', 'fsCachedData']) {
    assert.ok(delegate.includes(`"${file}"`), file)
  }
})

// Settings has no saved servers on a phone, so this sheet is the only way in.
it('the Vaults sheet edits a saved server', () => {
  const drawer = readFileSync(new URL('../ui-mobile/MobileDrawer.tsx', import.meta.url), 'utf8')
  assert.match(drawer, /editRemoteProfile\(id\)[\s\S]*?Edit Connection…/)
})
