import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import sharp from 'sharp'
import {
  createAgentSession,
  createCodemodeExtension,
  DefaultResourceLoader,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent'
import { fileURLToPath } from 'node:url'
import { webURL } from '../browser.ts'
import { timestamps } from '../video.ts'

test('navigation only accepts HTTP(S) without embedded credentials', () => {
  for (const url of ['file:///etc/hosts', 'javascript:void(0)', 'https://user:pass@example.org'])
    assert.throws(() => webURL(url))
})

test('samples exclude the end of the video', () => {
  assert.deepEqual(timestamps(10, { start: 2, end: 8, count: 3 }), [2, 4, 6])
  assert.throws(() => timestamps(Infinity, {}))
  assert.throws(() => timestamps(5, { start: 5 }))
})

test('Pi codemode drives a real Chrome tab and samples web and local video', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-browser-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'clip.mp4')
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=320x180:duration=2',
    '-c:v',
    'libx264',
    '-movflags',
    '+faststart',
    path,
  ])
  const server = createServer((req, res) => {
    if (req.url === '/clip.mp4') {
      res.setHeader('Content-Type', 'video/mp4')
      const data = readFileSync(path)
      res.setHeader('Accept-Ranges', 'bytes')
      const range = req.headers.range?.match(/^bytes=(\d+)-/)
      const start = range ? Number(range[1]) : 0
      if (range) {
        res.statusCode = 206
        res.setHeader('Content-Range', `bytes ${start}-${data.length - 1}/${data.length}`)
      }
      res.setHeader('Content-Length', data.length - start)
      res.end(data.subarray(start))
    } else {
      res.setHeader('Content-Type', 'text/html')
      res.end(
        `<title>Fixture</title>
         <style>@media(max-width: 500px) { main { width: 160px; overflow: hidden } button { margin-left: 200px } }</style>
         <input aria-label="Search">
         <main><button onclick="this.innerText='Done';console.log('clicked')">Go</button></main>
         <video src="/clip.mp4" onloadeddata="this.className='ready'"></video>`,
      )
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const address = server.address()
  assert(address && typeof address !== 'string')
  const settingsManager = SettingsManager.inMemory({ defaultTools: ['+codemode'] })
  const resourceLoader = new DefaultResourceLoader({
    cwd: dir,
    agentDir: dir,
    settingsManager,
    noExtensions: true,
    additionalExtensionPaths: [fileURLToPath(new URL('../index.ts', import.meta.url))],
    extensionFactories: [createCodemodeExtension()],
  })
  await resourceLoader.reload()
  const { session } = await createAgentSession({
    cwd: dir,
    agentDir: dir,
    settingsManager,
    resourceLoader,
    sessionManager: SessionManager.inMemory(),
  })
  t.after(async () => {
    await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' })
    session.dispose()
  })
  await session.bindExtensions({})
  session.agent.state.messages.push({
    role: 'assistant',
    api: 'openai-responses',
    provider: 'test',
    model: 'test',
    timestamp: Date.now(),
    stopReason: 'toolUse',
    content: [{ type: 'toolCall', name: 'codemode', id: 'browser-test', arguments: {} }],
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  })
  const cm = session.agent.state.tools.find((tool) => tool.name === 'codemode')
  if (!cm) throw new Error('Codemode was not activated.')
  const script = async (code: string) => {
    const result = await cm.execute('browser-test', { code })
    const output = result.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n')
    assert.doesNotMatch(output, /Script error|Script failed/)
    return { output, images: result.content.filter((c) => c.type === 'image') }
  }
  const guide = await script(`return (await describeNamespace('browser')).instructions`)
  assert.match(guide.output, /Verify the outcome/)
  const { output } = await script(
    `const b=tools.browser; const {tab}=await b.open({url:'http://127.0.0.1:${address.port}'}); store('tab',tab); return await b.snapshot({tab})`,
  )
  assert.match(output, /Fixture/)
  const ref = output.match(/button .*?ref=(e\d+)/)?.[1]
  assert(ref, output)
  const layout = await script(`const b=tools.browser, tab=load('tab');
    for (const width of [390,1280]) {
      await b.viewport({tab,width,height:800});
      const {items:[parent,button]}=await b.inspect({tab,target:'main, button',styles:['overflow']});
      const clipped=parent.styles.overflow==='hidden' && button.x >= parent.x + parent.width;
      text(width + ':' + clipped);
    }`)
  assert.match(layout.output, /390:true/)
  assert.match(layout.output, /1280:false/)
  const result = await script(`const b=tools.browser, tab=load('tab');
    await b.act({tab,action:'click',target:'${ref}'}); text(await b.logs({tab}));
    text(await b.inspect({tab,target:'button',styles:['display']}));
    await b.act({tab,action:'wait',target:'video.ready'}); text(await b.videos({tab}));
    image(await b.screenshot({tab}));
    image((await b.contactSheet({tab,count:3})).image);
    image((await b.contactSheet({path:${JSON.stringify(path)},count:3})).image);
    image((await b.contactSheet({path:${JSON.stringify(path)},count:1,start:0.75})).image);
    await b.close({tab}); return await b.tabs({})`)
  assert.match(result.output, /clicked/)
  assert.match(result.output, /Done/)
  assert.match(result.output, /display/)
  assert.match(result.output, /duration/)
  assert.equal(result.images.length, 4, result.output)
  const detail = await sharp(Buffer.from(result.images[3].data, 'base64')).metadata()
  assert.equal(detail.width, 1280)
  for (const image of result.images.slice(1, 3)) {
    const sheet = sharp(Buffer.from(image.data, 'base64'))
    const frame = (left: number) => sheet.clone().extract({ left, top: 0, width: 320, height: 176 }).raw().toBuffer()
    const first = await frame(0)
    const second = await frame(320)
    const changed = first.reduce((n, v, i) => n + Number(Math.abs(v - second[i]) > 30), 0)
    assert(changed > 1000, `Expected different video frames; ${changed} channels changed`)
  }
})
