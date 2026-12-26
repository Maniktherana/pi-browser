import type { Handlers } from './index.ts'
import { BrowserSession, jpeg, locate, webURL } from './browser.ts'
import { videoSheet } from './video.ts'

export function invoke(handlers: Handlers, name: string, args: object, signal?: AbortSignal) {
  if (!Object.hasOwn(handlers, name)) throw new Error(`Unknown browser action: ${name}`)
  const run = handlers[name as keyof Handlers] as (
    args: object,
    signal?: AbortSignal,
  ) => ReturnType<Handlers[keyof Handlers]>
  return run(args, signal)
}

export function actions(browser: BrowserSession, thread: string): Handlers {
  const session = browser.forThread(thread)
  return {
    open: ({ url }) => session.open(url),
    tabs: () => session.tabs(),
    focus: async ({ tab }) => {
      await session.page(tab).bringToFront()
      return { ok: true }
    },
    close: async ({ tab }) => {
      await session.page(tab).close()
      return { ok: true }
    },
    navigate: async ({ tab, to }) => {
      const page = session.page(tab)
      const options = { waitUntil: 'domcontentloaded' as const }
      switch (to) {
        case 'back':
          await page.goBack(options)
          break
        case 'forward':
          await page.goForward(options)
          break
        case 'reload':
          await page.reload(options)
          break
        default:
          await page.goto(webURL(to), options)
      }
      return session.info(tab)
    },
    viewport: async ({ tab, width, height }) => {
      await session.page(tab).setViewportSize({ width, height })
      return { ok: true }
    },
    snapshot: async ({ tab, target, offset = 0 }) => {
      const page = session.page(tab)
      const tree = await (target ? locate(page, target) : page).ariaSnapshot({ mode: 'ai' })
      return { ...(await session.info(tab)), tree: tree.slice(offset, offset + 32000), total: tree.length }
    },
    inspect: async ({ tab, target, styles = [], offset = 0 }) =>
      locate(session.page(tab), target).evaluateAll(
        (elements, { styles, offset }) => ({
          total: elements.length,
          items: elements.slice(offset, offset + 100).map((el) => {
            const { x, y, width, height } = el.getBoundingClientRect()
            const style = getComputedStyle(el)
            return {
              tag: el.localName,
              text: (el instanceof HTMLElement ? el.innerText : (el.textContent ?? '')).slice(0, 2000),
              href: el instanceof HTMLAnchorElement ? el.href : null,
              x,
              y,
              width,
              height,
              styles: Object.fromEntries(styles.map((key) => [key, style.getPropertyValue(key)])),
            }
          }),
        }),
        { styles, offset },
      ),
    act: async ({ tab, action, target, value }) => {
      const page = session.page(tab)
      const el = target ? locate(page, target) : undefined
      if (action === 'press' || action === 'fill' || action === 'select') {
        if (value === undefined) throw new Error(`${action} requires value.`)
        if (action === 'press') await (el ?? page.keyboard).press(value)
        else if (!el) throw new Error(`${action} requires target.`)
        else if (action === 'fill') await el.fill(value)
        else await el.selectOption(value)
      } else {
        if (!el) throw new Error(`${action} requires target.`)
        if (action === 'wait') await el.waitFor({ state: 'visible' })
        if (action === 'click') await el.click()
        if (action === 'dblclick') await el.dblclick()
        if (action === 'hover') await el.hover()
      }
      return { ok: true }
    },
    pointer: async ({ tab, action, x, y, dx = 0, dy = 0 }) => {
      const mouse = session.page(tab).mouse
      await mouse.move(x, y)
      if (action === 'click') await mouse.click(x, y)
      if (action === 'scroll') await mouse.wheel(dx, dy)
      if (action === 'drag') {
        await mouse.down()
        try {
          await mouse.move(x + dx, y + dy, { steps: 12 })
        } finally {
          await mouse.up()
        }
      }
      return { ok: true }
    },
    screenshot: async ({ tab, target, fullPage }) => {
      const page = session.page(tab)
      const options = { type: 'jpeg', quality: 85, scale: 'css' } as const
      return jpeg(
        target
          ? await locate(page, target).screenshot(options)
          : await page.screenshot({ ...options, fullPage }),
      )
    },
    logs: async ({ tab }) => session.console(tab),
    videos: ({ tab }) =>
      session
        .page(tab)
        .locator('video')
        .evaluateAll((videos: HTMLVideoElement[]) =>
          videos.map((v, i) => ({
            selector: `video >> nth=${i}`,
            width: v.videoWidth,
            height: v.videoHeight,
            time: v.currentTime,
            duration: Number.isFinite(v.duration) ? v.duration : null,
            paused: v.paused,
          })),
        ),
    contactSheet: async ({ tab, selector, ...range }, signal) => {
      if (!tab || range.path) throw new Error('Specify a tab or an absolute local file path.')
      return videoSheet(session.page(tab), selector ?? 'video', range, signal)
    },
  }
}
