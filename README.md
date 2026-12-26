# Pi Browser

A [Pi](https://pi.dev) extension that lets your agent use Chrome, test a web app, take screenshots, and review video as timestamped contact sheets.

## Install

You need Pi 1.12 or later, Node.js 24+, and Google Chrome. Install FFmpeg (including `ffprobe`) to review local videos.

```sh
pi install git:github.com/Maniktherana/pi-browser
pi --tools +codemode
```

To keep codemode enabled, add `"defaultTools": ["+codemode"]` to `~/.pi/agent/settings.json`. If you already have a `defaultTools` list, append `"+codemode"` to it.

## Try it

Ask Pi:

> Open http://localhost:3000, test the search form, and show me a screenshot at phone width.

> Make a contact sheet of /tmp/demo.mp4. Then show me 24 frames from 1.1 to 1.9 seconds at 30 fps.

Chrome runs headless in a temporary profile. To see the browser, start `PI_BROWSER_HEADED=1 pi --tools +codemode`. Tabs stay open until you close them, reload Pi, or leave the session.

See the [API and examples](API.md) for all 13 tools. The browser can reach local services. Keep private data out of screenshots and logs.
