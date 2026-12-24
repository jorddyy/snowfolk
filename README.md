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

The Controls button (or H) shows the controls while you play. The sky button changes the time of day and the snowfall. Northern lights appear at night.

Made for a computer with a mouse. Your field is saved in your own browser and nothing is sent anywhere.

## Run it

```bash
npm install
npm run dev
```

`npm test` runs the tests and `npm run build` writes the finished site to `dist/`.

## How it is made

[Three.js](https://threejs.org) and TypeScript. There are no image, model or sound files: every object, texture and note is generated in code. The music is "Silent Night" and "Jingle Bells", both in the public domain.

| Folder | What is in it |
| --- | --- |
| `src/world` | Terrain, snow tracks, sky, weather, forest and cabin |
| `src/game` | Rolling, stacking, decorations, animation |
| `src/core` | Camera, rendering, automatic quality |
| `src/audio` | Music box and sound effects |
| `src/ui` | Buttons, tray and photos |

The game measures how fast it runs and adjusts its sharpness to stay smooth. It was tuned on a laptop with Intel UHD 620 graphics.

Every push to `main` is tested and published to GitHub Pages by `.github/workflows/deploy.yml`.
