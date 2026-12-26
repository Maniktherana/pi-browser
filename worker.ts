import { createServer } from 'node:http'
import { join } from 'node:path'
import { actions, invoke } from './actions.ts'
import { BrowserSession } from './browser.ts'

// Only the profile owner can reach this Unix socket. Chrome uses Playwright's pipe, not a TCP port.
process.umask(0o077)
const directory = process.argv[2]
const session = new BrowserSession(join(directory, 'chrome'), () => server.close())
const server = createServer(async (req, res) => {
  const controller = new AbortController()
  res.on('close', () => controller.abort())
  try {
    if (req.method !== 'POST') throw new Error('Expected POST.')
    const name = req.url?.slice(1) ?? ''
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) body += chunk
    if (name === 'quit') {
      await session.shutdown()
      server.close()
      res.end('true')
      return
    }
    const { thread, args } = JSON.parse(body)
    if (typeof thread !== 'string' || !thread) throw new Error('Missing Pi session ID.')
    const result = await invoke(actions(session, thread), name, args, controller.signal)
    res.end(JSON.stringify(result))
  } catch (error) {
    res.writeHead(400).end(error instanceof Error ? error.message : 'Browser request failed.')
  }
})
server.once('error', (error: NodeJS.ErrnoException) => {
  // Two Pi processes can race to start the same profile. Only the listener launches Chrome.
  process.send?.(error.code === 'EADDRINUSE' ? {} : { error: error.message })
})
server.listen(join(directory, 'control.sock'), () => process.send?.({}))
