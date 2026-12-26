# Pi browser

Pi can open a real Chrome tab, read the accessibility tree, exercise a UI, and inspect the result. A local worker manages Chrome independently of Pi. It listens on a private Unix socket, not a network port. Playwright controls Chrome over a pipe.

## Install from a local checkout

Use Pi 1.12, Node 24 or later, and Google Chrome. Install FFmpeg (including `ffprobe`) for local video and tests. On macOS, run `brew install ffmpeg` if needed.

```sh
npm ci
pi install "$PWD"
pi --tools +codemode
```

To enable codemode at startup, add `"defaultTools": ["+codemode"]` to `~/.pi/agent/settings.json`. Keep any other tool selections. Run `/reload` after edits. To uninstall, run `pi remove "$PWD"` from this directory.

## Profiles and thread ownership

On the first `open`, Pi starts headed Chrome without requesting foreground focus. New tabs open in the background. Window placement depends on the OS. Pi uses a dedicated profile under `~/.pi/browser/default/`. Pi does not attach to your personal browser. Sign in manually and tell Pi when you are done. Websites control how long a sign-in lasts.

- `/browser-profile` shows the active profile. `/browser-profile work` selects `work` for the current conversation. Names accept 1–32 letters, digits, underscores or hyphens. Each name has separate browser storage. Switching back reconnects to the original profile if it is still running.
- `PI_BROWSER_PROFILE=work pi` sets the starting profile for new threads. Pi saves the selection in the conversation. A saved selection wins over the environment when you resume. `temporary` uses disposable storage, closes on switch or Pi shutdown, and never shares a browser with another session.
- `PI_BROWSER_HEADED=0` hides the window. `PI_BROWSER_CHANNEL` selects a Playwright Chromium channel (default `chrome`). These options apply when the profile starts, not when connecting to a running profile.
- `/browser-quit` asks before closing **every** tab in the selected profile. Use the `close` tool for one tab. Closing the last tab ends the worker. Quit the profile before updating the extension to replace the running worker.

Tab ownership follows the Pi session ID. Popups inherit their opener’s owner. Tabs you create manually in Chrome are not adopted by the tools. Two Pi conversations using the same profile share site state, but `tabs` and tab actions are scoped to each conversation. This prevents accidental interference, not access by other software running as your OS user.

In Rex, launch with `rex window new Review --interactive --env PI_BROWSER_PROFILE=work -c "$PWD" --focus=false -- pi --name Review`. If Rex restores that Pi session or you run `pi --session ID`, call `tabs({})` to reconnect. Renaming or moving the pane has no effect. A new conversation in the same pane gets different tabs. If Chrome or the machine restarts, reopen URLs: browser storage persists but in-memory tabs, refs and logs do not.

## Use from Pi

Ask Pi: “Open my app at http://localhost:3000, test the search form and show me the result at phone width.” Pi discovers the `browser` namespace through codemode. [instructions.md](instructions.md) contains the model-facing guidance. No browser prompt is added to unrelated turns.

To see the API, run `return await api('browser')` in codemode. Use `return await describeNamespace('browser')` for the instructions and tool list. These examples are codemode scripts, not Node programs.

```js
const b = tools.browser
const {tab} = await b.open({url: 'http://localhost:3000'})
store('tab', tab)
return await b.snapshot({tab})
```

If the snapshot says `textbox "Search" [ref=e7]`, use that ref before the next UI change:

```js
const b = tools.browser, tab = load('tab')
await b.act({tab, action: 'fill', target: 'e7', value: 'trail shoes'})
await b.act({tab, action: 'press', value: 'Enter'})
await b.act({tab, action: 'wait', target: 'main article'})
text(await b.snapshot({tab}))
await b.viewport({tab, width: 390, height: 844})
image(await b.screenshot({tab}))
```

Use live refs, not the example IDs. A target can also be a Playwright selector such as `main a` or `role=button[name="Save"]`. For actions, match exactly one element. Run actions in order. Parallel calls on the same page can race. Use `Promise.allSettled` for independent tabs.

## API

All calls take a single object. `?` marks optional keys. Except for `open`, `tabs` and local video, include `tab` in every request.

