import type { Game, Hooks, Mode } from '../game/game';
import { language, setLanguage, type Text, t, translatable } from '../i18n';
import { CATEGORIES, type Category, ITEMS } from '../game/items';
import type { Graphics } from '../core/quality';
import { icons } from './icons';
import { composePhoto, type Frame, frameBox, PHOTO } from './photo';
import { Thumbs } from './thumbs';

const $ = <T extends HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;

export const MARKUP = /* html */ `
<section class="title" data-show="title">
  <h1>Snowfolk</h1>
  <p>Roll it. Stack it. Dress it up.<br />Then see who wakes up.</p>
  <button class="btn primary big" id="start">Step outside</button>
</section>

<nav class="corner" data-show="title" aria-label="Tools">
  <button class="round lang"></button>
</nav>
<nav class="corner" data-show="build decorate meet" aria-label="Tools">
  <button class="round" id="undo" title="Undo (Ctrl+Z)" aria-label="Undo">${icons.undo}</button>
  <button class="round" id="sky" title="Sky and weather" aria-label="Sky and weather" aria-expanded="false">${icons.sky}</button>
  <button class="round" id="sound" title="Sound" aria-label="Sound"></button>
  <button class="round" id="photo" title="Take a photo" aria-label="Take a photo">${icons.camera}</button>
  <button class="round lang"></button>
  <button class="round" id="menu" title="Settings" aria-label="Settings">${icons.menu}</button>
</nav>

<section class="panel sky" id="sky-panel" hidden>
  <label for="time">Time of day</label>
  <input type="range" id="time" class="time" min="0" max="1" step="0.005" />
  <div class="ticks"><button data-time="0">Sunrise</button><button data-time="0.27">Day</button><button data-time="0.52">Sunset</button><button data-time="0.72">Dusk</button><button data-time="1">Night</button></div>
  <label for="fall">Snowfall</label>
  <input type="range" id="fall" min="0" max="1" step="0.01" />
  <label class="switch"><input type="checkbox" id="aurora" /><span></span>Northern lights at night</label>
</section>

<div class="controls-corner" data-show="build decorate meet">
  <button class="btn" id="controls" aria-expanded="false" aria-controls="controls-panel">${icons.mouse}<span>Controls</span></button>
</div>
<section class="panel controls" id="controls-panel" aria-label="Controls" hidden>
  <h3 data-for="build meet">Building</h3>
  <ul data-for="build meet">
    <li><span><kbd>Drag</kbd></span><span>on the snow: roll a new ball</span></li>
    <li><span><kbd>Drag</kbd></span><span>a ball against another and let go: stack them</span></li>
    <li><span><kbd>Click</kbd></span><span>a ball: put it on top or remove it</span></li>
    <li><span><kbd>Click</kbd></span><span>a snowman: decorate it</span></li>
  </ul>
  <h3 data-for="decorate">Decorating</h3>
  <ul data-for="decorate">
    <li><span><kbd>Click</kbd></span><span>an item, then the snowman: put it on</span></li>
    <li><span><kbd>Drag</kbd></span><span>something you placed: move it</span></li>
    <li><span><kbd>Right-click</kbd></span><span>something you placed: take it off</span></li>
    <li><span><kbd>Scroll</kbd></span><span>turn the item in your hand</span></li>
    <li><span><kbd>Shift</kbd> <kbd>Scroll</kbd></span><span>make it bigger or smaller</span></li>
  </ul>
  <h3>View</h3>
  <ul>
    <li><span><kbd>Right-drag</kbd></span><span>look around, or up at the sky</span></li>
    <li><span><kbd>Scroll</kbd></span><span>zoom in and out</span></li>
    <li><span><kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd></span><span>move across the field</span></li>
    <li><span><kbd>Ctrl</kbd> <kbd>Z</kbd></span><span>undo</span></li>
  </ul>
</section>

<section class="hint" data-show="build">
  <p><span id="hint" aria-live="polite"></span><small id="hint-remove">You can also click a ball to stack or remove it.</small></p>
  <button class="btn primary" id="to-decorate" hidden>Decorate it</button>
</section>

<section class="tray" data-show="decorate" aria-label="Decorations">
  <div class="tray-top">
    <button class="round small" id="leave" title="Back to the field (Esc)" aria-label="Back to the field">${icons.back}</button>
    <div class="tabs" role="tablist">${CATEGORIES.map((c) => `<button role="tab" data-cat="${c.id}">${c.label}</button>`).join('')}</div>
    <div class="swatches" id="swatches" aria-label="Colour"></div>
    <label class="switch mirror" title="Place eyes, arms and cheeks in pairs, left and right of the nose"><input type="checkbox" id="mirror" /><span></span>${icons.mirror}<em class="mirror-label">Both sides</em></label>
  </div>
  <div class="tray-main">
    <div class="items" id="items"></div>
    <div class="finish">
      <div class="name-row">
        <input id="name" maxlength="24" autocomplete="off" spellcheck="false" aria-label="Your snowman's name" placeholder="Name your snowman" />
        <button class="round small" id="remove" title="Remove this snowman" aria-label="Remove this snowman">${icons.trash}</button>
      </div>
      <button class="btn primary" id="wake">Bring to life</button>
    </div>
  </div>
</section>
<p class="tip" id="tip" data-show="decorate"></p>

<section class="meet" data-show="meet">
  <button class="btn" id="dance"></button>
  <button class="btn" id="redecorate">Change outfit</button>
  <button class="btn" id="meet-photo">Take a photo</button>
  <button class="btn primary" id="another">Build another</button>
</section>

<section class="photo" data-show="photo">
  <div class="viewfinder" id="viewfinder"><i></i><i></i><i></i><i></i></div>
  <div class="photo-bar">
    <button class="btn" id="photo-exit">Back</button>
    <div class="frames" role="radiogroup" aria-label="Frame">
      <button role="radio" data-frame="postcard">Postcard</button><button role="radio" data-frame="instant">Instant</button><button role="radio" data-frame="plain">No frame</button>
    </div>
    <button class="shutter" id="shutter" title="Take the photo" aria-label="Take the photo"></button>
  </div>
</section>

<div class="tag" id="tag" hidden></div>
<div id="drop-spots" aria-hidden="true"></div>
<div class="ball-menu" id="ball-menu" hidden>
  <button class="btn primary" id="ball-stack">Put on top</button>
  <button class="btn" id="ball-remove">${icons.trash}<span>Remove ball</span></button>
</div>
<div class="bubble" id="bubble" hidden></div>
<div class="toast" id="toast" role="status" hidden></div>
<div class="flash" id="flash"></div>

<dialog id="menu-dialog" aria-labelledby="menu-title">
  <button class="round small dialog-close" data-close aria-label="Close">${icons.close}</button>
  <h2 id="menu-title">Graphics</h2>
  <div class="choices" id="graphics">
    <button data-g="auto">Automatic</button><button data-g="fast">Fastest</button><button data-g="pretty">Prettiest</button>
  </div>
  <p class="fine">Your field is saved in this browser.</p>
  <button class="btn quiet" id="clear">Start with an empty field</button>
</dialog>

<dialog id="photo-dialog" aria-label="Your photo">
  <img id="photo-result" alt="The photo you just took" />
  <div class="row"><button class="btn" data-close>Take another</button><button class="btn primary" id="save-photo">Save picture</button></div>
</dialog>
`;

