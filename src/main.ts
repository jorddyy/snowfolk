import '@fontsource/bagel-fat-one/latin-400.css';
import '@fontsource-variable/nunito/wght.css';
import './ui/style.css';
import { setLanguage, t } from './i18n';
import { loadSettings } from './storage';
import { Game } from './game/game';
import { UI } from './ui/ui';

function boot(): void {
  setLanguage(loadSettings().language);
  const ui = new UI();
  let game: Game;
  try {
    game = new Game(document.querySelector<HTMLCanvasElement>('#view')!, ui);
  } catch (error) {
    console.error(error);
    document.querySelector('#ui')!.innerHTML =
      `<section class="title shown"><h1>Snowfolk</h1><p>${t('This game draws in 3D and needs WebGL 2.')}<br />${t('Turn on hardware acceleration in your browser settings, or try another browser.')}</p></section>`;
    return;
  }
  ui.attach(game);
  void document.fonts.load("40px 'Bagel Fat One'");
  if (import.meta.env.DEV) Object.assign(window, { game });
  const loop = (now: number) => {
    requestAnimationFrame(loop);
    game.tick(now);
  };
  requestAnimationFrame(loop);
  // Keeps a copy of the game, so it also starts without internet. See pwa.ts.
  if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(console.warn);
}

boot();