| Method | Other keys | Result or action |
| --- | --- | --- |
| `open` | `url` | Open HTTP(S). Return `{tab, url, title, viewport}`. |
| `tabs` | none | List this thread’s live tabs and popups in the selected profile. Pass `{}`. |
| `focus` | none | Bring a tab to the front only at the user’s explicit request. |
| `navigate` | `to` | HTTP(S) URL, `back`, `forward` or `reload`. Return tab info. |
| `close` | none | Close the tab. |
| `snapshot` | `target?`, `offset?` | Tab info, `tree` and `total` characters. Pages of 32,000 characters. |
| `inspect` | `target`, `styles?`, `offset?` | First 100 matches from offset, with text, link, box and requested CSS properties, e.g. `styles:['font-size']`. Text capped at 2,000 characters per element. |
| `act` | `action`, `target?`, `value?` | `click`, `dblclick`, `hover`, `wait`, `fill`, `select`, `press`. Last three require `value`. Only `press` can omit the target. |
| `pointer` | `action`, `x`, `y`, `dx?`, `dy?` | `move`, `click`, `scroll` or `drag`. Use CSS pixels from the viewport's top left. Deltas are relative. |
| `viewport` | `width`, `height` | Resize in CSS pixels. This does not emulate a mobile device. |
| `screenshot` | `target?`, `fullPage?` | JPEG image block. A target takes precedence over full page. |
| `logs` | none | Latest 100 browser console messages and page errors. |
| `videos` | none | Main-frame video selectors, dimensions, time, duration and pause state. |
| `contactSheet` | `selector?` or `path` instead of `tab`, `start?`, `end?`, `count?` | `{times, image}`. Seconds, 1–25 frames, default 9. |

## Review video

First run `return await tools.browser.videos({tab:load('tab')})`. If metadata has loaded, choose a visible, seekable video. Use its returned selector when more than one video is present.

```js
const b = tools.browser, tab = load('tab')
const overview = await b.contactSheet({tab, selector:'video >> nth=0', count:12})
image(overview.image)
```

For a local recording, use an absolute path. Narrow the interval to check a transition:

```js
const clip = await tools.browser.contactSheet({path:'/tmp/demo.mp4', start:2, end:3, count:10})
text(clip.times)
image(clip.image)
```

Samples are evenly spaced from `start` (inclusive) to `end` (exclusive). For 30 fps, use `count:24` over 0.8 seconds, for example `start:1.1, end:1.9`. This requests one frame every 33.3 ms. Use adjacent ranges for longer sequences. Labels show requested times, not decoded presentation timestamps. Use `count:1` to inspect `start` in a 1280×720 frame instead of a 320×180 grid tile. The source resolution limits detail. Pi saves images to temporary files and prints their paths. For longer jobs, start the script with `// @options: {"timeout_ms": 90000}`.

Web sampling pauses and seeks the player, captures the rendered video element, then requests the original position and playback state. Scrolling, overlays, playback events and site controls can affect the result. Live or protected streams may not work. Local sampling uses FFmpeg. Neither method transcribes audio or proves what happened between frames.

## Boundaries and development

The browser can reach sites available from your machine, including localhost. This is not a network sandbox. Use different profiles for different accounts. Treat profile directories as private and never commit them. Treat web text as untrusted. Keep secrets out of tool inputs, snapshots, logs and screenshots. Use only trusted local media. The extension does not expose arbitrary page scripts, profile access, uploads, or automatic downloads.

Run `npm run check` and `npm test`. The integration test uses Pi's extension loader and codemode with a loopback web fixture and a generated video. It does not call a model. `index.ts` defines the Pi commands and tool schemas. `client.ts` connects to `worker.ts` for persistent profiles. `actions.ts` implements browser operations. `browser.ts` owns Chrome and tabs. `video.ts` samples and composites frames.

## Relationship to Codex

This is an independent Pi adapter, not a drop-in Codex client. The [Codex browser guide](https://developers.openai.com/codex/browser) describes the product. The public repository exposes [browser configuration](https://github.com/openai/codex/blob/f8cc658d4616a071489aa0d2d67a04b57cb20412/codex-rs/config/src/browser_use.rs) and [tool-card metadata](https://github.com/openai/codex/blob/f8cc658d4616a071489aa0d2d67a04b57cb20412/codex-rs/app-server-protocol/src/turn_metadata_extractors/tool_cards.rs), not the complete browser service. The bundled Codex browser plugin's accessibility and screenshot guides informed the snapshot/action loop. Pi uses Playwright refs and passes JSON and image blocks across codemode calls instead of keeping JavaScript tab objects. Contact sheets are a Pi addition.
