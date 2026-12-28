# Contributing to LyricWave

Thanks for your interest in improving LyricWave! Bug reports, ideas, docs fixes and
code are all welcome.

## Ways to help

- **Report a bug:** open an [issue](https://github.com/svimran46/LyricWave/issues/new/choose) using the bug template.
- **Suggest a feature:** use the feature request template, or start a
  [discussion](https://github.com/svimran46/LyricWave/discussions) if it's still a rough idea.
- **Pick up an issue:** look for [`good first issue`](https://github.com/svimran46/LyricWave/labels/good%20first%20issue)
  or [`help wanted`](https://github.com/svimran46/LyricWave/labels/help%20wanted). Comment on it first so
  two people don't work on the same thing.

## Getting set up

1. Install **Node.js 20+**.
2. Fork this repo, clone your fork, then:
   ```
   npm install
   cp .env.example .env      # optional: only needed for AudD / ACRCloud recognition
   npm run dev               # local server at http://127.0.0.1:8788 (Cloudflare Pages dev)
   ```
3. Desktop app: `npm run desktop`.

Never commit `.env` or any API keys. Spotify and Last.fm setup is in
[SPOTIFY_SETUP.md](SPOTIFY_SETUP.md) and the README.

## Where things live

- `index.html`, `app.js`, `styles.css`: the web app shell
- `shazam-core.js`, `mic.js`: on-device fingerprinting and microphone recognition
- `lyrics.js`, `reel.js`, `visuals.js`, `audio-reactive.js`: lyric fetching, sync and animation
- `spotify-source.js`, `lastfm.js`, `phone-source.js`: "now playing" sources
- `functions/`: Cloudflare Pages Functions (server side)
- `desktop/`: Electron app · `android/`: Android (TWA) wrapper
- `scripts/build-web.mjs`: copies only the app's own files to `dist/web/` for publishing

## Testing your change

```
npm test           # unit and integration tests (Node)
npm run test:e2e   # Playwright browser tests
```

Please make sure `npm test` passes and add a test next to the matching `test-*.js`
file when you fix a bug.

## Making a pull request

1. Create a branch from `main` (`fix/short-description` or `feature/short-description`).
2. Keep each PR focused on one change. Small PRs get reviewed faster.
3. Match the style of the code around you. Don't reformat files you aren't changing.
4. Fill in the PR template: what changed, why, and how you tested it. Add screenshots for UI changes.
5. For a big change, open an issue first so we can agree on the approach.

## Licence

LyricWave is licensed under **MIT** (see [LICENSE](LICENSE)). By submitting a
pull request you agree that your contribution is released under the same licence.

## Code of Conduct

Please be kind and respectful. This project follows the
[Contributor Covenant](CODE_OF_CONDUCT.md).
