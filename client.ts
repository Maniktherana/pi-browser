import { fork } from 'node:child_process'
import { mkdir, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { request } from 'node:http'
import { join } from 'node:path'
import type { JsonValue } from '@earendil-works/pi-ai'
import { actions, invoke } from './actions.ts'
import { BrowserSession, webURL } from './browser.ts'
import type { Method } from './index.ts'

// A detached browser must not inherit the agent's API keys or terminal identity.
function browserEnvironment() {
  const keys = [
    'HOME',
    'USER',
    'LOGNAME',
    'PATH',
    'TMPDIR',
    'LANG',
    'DISPLAY',
    'XAUTHORITY',
    'WAYLAND_DISPLAY',
    'XDG_RUNTIME_DIR',
    'DBUS_SESSION_BUS_ADDRESS',
    'PLAYWRIGHT_BROWSERS_PATH',
    'PI_BROWSER_CHANNEL',
    'PI_BROWSER_HEADED',
  ]
  return Object.fromEntries(keys.map((key) => [key, process.env[key]]))
}

function start(directory: string) {
  return new Promise<void>((resolve, reject) => {
    const worker = fork(new URL('./worker.ts', import.meta.url), [directory], {
      detached: true,
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      execArgv: [],
      cwd: directory,
      env: browserEnvironment(),
    })
    worker.unref()
    worker.once('error', reject)
    worker.once('exit', (code) => reject(new Error(`Browser worker exited before startup (${code}).`)))
    worker.once('message', (message: { error?: string }) => {
      worker.disconnect()
      if (message.error) reject(new Error(message.error))
      else resolve()
    })
  })
}

function send(socketPath: string, method: Method | 'quit', args: object, signal?: AbortSignal) {
  return new Promise<JsonValue>((resolve, reject) => {
    const req = request({ socketPath, method: 'POST', path: '/' + method, agent: false, signal }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => {
        body += chunk
      })
      res.on('error', reject)
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error(body))
        try {
          resolve(JSON.parse(body))
        } catch (error) {
          reject(error)
        }
      })
    })
    req.on('error', reject)
    req.end(JSON.stringify(args))
  })
}

export class BrowserClient {
  private readonly temporary?: BrowserSession
  private readonly directory: string
  private starting?: Promise<void>
  private readonly thread: string
  readonly profile: string

  constructor(
    thread: string,
    profile = process.env.PI_BROWSER_PROFILE || 'default',
    root = join(homedir(), '.pi', 'browser'),
  ) {
    if (!/^[a-zA-Z0-9_-]{1,32}$/.test(profile))
      throw new Error('Use 1–32 letters, numbers, underscores or hyphens for PI_BROWSER_PROFILE.')
    this.thread = thread
    this.profile = profile
    this.directory = join(root, profile)
    if (profile === 'temporary') this.temporary = new BrowserSession()
  }

  async call(method: Method | 'quit', args: object, signal?: AbortSignal): Promise<JsonValue> {
    if (this.temporary) {
      if (method === 'quit') {
        await this.disconnect()
        return true
      }
      return invoke(actions(this.temporary, this.thread), method, args, signal)
    }
    if (method === 'open' && 'url' in args) webURL(String(args.url))
    if (process.platform === 'win32')
      throw new Error('Persistent profiles require macOS or Linux. Use /browser-profile temporary.')
    const socket = join(this.directory, 'control.sock')
    if (Buffer.byteLength(socket) > 103)
      throw new Error('Browser socket path is too long. Use a shorter profile name.')
    const payload = { thread: this.thread, args }
    try {
      return await send(socket, method, payload, signal)
    } catch (error) {
      // Retry only a failed connection, never a request that Chrome might have acted on.
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ECONNREFUSED') throw error
      if (method === 'tabs') return []
      if (method === 'quit') return false
      if (method !== 'open') throw new Error('Chrome is closed. Open a new tab first.')
      this.starting ??= this.launch(socket, code === 'ECONNREFUSED').finally(() => {
        this.starting = undefined
      })
      await this.starting
      return send(socket, method, payload, signal)
    }
  }

  private async launch(socket: string, stale: boolean) {
    await mkdir(this.directory, { recursive: true, mode: 0o700 })
    if (stale) await unlink(socket)
    await start(this.directory)
  }

  async disconnect() {
    await this.temporary?.shutdown()
  }
}
