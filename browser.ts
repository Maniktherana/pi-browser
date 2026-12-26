import { randomUUID } from 'node:crypto'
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

  private async launch() {
    const browser = await chromium.launch({
      channel: process.env.PI_BROWSER_CHANNEL || 'chrome',
      headless: process.env.PI_BROWSER_HEADED !== '1',
    })
    browser.on('disconnected', () => {
      this.context = undefined
    })
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      acceptDownloads: false,
    })
    context.setDefaultTimeout(5000)
    context.setDefaultNavigationTimeout(15000)
    context.on('page', (page) => {
      const id = randomUUID().slice(0, 8)
      this.pages.set(id, page)
      page.once('close', () => this.pages.delete(id))
      const entries: string[] = []
      this.logs.set(page, entries)
      function record(message: string) {
        entries.push(message.slice(0, 1500))
        if (entries.length > 100) entries.shift()
      }
      page.on('console', (msg) => record(`${msg.type()}: ${msg.text()}`))
      page.on('pageerror', (e) => record(`error: ${e.message}`))
    })
    return context
  }

  async open(url: string) {
    const href = webURL(url)
    this.context ??= this.launch().catch((error) => {
      this.context = undefined
      throw error
    })
    const page = await (await this.context).newPage()
    try {
      await page.goto(href, { waitUntil: 'domcontentloaded' })
      const entry = [...this.pages].find(([, p]) => p === page)
      if (!entry) throw new Error('Tab closed during navigation.')
      const [tab] = entry
      return this.info(tab)
    } catch (error) {
      await page.close()
      throw error
    }
  }

  page(tab: string) {
    const page = this.pages.get(tab)
    if (!page) throw new Error('Unknown or closed tab. Call tabs({}) to list live tabs.')
    return page
  }

  async info(tab: string) {
    const page = this.page(tab)
    return { tab, title: await page.title(), url: page.url(), viewport: page.viewportSize() }
  }

  tabs() {
    return Promise.all([...this.pages.keys()].map((id) => this.info(id)))
  }
  console(tab: string) {
    return this.logs.get(this.page(tab))?.slice() ?? []
  }

  async shutdown() {
    const context = await this.context
    await context?.browser()?.close()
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
