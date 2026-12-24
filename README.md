# Snowfolk

**[Play it here](https://jorddyy.github.io/snowfolk/)**

Build a snowman in your browser. Roll snowballs across a winter field, stack them, dress them up, and bring your snowman to life.

- **Roll:** hold the left mouse button on the snow and drag. Balls grow fastest on untouched snow and leave a real track behind.
- **Stack:** drag one ball against another and let go, or click a ball and choose Put on top. The largest goes at the bottom.
- **Remove a ball:** click it and choose Remove ball. Drag the top ball to lift it off a snowman.
- **Decorate:** click a snowman, choose something and click where it belongs. Scroll to turn it, Shift and scroll to resize it, right-click to take it off.
- **Bring to life:** it wakes up, says hello and dances. Click it to make it hop.
- **English or Dutch:** switch with the NL/EN button.
- **Look around:** drag with the right button (drag up to see the sky), scroll to zoom, move with W A S D or the arrow keys.
- **Photo:** press P for a postcard you can save.

The Controls button (or H) shows the controls while you play. The full screen button (or F) fills your whole screen. The sky button changes the time of day and the snowfall. Northern lights appear at night.

## On a phone or tablet

- **Roll and stack:** drag over the snow, or drag one ball against another.
- **Decorate:** tap an item and then the snowman, or drag it out of the tray. Tap something you placed to turn, resize or remove it.
- **Look around:** drag the sky. Move with two fingers, pinch to zoom, twist to turn.

**Install it as an app:** press Install as app on the first screen or in the settings. If your browser does not show that button, use its own menu: Add to Home screen. On an iPhone, tap Share and then Add to Home Screen. Installed, it fills the screen and also works without internet.

Your field is saved in your own browser and nothing is sent anywhere.

## Run it

```bash
npm install
npm run dev
```

`npm test` runs the tests and `npm run build` writes the finished site to `dist/`.

## How it is made

[Three.js](https://threejs.org) and TypeScript. There are no image, model or sound files: every object, texture and note is generated in code. Only the app icons are pictures, made from `public/favicon.svg`. The music is "Silent Night" and "Jingle Bells", both in the public domain.

| Folder | What is in it |
| --- | --- |
| `src/world` | Terrain, snow tracks, sky, weather, forest and cabin |
| `src/game` | Rolling, stacking, decorations, animation |
| `src/core` | Camera, rendering, automatic quality |
| `src/audio` | Music box and sound effects |
| `src/ui` | Buttons, tray and photos |

The game measures how fast it runs and adjusts its sharpness to stay smooth. It was tuned on a laptop with Intel UHD 620 graphics.

Every push to `main` is tested and published to GitHub Pages by `.github/workflows/deploy.yml`.
