import { execFile } from 'node:child_process'
import { realpath, stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { promisify } from 'node:util'
import type { Page } from 'playwright-core'
import sharp from 'sharp'
import { jpeg } from './browser.ts'

const run = promisify(execFile)
const tileWidth = 320
const detailWidth = 1280

type Range = { start?: number; end?: number; count?: number }

export function timestamps(duration: number, { start = 0, end = duration, count = 9 }: Range) {
  if (!Number.isFinite(duration) || start < 0 || start >= end || end > duration) {
    throw new Error(`Choose 0 <= start < end <= duration (${duration} seconds). Live video is not supported.`)
  }
  return Array.from({ length: count }, (_, i) => start + ((end - start) * i) / count)
}

async function sheet(times: number[], frame: (seconds: number) => Promise<Buffer>, signal?: AbortSignal) {
  const width = times.length === 1 ? detailWidth : tileWidth
  const height = (width * 9) / 16
  const row = height + 26
  const columns = Math.ceil(Math.sqrt(times.length))
  const layers: sharp.OverlayOptions[] = []
  for (const [i, time] of times.entries()) {
    signal?.throwIfAborted()
    const left = (i % columns) * width
    const top = Math.floor(i / columns) * row
    const input = await sharp(await frame(time))
      .resize(width, height, { fit: 'contain' })
      .png()
      .toBuffer()
    const label = `<svg width="320" height="26"><text x="8" y="18" fill="white" font-family="monospace" font-size="15">${time.toFixed(2)} s</text></svg>`
    layers.push({ input, left, top }, { input: Buffer.from(label), left, top: top + height })
  }
  const create = {
    width: columns * width,
    height: Math.ceil(times.length / columns) * row,
    channels: 3 as const,
    background: '#191919',
  }
  const data = await sharp({ create }).composite(layers).jpeg({ quality: 88 }).toBuffer()
  return { times, image: jpeg(data) }
}

export async function localSheet(path: string, range: Range, signal?: AbortSignal) {
  if (!isAbsolute(path)) throw new Error('Use an absolute path to a local video.')
  const file = await realpath(path)
  if (!(await stat(file)).isFile()) throw new Error('Expected a regular video file.')
  const options = { signal, timeout: 10000, maxBuffer: 4000000, encoding: 'buffer' as const }
  const input = ['-v', 'error', '-protocol_whitelist', 'file', '-i', file]
  const { stdout } = await run(
    'ffprobe',
    [...input, '-show_entries', 'format=duration', '-of', 'csv=p=0'],
    options,
  )
  const times = timestamps(Number(stdout), range)
  const width = times.length === 1 ? detailWidth : tileWidth
  return sheet(
    times,
    async (time) => {
      const result = await run(
        'ffmpeg',
        [
          '-nostdin',
          '-ss',
          String(time),
          ...input,
          '-frames:v',
          '1',
          '-vf',
          `scale=${width}:${(width * 9) / 16}:force_original_aspect_ratio=decrease`,
          '-f',
          'image2pipe',
          '-vcodec',
          'png',
          '-',
        ],
        options,
      )
      if (!result.stdout.length) throw new Error(`No frame at ${time}s. Try a shorter range.`)
      return result.stdout
    },
    signal,
  )
}

export async function videoSheet(page: Page, selector: string, range: Range, signal?: AbortSignal) {
  const video = page.locator(selector)
  const state = await video.evaluate((el: HTMLVideoElement) => {
    if (!(el instanceof HTMLVideoElement)) throw new Error('Select one <video> element.')
    return { duration: el.duration, time: el.currentTime, paused: el.paused }
  })
  const times = timestamps(state.duration, range)
  try {
    return await sheet(
      times,
      async (time) => {
        await video.evaluate((el: HTMLVideoElement, time) => {
          el.pause()
          el.currentTime = time
          return new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => {
              el.removeEventListener('seeked', ready)
              reject(new Error(`Video did not seek to ${time}s`))
            }, 6000)
            function ready() {
              clearTimeout(timer)
              if (Math.abs(el.currentTime - time) > 0.01) {
                reject(
                  new Error(`Player stopped at ${el.currentTime}s instead of ${time}s. Check seek support.`),
                )
                return
              }
              resolve()
            }
            el.addEventListener('seeked', ready, { once: true })
          })
        }, time)
        return video.screenshot({ scale: 'css' })
      },
      signal,
    )
  } finally {
    await video.evaluate((el: HTMLVideoElement, state) => {
      el.currentTime = state.time
      if (!state.paused) void el.play()
    }, state)
  }
}
