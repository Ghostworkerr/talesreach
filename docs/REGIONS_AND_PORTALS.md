# More regions, languages and the CrazyGames version (task 5.3)

Everything below is already built. The only steps left need **your** accounts, so they were skipped.

## Languages
The game picks the player's browser language automatically (English, Español, Français,
Português, Deutsch) and anyone can change it in ⚙ Settings → 🌐 Language. The words live in
`client/src/lang/*.ts`. To add a language, copy `es.ts`, translate the right-hand side, and add
the code to `LANGS` in `shared/src/i18n.ts`. A test fails if any key or {slot} is missing.
The translations were written by Claude; a native speaker's check is welcome.

## A second world server (e.g. Europe + Americas)
1. On Render, create a second Web Service from the same repo (same settings as the first),
   in another region (e.g. Frankfurt). Give it its own database (a second free Neon project)
   and set the environment variable `REGION=eu` (and `REGION=us` on the first one).
2. On Cloudflare Pages → Settings → Environment variables, add:
   `VITE_SERVER_REGIONS = us=wss://talesreach-server.onrender.com,eu=wss://YOUR-EU-SERVICE.onrender.com`
   and redeploy.
Players then join the fastest server automatically, or choose in ⚙ Settings → 🗺️ World server.
Each server is its own world with its own characters.

## CrazyGames
1. Make a free developer account at https://developer.crazygames.com.
2. On your PC run `npm run build:crazygames`, then zip the **contents** of `client/dist-crazygames/`.
3. Upload the zip as an HTML5 game. Ask CrazyGames to allow connections to
   `talesreach-server.onrender.com` if they request it.
The portal build loads the CrazyGames SDK, has no links out of the game and no install prompt,
and offers **opt-in** rewarded videos (😀 Emotes → 🎬 Watch a video) that unlock cosmetic
emotes only: fireworks, balloons, rainbow, butterflies, lanterns. At most 3 a day, never for
minor accounts, never coins, items or power, and never tradeable. The main website has no ads.
