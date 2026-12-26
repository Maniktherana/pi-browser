import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type BrowserContext, type Locator, type Page } from 'playwright-core'

export function webURL(input: string) {
  const url = new URL(input)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Use an HTTP(S) URL without embedded credentials.')
  }
  return url.href
}

export class BrowserSession {
  private context?: Promise<BrowserContext>
  private pages = new Map<string, Page>()
  private logs = new WeakMap<Page, string[]>()
  private owners = new WeakMap<Page, string>()

  private initial?: Page
  private readonly directory: string
  private readonly onClose?: () => void

  constructor(directory = '', onClose?: () => void) {
    this.directory = directory
    this.onClose = onClose
  }

  private async launch() {
    const headless = process.env.PI_BROWSER_HEADED === '0'
    const directory = this.directory || (await mkdtemp(join(tmpdir(), 'pi-chrome-')))
    const cleanup = async () => {
      if (!this.directory) await rm(directory, { recursive: true, force: true, maxRetries: 5 })
    }
    // Playwright's persistent launch opens and waits for a foreground about:blank.
    // Skipping that startup path also means supplying the profile and pipe ourselves.
    const context = await chromium
      .launchPersistentContext(directory, {
        channel: process.env.PI_BROWSER_CHANNEL || 'chrome',
        headless,
        ...(!headless && {
          ignoreDefaultArgs: true,
          args: [
            `--user-data-dir=${directory}`,
            '--remote-debugging-pipe',
            '--no-startup-window',
            '--no-first-run',
            '--no-default-browser-check',
            '--enable-automation',
            '--disable-sync',
            // Match Playwright's profile storage in headless mode and avoid native keychain prompts.
            '--use-mock-keychain',
            '--password-store=basic',
            '--disable-popup-blocking',
            '--disable-backgrounding-occluded-windows',
            '--disable-background-timer-throttling',
            '--disable-renderer-backgrounding',
          ],
        }),
        viewport: { width: 1280, height: 800 },
        acceptDownloads: false,
      })
      .catch(async (error) => {
        await cleanup()
        throw error
      })
    context.once('close', cleanup)
    context.setDefaultTimeout(5000)
    context.setDefaultNavigationTimeout(15000)
    context.once('close', () => {
      this.context = undefined
      this.initial = undefined
      this.pages.clear()
      this.onClose?.()
    })
    const track = (page: Page) => {
      const id = randomUUID().slice(0, 12)
      this.pages.set(id, page)
      page.on('popup', (popup) => {
        const owner = this.owners.get(page)
        if (owner) this.owners.set(popup, owner)
      })
      page.once('close', () => {
        this.pages.delete(id)
        if (!this.pages.size && this.onClose) void context.close()
      })
      const entries: string[] = []
      this.logs.set(page, entries)
      function record(message: string) {
        entries.push(message.slice(0, 1500))
        if (entries.length > 100) entries.shift()
      }
      page.on('console', (msg) => record(`${msg.type()}: ${msg.text()}`))
      page.on('pageerror', (e) => record(`error: ${e.message}`))
    }
    context.on('page', track)
    for (const page of context.pages()) track(page)
    this.initial = context.pages().find((page) => page.url() === 'about:blank')
    return context
  }

  private async open(url: string, thread: string) {
    const href = webURL(url)
    this.context ??= this.launch().catch((error) => {
      this.context = undefined
      this.onClose?.()
      throw error
    })
    const context = await this.context
    const initial = this.initial
    this.initial = undefined
    const page =
      initial && !initial.isClosed() && initial.url() === 'about:blank'
        ? initial
        : await context.newPage({ background: true })
    this.owners.set(page, thread)
    try {
      await page.goto(href, { waitUntil: 'domcontentloaded' })
      const entry = [...this.pages].find(([, p]) => p === page)
      if (!entry) throw new Error('Tab closed during navigation.')
      const [tab] = entry
      return this.info(tab, page)
    } catch (error) {
      await page.close()
      throw error
    }
  }

  private async info(tab: string, page: Page) {
    return { tab, title: await page.title(), url: page.url(), viewport: page.viewportSize() }
  }

  forThread(thread: string) {
    const page = (tab: string) => {
      const current = this.pages.get(tab)
      if (!current || this.owners.get(current) !== thread)
        throw new Error('Unknown or closed tab. Call tabs({}) to list this thread’s tabs.')
      return current
    }
    return {
      page,
      open: (url: string) => this.open(url, thread),
      info: (tab: string) => this.info(tab, page(tab)),
      console: (tab: string) => this.logs.get(page(tab))?.slice() ?? [],
      tabs: () =>
        Promise.all(
          [...this.pages].filter(([, p]) => this.owners.get(p) === thread).map(([id, p]) => this.info(id, p)),
        ),
    }
  }

  async shutdown() {
    const context = await this.context
    await context?.close()
    this.context = undefined
    this.pages.clear()
  }
}

export function locate(page: Page, target: string): Locator {
  return /^([a-z]*\d+)*e\d+$/.test(target) ? page.getByRef(target) : page.locator(target)
}

export function jpeg(data: Buffer) {
  return { type: 'image' as const, mimeType: 'image/jpeg' as const, data: data.toString('base64') }
}
