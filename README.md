# Pi Browser

Give [Pi](https://pi.dev) a Chrome browser to explore websites, test your app, and check how it looks.

## Install

You need Pi 1.12 or later, Node.js 24+, and Google Chrome. Persistent profiles use Unix sockets on macOS and Linux.

```sh
pi install git:github.com/Maniktherana/pi-browser
pi --tools +codemode
```

To keep codemode enabled, add `"defaultTools": ["+codemode"]` to `~/.pi/agent/settings.json`. If you already have a `defaultTools` list, append `"+codemode"` to it.

## Try it

Ask Pi:

> Open http://localhost:3000, test the search form, and show me a screenshot at phone width.

> Find out why the checkout button disappears on narrow screens. Compare the layout at 390 and 1280 pixels.

## Sign in and resume

Pi opens tabs in the background in a dedicated Chrome profile called `default`, separate from your personal Chrome. Ask Pi to bring a tab forward when you want to see it or sign in yourself. Chrome stays open when you quit or reload Pi. Resume the same Pi conversation to reconnect to its tabs.

- `/browser-profile` shows the selected profile. `/browser-profile work` switches this conversation to a separate profile and remembers it.
- Threads using the same profile share site data and sign-ins. Each thread sees only its own tabs through the tools.
- Quit Chrome or run `/browser-quit` to close the entire profile. Site data persists, but live tabs do not.

Use `PI_BROWSER_PROFILE=temporary PI_BROWSER_HEADED=0 pi --tools +codemode` for an isolated, headless run that ends with Pi.

See the [API and examples](API.md) for details. The browser can reach local services. Keep private data out of screenshots and logs.