export class UI implements Hooks {
  private root = $('#ui');
  private game!: Game;
  private thumbs!: Thumbs;
  private category: Category = 'face';
  private colors = new Map<string, string>();
  private frame: Frame = 'postcard';
  private toastTimer = 0;
  private thumbRaf = 0;
  private photoCanvas: HTMLCanvasElement | null = null;
  private filled = new Set<string>();

  private translatePage: () => void;

  constructor() {
    this.root.innerHTML = MARKUP;
    this.translatePage = translatable(this.root);
    this.showLanguage();
  }

  attach(game: Game): void {
    this.game = game;
    this.thumbs = new Thumbs(game.renderer);
    const on = (id: string, fn: (e: MouseEvent) => void) =>
      $(id).addEventListener('click', (e) => {
        game.sound.click();
        fn(e);
      });

    on('#start', () => {
      game.sound.start();
      game.setMode('build');
    });
    on('#undo', () => game.undo());
    on('#sky', () => this.toggleSky());
    on('#sound', () => {
      game.settings.muted = !game.settings.muted;
      game.sound.start();
      game.applySettings();
      this.onState();
    });
    this.root.querySelectorAll<HTMLElement>('.lang').forEach((b) =>
      b.addEventListener('click', () => {
        game.settings.language = language() === 'nl' ? 'en' : 'nl';
        game.applySettings();
        this.showLanguage();
        game.sound.click();
      }),
    );
    on('#photo', () => game.enterPhoto());
    on('#menu', () => this.open('#menu-dialog'));
    on('#leave', () => game.setMode('build'));
    on('#wake', () => game.wake());
    on('#remove', () => {
      const name = game.target?.name || t('The snowman');
      game.removeTarget();
      this.onToast(t('{name} is snow again. Undo brings them back.', { name }));
    });
    on('#to-decorate', () => {
      const s = [...game.stacks].reverse().find((x) => x.isSnowman && !x.awake);
      if (s) game.decorate(s);
    });
    on('#dance', () => game.setDancing(!game.dancing));
    on('#redecorate', () => {
      game.setDancing(false);
      if (game.target) game.decorate(game.target);
    });
    on('#meet-photo', () => game.enterPhoto());
    on('#another', () => {
      game.setDancing(false);
      game.setMode('build');
    });
    on('#ball-remove', () => game.removePicked());
    on('#ball-stack', () => game.stackPicked());
    on('#controls', () => this.toggleControls());
    on('#photo-exit', () => game.leavePhoto());
    on('#shutter', () => this.shoot());
    on('#save-photo', () => this.savePhoto());
    on('#clear', () => {
      ($('#menu-dialog') as HTMLDialogElement).close();
      game.clearField();
      this.onToast(t('Fresh snow. Undo brings everything back.'));
    });

    this.root.querySelectorAll<HTMLElement>('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog')!.close()));
    this.root.querySelectorAll<HTMLDialogElement>('dialog').forEach((d) =>
      d.addEventListener('click', (e) => {
        if (e.target === d) d.close();
      }),
    );
    this.root.querySelectorAll<HTMLElement>('[data-cat]').forEach((b) =>
      b.addEventListener('click', () => {
        this.category = b.dataset.cat as Category;
        game.sound.click();
        game.setTool(null);
        this.renderItems();
      }),
    );
    this.root.querySelectorAll<HTMLElement>('[data-frame]').forEach((b) =>
      b.addEventListener('click', () => {
        this.frame = b.dataset.frame as Frame;
        this.syncFrame();
      }),
    );
    this.root.querySelectorAll<HTMLElement>('[data-g]').forEach((b) =>
      b.addEventListener('click', () => {
        game.settings.graphics = b.dataset.g as Graphics;
        game.quality.setMode(game.settings.graphics);
        game.applySettings();
        this.syncSettings();
      }),
    );
    this.root.querySelectorAll<HTMLElement>('[data-time]').forEach((b) =>
      b.addEventListener('click', () => {
        game.settings.time = Number(b.dataset.time);
        game.applySettings();
        this.syncSettings();
      }),
    );
    const slider = (id: string, key: 'time' | 'snowfall') =>
      $<HTMLInputElement>(id).addEventListener('input', (e) => {
        game.settings[key] = Number((e.target as HTMLInputElement).value);
        game.applySettings();
      });
    slider('#time', 'time');
    slider('#fall', 'snowfall');
    $<HTMLInputElement>('#aurora').addEventListener('change', (e) => {
      game.settings.aurora = (e.target as HTMLInputElement).checked;
      game.applySettings();
    });
    $<HTMLInputElement>('#mirror').addEventListener('change', (e) => (game.mirror = (e.target as HTMLInputElement).checked));
    const name = $<HTMLInputElement>('#name');
    name.addEventListener('input', () => {
      if (game.target) game.target.name = name.value.trim();
      game.saveSoon();
    });
    name.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === 'Escape') name.blur();
    });
    $('#view').addEventListener('pointerdown', () => this.toggleSky(false));
    window.addEventListener('resize', () => this.syncFrame());
    window.addEventListener('keydown', (e) => {
      if ((e.target instanceof HTMLInputElement && e.target.type === 'text') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector('dialog[open]')) return;
      const k = e.key.toLowerCase();
      if (k === 'm' && game.mode !== 'title') $('#sound').click();
      if ((k === 'h' || k === '?') && ['build', 'decorate', 'meet'].includes(game.mode)) this.toggleControls();
      if (k === 'p' && game.mode !== 'photo') game.enterPhoto();
      if (k === ' ' && game.mode === 'photo' && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        this.shoot();
      }
    });
    this.syncSettings();
    this.syncFrame();
    this.onMode(game.mode);
    this.onState();
  }

  /** Rewrites every text on the page in the chosen language. */
  private showLanguage(): void {
    setLanguage(this.game?.settings.language ?? language());
    this.translatePage();
    document.documentElement.lang = language();
    document.title = t('Snowfolk · build a snowman');
    $('#view').setAttribute('aria-label', t('A snowy field where you build snowmen with the mouse'));
    const dutch = language() === 'nl';
    this.root.querySelectorAll<HTMLElement>('.lang').forEach((b) => {
      b.textContent = dutch ? 'EN' : 'NL';
      b.lang = dutch ? 'en' : 'nl';
      b.title = dutch ? 'Play in English' : 'Speel in het Nederlands';
      b.setAttribute('aria-label', b.title);
    });
    if (!this.game) return;
    $('#swatches').dataset.key = '';
    $('#bubble').hidden = true;
    $('#toast').hidden = true;
    if (this.game.mode === 'decorate') this.renderItems();
    else this.onState();
  }

  // ───────────── Hooks called by the game

  onMode(mode: Mode): void {
    document.body.dataset.mode = mode;
    this.root.querySelectorAll<HTMLElement>('[data-show]').forEach((el) => {
      const show = el.dataset.show!.split(' ').includes(mode);
      el.classList.toggle('shown', show);
      el.inert = !show;
    });
    if (mode !== 'build' && mode !== 'decorate' && mode !== 'meet') this.toggleSky(false);
    this.root.querySelectorAll<HTMLElement>('[data-for]').forEach((el) => (el.hidden = !el.dataset.for!.split(' ').includes(mode)));
    if (mode === 'title' || mode === 'waking' || mode === 'photo') this.toggleControls(false);
    if (mode === 'decorate' && this.game) {
      $<HTMLInputElement>('#name').value = this.game.target?.name ?? '';
      this.renderItems();
    }
    if (mode === 'photo') {
      $('#bubble').hidden = true;
      this.syncFrame();
    }
  }

  onEscape(): boolean {
    let closed = false;
    if (!$('#controls-panel').hidden) {
      this.toggleControls(false);
      closed = true;
    }
    if (!$('#sky-panel').hidden) {
      this.toggleSky(false);
      closed = true;
    }
    return closed;
  }

  onState(): void {
    const g = this.game;
    if (!g) return;
    $<HTMLButtonElement>('#undo').disabled = !g.canUndo;
    const sound = $('#sound');
    const soundLabel = t(g.settings.muted ? 'Turn sound on' : 'Turn sound off');
    sound.innerHTML = g.settings.muted ? icons.soundOff : icons.soundOn;
    sound.title = soundLabel;
    sound.setAttribute('aria-label', soundLabel);
    $('#dance').textContent = t(g.dancing ? 'Stop dancing' : 'Dance!');
    if (g.mode === 'build') this.updateHint();
    if (g.mode === 'decorate') {
      this.root.querySelectorAll<HTMLElement>('#items button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.item === g.tool?.def.id)));
      this.renderSwatches();
      const wake = $('#wake');
      wake.textContent = t(g.target?.awake ? 'All done' : 'Bring to life');
      $('#tip').textContent = t(this.tip());
      const name = $<HTMLInputElement>('#name');
      if (document.activeElement !== name) name.value = g.target?.name ?? '';
    }
  }

  onTag(tag: { x: number; y: number; text: string; warn?: boolean } | null): void {
    const el = $('#tag');
    el.hidden = !tag;
    if (!tag) return;
    if (el.textContent !== tag.text) el.textContent = tag.text;
    el.classList.toggle('warn', !!tag.warn);
    el.style.transform = `translate(${tag.x.toFixed(1)}px, ${tag.y.toFixed(1)}px) translate(-50%, -110%)`;
  }

  onPick(at: { x: number; y: number; canStack: boolean } | null): void {
    const el = $('#ball-menu');
    if (el.hidden !== !at) el.hidden = !at;
    if (!at) return;
    $('#ball-stack').hidden = !at.canStack;
    const half = el.offsetWidth / 2 + 12;
    const x = Math.min(Math.max(at.x, half), window.innerWidth - half);
    el.style.transform = `translate(${x.toFixed(1)}px, ${Math.max(70, at.y).toFixed(1)}px) translate(-50%, -100%)`;
  }

  onDropSpots(spots: { x: number; y: number; on: boolean }[]): void {
    const box = $('#drop-spots');
    while (box.children.length > spots.length) box.lastChild!.remove();
    while (box.children.length < spots.length) box.append(Object.assign(document.createElement('div'), { innerHTML: icons.down }));
    spots.forEach((p, i) => {
      const el = box.children[i] as HTMLElement;
      el.classList.toggle('on', p.on);
      el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -100%)`;
    });
  }

  private toggleControls(open = $('#controls-panel').hidden): void {
    $('#controls-panel').hidden = !open;
    $('#controls').setAttribute('aria-expanded', String(open));
  }

  private bubbleTimer = 0;
  onBubble(text: string, seconds: number): void {
    const el = $('#bubble');
    el.hidden = true;
    if (!text) return;
    el.textContent = text;
    void el.offsetWidth;
    el.hidden = false;
    clearTimeout(this.bubbleTimer);
    this.bubbleTimer = window.setTimeout(() => (el.hidden = true), seconds * 1000);
  }
  onBubbleMove(x: number, y: number): void {
    const el = $('#bubble');
    const nx = Math.min(x, window.innerWidth - el.offsetWidth - 16);
    el.style.left = `${Math.max(12, nx).toFixed(1)}px`;
    el.style.top = `${Math.max(el.offsetHeight + 16, y).toFixed(1)}px`;
  }

  onToast(text: string): void {
    const el = $('#toast');
    el.hidden = true;
    void el.offsetWidth;
    el.textContent = text;
    el.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => (el.hidden = true), 3600);
  }

  // ───────────── Panels

  private updateHint(): void {
    const loose = this.game.stacks.filter((s) => !s.isSnowman).length;
    const plain = this.game.stacks.filter((s) => s.isSnowman && !s.awake);
    const tallest = Math.max(0, ...plain.map((s) => s.balls.length));
    let text: Text = 'Hold the mouse button on the snow and drag to roll a ball.';
    if (tallest >= 3) text = 'That is a fine snowman.';
    else if (tallest === 2) text = loose ? 'Drag the next ball against it and let go.' : 'Add a head, or start decorating.';
    else if (loose >= 2) text = 'Now drag one ball against the other and let go.';
    else if (loose === 1) text = 'Lovely. Roll another one, a bit smaller.';
    $('#hint').textContent = t(text);
    $('#hint-remove').hidden = !loose;
    $('#to-decorate').hidden = !plain.length;
  }

  private tip(): Text {
    const tool = this.game.tool;
    if (!tool) return 'Choose something below. Drag what you placed to move it, right-click to take it off.';
    if (tool.def.on === 'ground') return 'Click in the snow to put it down. Scroll to turn it.';
    if (tool.def.placement === 'neck' || tool.def.placement === 'wrap') return 'Click to place. Scroll to turn.';
    return 'Click to place. Scroll to turn. Shift and scroll to resize.';
  }

  private colorOf(id: string, colors?: string[]): string {
    return this.colors.get(id) ?? colors?.[0] ?? '#ffffff';
  }

  private renderItems(): void {
    this.root.querySelectorAll<HTMLElement>('[data-cat]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.cat === this.category)));
    const box = $('#items');
    box.replaceChildren(
      ...ITEMS.filter((i) => i.category === this.category).map((def) => {
        const b = document.createElement('button');
        b.dataset.item = def.id;
        b.innerHTML = `<img alt="" width="72" height="72" draggable="false" /><span>${t(def.label)}</span>`;
        // On press rather than click, so an item can be dragged straight onto the snowman.
        b.addEventListener('pointerdown', (e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          if (b.hasPointerCapture(e.pointerId)) b.releasePointerCapture(e.pointerId);
          this.choose(def.id, true);
        });
        b.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            this.choose(def.id, false);
          }
        });
        return b;
      }),
    );
    box.scrollLeft = 0;
    cancelAnimationFrame(this.thumbRaf);
    this.thumbRaf = 0;
    this.fillThumbs();
    this.onState();
  }

  private choose(id: string, fromPointer: boolean): void {
    const def = ITEMS.find((i) => i.id === id)!;
    this.game.sound.click();
    const again = this.game.tool?.def === def;
    if (again && !fromPointer) this.game.setTool(null);
    else this.game.setTool(def, this.colorOf(def.id, def.colors), fromPointer, again);
  }

  /** Portraits are drawn one per frame, so opening the tray never stutters. */
  private fillThumbs(): void {
    const next = [...this.root.querySelectorAll<HTMLElement>('#items button')].find((b) => !$<HTMLImageElement>('img', b).src);
    if (!next) return;
    const def = ITEMS.find((i) => i.id === next.dataset.item)!;
    const img = $<HTMLImageElement>('img', next);
    img.src = this.thumbs.get(def, this.colorOf(def.id, def.colors));
    if (!this.filled.has(def.id)) {
      this.filled.add(def.id);
      this.game.quality.pause(0.3);
      cancelAnimationFrame(this.thumbRaf);
      this.thumbRaf = requestAnimationFrame(() => this.fillThumbs());
    } else this.fillThumbs();
  }

  private renderSwatches(): void {
    const box = $('#swatches');
    const tool = this.game.tool;
    const colors = tool?.def.colors ?? [];
    const key = tool ? `${tool.def.id}|${tool.color}` : '';
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    box.replaceChildren(
      ...colors.map((c) => {
        const b = document.createElement('button');
        b.style.setProperty('--c', c);
        b.setAttribute('aria-label', t('Colour {n}', { n: c }));
        b.setAttribute('aria-pressed', String(c === tool!.color));
        b.addEventListener('click', () => {
          const def = this.game.tool?.def;
          if (!def) return;
          this.colors.set(def.id, c);
          this.game.setToolColor(c);
          const img = this.root.querySelector<HTMLImageElement>(`#items [data-item="${def.id}"] img`);
          if (img) img.src = this.thumbs.get(def, c);
        });
        return b;
      }),
    );
  }

  private toggleSky(open?: boolean): void {
    const panel = $('#sky-panel');
    const show = open ?? panel.hidden;
    if (panel.hidden === !show) return;
    panel.hidden = !show;
    $('#sky').setAttribute('aria-expanded', String(show));
  }

  private syncSettings(): void {
    const s = this.game.settings;
    $<HTMLInputElement>('#time').value = String(s.time);
    $<HTMLInputElement>('#fall').value = String(s.snowfall);
    $<HTMLInputElement>('#aurora').checked = s.aurora;
    this.root.querySelectorAll<HTMLElement>('[data-g]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.g === s.graphics)));
  }

  private open(id: string): void {
    this.toggleSky(false);
    ($(id) as HTMLDialogElement).showModal();
  }

  // ───────────── Photo

  private syncFrame(): void {
    const box = frameBox(this.frame);
    const v = $('#viewfinder');
    v.style.width = `${box.w}px`;
    v.style.height = `${box.h}px`;
    this.root.querySelectorAll<HTMLElement>('[data-frame]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.frame === this.frame)));
  }

  private shoot(): void {
    const g = this.game;
    if (g.mode !== 'photo') return;
    g.sound.shutter();
    const flash = $('#flash');
    flash.classList.remove('go');
    void flash.offsetWidth;
    flash.classList.add('go');
    const picture = g.snapshot(PHOTO.w, PHOTO.h, frameBox(this.frame).h / window.innerHeight);
    const names = g.stacks.filter((s) => s.isSnowman && s.name).map((s) => s.name);
    this.photoCanvas = composePhoto(picture, this.frame, g.target?.name || (names.length === 1 ? names[0] : ''));
    $<HTMLImageElement>('#photo-result').src = this.photoCanvas.toDataURL('image/jpeg', 0.9);
    this.open('#photo-dialog');
  }

  private savePhoto(): void {
    const slug = (this.game.target?.name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    this.photoCanvas?.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = slug ? `snowfolk-${slug}.png` : 'snowfolk-postcard.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    }, 'image/png');
  }
}
