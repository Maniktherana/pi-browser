# Pi Browser

Give [Pi](https://pi.dev) a Chrome browser to explore websites, test your app, and check how it looks.

## Install

You need Pi 1.12 or later, Node.js 24+, and Google Chrome.

```sh
pi install git:github.com/Maniktherana/pi-browser
pi --tools +codemode
```

To keep codemode enabled, add `"defaultTools": ["+codemode"]` to `~/.pi/agent/settings.json`. If you already have a `defaultTools` list, append `"+codemode"` to it.

## Try it

Ask Pi:

> Open http://localhost:3000, test the search form, and show me a screenshot at phone width.

> Find out why the checkout button disappears on narrow screens. Compare the layout at 390 and 1280 pixels.

Chrome runs headless in a temporary profile. To see the browser, start `PI_BROWSER_HEADED=1 pi --tools +codemode`. Tabs stay open until you close them, reload Pi, or leave the session.

See the [API and examples](API.md) for all 13 tools. The browser can reach local services. Keep private data out of screenshots and logs.
