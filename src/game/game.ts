import * as THREE from 'three';
import { CameraRig } from '../core/camera';
import { angleDelta, clamp, damp, lerp, smoothstep } from '../core/math';
import { Post } from '../core/post';
import { LEVELS, QualityGovernor } from '../core/quality';
import { DANCE_BEAT, Sound } from '../audio/audio';
import { loadField, loadSettings, saveField, saveSettings, type FieldData, type GroundItem, type Settings } from '../storage';
import { Atmosphere } from '../world/atmosphere';
import { Particles } from '../world/particles';
import { Scenery } from '../world/scenery';
import { makeGroundMaterial, snowUniforms } from '../world/snowMaterial';
import { Snowfall } from '../world/snowfall';
import { buildTerrainGeometry, FIELD_RADIUS, raycastTerrain, terrainHeight } from '../world/terrain';
import { Trail } from '../world/trail';
import { demoContext, itemById, type ItemDef } from './items';
import { Life, type WakeEvent } from './life';
import { t } from '../i18n';
import { randomLine, randomName } from './names';
import { adjusted, clampSize, homeBall, mirrored, onPositiveSide, placeOnBall, rollOf, sizeOf, type Tool } from './placing';
import { canStack, type StackVerdict, growth, jointDistance, MAX_BALLS, MIN_RADIUS, sizeName, topSpeed } from './rules';
import { Ball, Deco, Stack, type DecoData } from './stack';
import { welcomeField } from './welcome';

export type Mode = 'title' | 'build' | 'decorate' | 'waking' | 'meet' | 'photo';

export interface Hooks {
  onMode(mode: Mode): void;
  /** Something changed that panels may show: tool, target, undo, counts. */
  onState(): void;
  onTag(tag: { x: number; y: number; text: string; warn?: boolean } | null): void;
  /** An empty text hides the bubble. */
  onBubble(text: string, seconds: number): void;
  onBubbleMove(x: number, y: number): void;
  /** Where to show the buttons of the clicked ball, if any. */
  onPick(at: { x: number; y: number; canStack: boolean } | null): void;
  onDropSpots(spots: { x: number; y: number; on: boolean }[]): void;
  onToast(text: string): void;
  /** Return true if a floating UI panel handled Escape. */
  onEscape?(): boolean;
}

interface Held {
  stack: Stack;
  ball: Ball;
  offset: THREE.Vector3;
  /** Set when hovering over another stack, ready to be put on top. */
  over: Stack | null;
  lastOver: Stack | null;
  /** A stack the ball is resting against; letting go puts it on top. */
  beside: Stack | null;
  /** Seconds the pointer has rested just above another stack. */
  dwell: number;
  air: number;
  rolled: number;
  fresh: boolean;
  snapshot: string;
  blocked: string | null;
}
interface Friend {
  data: GroundItem;
  deco: Deco;
  seed: number;
}
interface DecoHit {
  deco: Deco;
  stack: Stack | null;
  friend: Friend | null;
  distance: number;
}
interface Press {
  x: number;
  y: number;
  moved: boolean;
  /**
   * With a finger, nothing happens until it moves or lifts, because a second finger may follow:
   * `snow`, `ball` and `deco` are touches that can still become a tap, a drag or a pinch.
   */
  kind: 'orbit' | 'roll' | 'snowman' | 'carry' | 'tray' | 'none' | 'snow' | 'ball' | 'deco' | 'place' | 'pinch';
  /** The mouse or finger this belongs to. */
  id?: number;
  button?: number;
  stack?: Stack;
  onTop?: boolean;
  restore?: string;
  /** The item was already in hand, so a plain click puts it back. */
  again?: boolean;
  /** Where on the snow the finger came down. */
  spot?: { x: number; z: number };
  hit?: DecoHit;
}
/** Two fingers on the field: their distance, angle and middle. */
interface Pinch {
  gap: number;
  angle: number;
  x: number;
  y: number;
  /** Twisting only counts once it is clearly meant. */
  twist: number;
}
interface Ghost {
  key: string;
  decos: Deco[];
  /** What a click would place right now. */
  plan: { stack: Stack; ball: number; data: DecoData }[] | { ground: GroundItem } | null;
}

/** How far a finger may wander and still count as a tap. */
const TAP_SLACK = 10;
/** Pixels an item floats above the finger that drags it, so you can see where it goes. */
const FINGER_LIFT = 46;
/** Smallest radius in pixels that a finger can hit comfortably. */
const FINGER_REACH = 24;
const UNDO_LIMIT = 60;
const calmMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const v1 = new THREE.Vector3();
const v2 = new THREE.Vector3();
const v3 = new THREE.Vector3();
const pickSphere = new THREE.Sphere();
const tmpColor = new THREE.Color();
const smokeColor = new THREE.Color();
const magicSparkleColor = new THREE.Color('#ffd98a');
const swirlColors = ['#ffd27a', '#8fe6ff', '#ffa3cb'].map((c) => new THREE.Color(c).multiplyScalar(2));

/** How the field is framed while rolling and stacking. */
const FIELD_VIEW = { fov: 50, pitch: 0.155, shift: -0.14 };
/** How far the view can tilt up to the sky. */
const LOOK_UP = -0.5;

/** The tool size that belongs to a ground item of scale `s`. */
const groundSize = (def: ItemDef, s: number) => s / (def.id === 'robin' ? 1.3 : def.role === 'friend' || def.id === 'gift' ? 1 : 1.15);

export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly rig = new CameraRig();
  readonly sound = new Sound();
  readonly settings: Settings = loadSettings();
  readonly post: Post;
  readonly atmosphere: Atmosphere;
  readonly quality: QualityGovernor;
  mode: Mode = 'title';
  stacks: Stack[] = [];
  target: Stack | null = null;
  tool: Tool | null = null;
  /** Place left and right at once; off unless asked for, so every eye lands where you click. */
  mirror = false;
  dancing = false;

  private trail: Trail;
  private scenery = new Scenery();
  private snowfall = new Snowfall();
  private snowDust = new Particles(900, 0.9, false);
  private smoke = new Particles(40, 0.9, false);
  private magic = new Particles(700, 0.2, true);
  private friends: Friend[] = [];
  private lives = new Map<Stack, Life>();
  private held: Held | null = null;
  private press: Press | null = null;
  private ghost: Ghost = { key: '', decos: [], plan: null };
  private undoStack: string[] = [];
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2(0, 0);
  private pointerPx = { x: 0, y: 0 };
  private pointerInside = false;
  /** Whether the last press was a drag. */
  private pointerMoved = false;
  /** A loose ball that was clicked, so its remove button shows. */
  private picked: Stack | null = null;
  private hoverBall: Ball | null = null;
  private hoverDeco: Deco | null = null;
  private keys = new Set<string>();
  /** Whether the last input came from a finger or pen, which cannot hover, scroll or right-click. */
  private touch = false;
  private fingers = new Map<number, { x: number; y: number }>();
  private pinch: Pinch | null = null;
  /** What was just placed or tapped on a touch screen, so buttons can turn, resize or remove it. */
  private chosen: { decos: Deco[]; remembered: boolean } | null = null;
  private placed: Deco[] = [];
  private lampPool: THREE.PointLight[] = [];
  private lanterns: THREE.Object3D[] = [];
  private magicGlow = 0;
  private flash = 0;
  private time = 0;
  private lastDt = 1 / 60;
  private lastFov = 0;
  private frame = 0;
  private clock = performance.now();
  private shadowsDirty = true;
  private saveTimer = 0;
  private smokeDebt = 0;
  private dustTint = new THREE.Color();
  private bubbleStack: Stack | null = null;
  private bubbleTime = 0;
  private danceClock = 0;
  private lastSeen = new Map<Stack, number>();
  private size = { w: 1, h: 1 };
  hooks: Hooks;

  constructor(
    private canvas: HTMLCanvasElement,
    hooks: Hooks,
  ) {
    this.hooks = hooks;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance', alpha: false });
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // Post converts to sRGB itself
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.info.autoReset = false;
    this.post = new Post(this.renderer);
    this.atmosphere = new Atmosphere(this.scene);
    this.trail = new Trail();

    const ground = new THREE.Mesh(buildTerrainGeometry(), makeGroundMaterial(this.trail.texture));
    ground.receiveShadow = true;
    ground.matrixAutoUpdate = false;
    this.scene.add(ground, this.scenery.group, this.snowfall.points, this.snowDust.points, this.smoke.points, this.magic.points);
    for (let i = 0; i < 2; i++) {
      const l = new THREE.PointLight('#ffb765', 0, 9, 1.8);
      this.lampPool.push(l);
      this.scene.add(l);
    }

    const start = guessLevel(this.renderer);
    this.quality = new QualityGovernor(this.renderer.getContext() as WebGL2RenderingContext, this.settings.graphics, start, () => this.resize());
    this.applySettings();

    const saved = loadField();
    this.restore(saved ?? welcomeField());

    this.resize();
    this.frameTitle();
    this.rig.yaw = -0.1;
    this.rig.pitch = 0.07;
    this.rig.speed = 1.6;
    this.rig.snap();
    this.listen();
    // Prepare every material now, including hidden ones, so nothing stutters the first time it shows.
    // The spare ball also keeps the snowball shader loaded when the field is empty.
    const spare = new Ball(MIN_RADIUS);
    spare.pivot.visible = false;
    this.scene.add(spare.pivot);
    this.post.compile(this.scene, this.rig.camera);
  }

  /** The snowman nearest to the front stands beside the title, or below it on an upright screen. */
  private frameTitle(): void {
    const host = this.stacks.filter((s) => s.isSnowman).sort((a, b) => b.z - a.z)[0];
    const tall = Math.max(1, (host?.height ?? 0) / 3.2);
    const upright = this.size.h > this.size.w;
    this.rig.target.set((host?.x ?? 2.5) - (upright ? 0 : 2.3 * tall), 1.75 * tall, (host?.z ?? -5.2) - 0.4);
    this.rig.distance = 9.5 * tall;
    this.rig.shift = upright ? -0.16 : 0;
  }

  // ───────────────────────── Field state

  serialize(): FieldData {
    const held = this.held?.stack;
    return {
      stacks: this.stacks.filter((s) => s !== held).map((s) => s.toData()),
      ground: this.friends.map((f) => ({ ...f.data })),
    };
  }

  private restore(data: FieldData): void {
    for (const s of this.stacks) s.dispose();
    for (const f of this.friends) f.deco.dispose();
    this.stacks = [];
    this.friends = [];
    this.lives.clear();
    this.lastSeen.clear();
    this.hoverBall = null;
    this.hoverDeco = null;
    this.chosen = null;
    for (const d of data.stacks) this.addStack(Stack.fromData(d));
    for (const g of data.ground) this.addFriend(g);
    if (this.dancing) for (const life of this.lives.values()) life.setDancing(true);
    this.hushBubble();
    this.refreshLanterns();
    this.shadowsDirty = true;
  }

  private addStack(s: Stack): Stack {
    this.stacks.push(s);
    this.scene.add(s.root);
    this.lives.set(s, new Life(s, (e) => this.onWake(s, e)));
    this.stampBase(s);
    return s;
  }

  private dropStack(s: Stack): void {
    this.stacks = this.stacks.filter((x) => x !== s);
    this.lives.delete(s);
    this.lastSeen.delete(s);
    this.hoverBall = null;
    if (this.bubbleStack === s) this.hushBubble();
  }

  private addFriend(data: GroundItem): Deco {
    const def = itemById.get(data.item)!;
    const y = terrainHeight(data.x, data.z) - 0.02;
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), data.yaw);
    const deco = new Deco({ item: def.id, color: data.color, p: [data.x, y, data.z], q: q.toArray() as DecoData['q'], s: data.s }, demoContext(data.color));
    this.scene.add(deco.outer);
    this.friends.push({ data, deco, seed: Math.random() * 100 });
    this.trail.stamp(data.x, data.z, 0.24 * data.s, 0.04);
    return deco;
  }

  private stampBase(s: Stack): void {
    this.trail.stamp(s.x, s.z, s.base.radius * 0.8, 0.035 + s.base.radius * 0.1);
  }

  private remember(snapshot = JSON.stringify(this.serialize())): void {
    this.undoStack.push(snapshot);
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  undo(): void {
    if (this.press || this.held || this.mode === 'waking' || this.mode === 'photo' || this.mode === 'title') return;
    const snap = this.undoStack.pop();
    if (!snap) return;
    const id = this.target?.id;
    // Names are not part of undo: keep what is written in the name box.
    const names = new Map(this.stacks.map((s) => [s.id, s.name]));
    this.clearGhost();
    this.restore(JSON.parse(snap) as FieldData);
    for (const s of this.stacks) s.name = names.get(s.id) ?? s.name;
    this.target = this.stacks.find((s) => s.id === id && s.isSnowman) ?? null;
    if (!this.target && (this.mode === 'decorate' || this.mode === 'meet')) this.setMode('build');
    else if (this.mode === 'meet' && !this.target?.awake) this.setMode('decorate');
    this.sound.remove();
    this.changed();
  }

  private changed(): void {
    this.shadowsDirty = true;
    this.saveSoon();
    this.hooks.onState();
  }

  saveSoon(): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => saveField(this.serialize()), 400);
  }

  saveNow(): void {
    clearTimeout(this.saveTimer);
    saveField(this.serialize());
    saveSettings(this.settings);
  }

  clearField(): void {
    this.remember();
    this.clearGhost();
    this.target = null;
    this.restore({ stacks: [], ground: [] });
    this.trail.clear();
    this.setDancing(false);
    this.setMode('build');
    this.changed();
  }

  applySettings(): void {
    const s = this.settings;
    this.atmosphere.time = s.time;
    this.atmosphere.auroraOn = s.aurora;
    this.snowfall.amount = s.snowfall;
    this.sound.setMuted(s.muted);
    saveSettings(s);
  }

  // ───────────────────────── Modes

  setMode(mode: Mode): void {
    this.cancelPress();
    const prev = this.mode;
    this.mode = mode;
    if (this.dancing && (mode === 'build' || mode === 'decorate')) this.setDancing(false);
    if (prev === 'title') for (const s of this.stacks) s.root.visible = true;
    this.setTool(null);
    this.rig.speed = 5;
    this.rig.shift = 0;
    this.rig.fov = 42;
    this.rig.minDistance = 4;
    this.rig.maxDistance = 19;
    this.rig.minPitch = LOOK_UP;
    this.hooks.onTag(null);
    if (mode === 'build') {
      // Low and wide, with the field in the lower half, so the sky is always part of the view.
      this.rig.fov = FIELD_VIEW.fov;
      this.rig.shift = FIELD_VIEW.shift;
      this.target = null;
      if (prev === 'title') {
        this.rig.target.set(0, 1.1, -1.7);
        this.rig.yaw = 0;
        this.rig.pitch = FIELD_VIEW.pitch;
        this.rig.distance = 13.5;
        this.rig.speed = 2.2;
      } else if (prev !== 'photo') {
        this.rig.target.y = 1.1;
        this.rig.pitch = FIELD_VIEW.pitch;
        this.rig.distance = 13;
      }
    }
    if (mode === 'photo') {
      this.rig.minDistance = 2;
      if (prev === 'build') {
        this.rig.pitch = Math.min(this.rig.pitch, 0.2);
        this.rig.fov = FIELD_VIEW.fov;
        this.rig.shift = FIELD_VIEW.shift;
        this.rig.target.y = 1.2;
      }
    }
    for (const [s, life] of this.lives) if (mode === 'decorate' && s === this.target) life.reset();
    this.shadowsDirty = true;
    this.hooks.onMode(mode);
    this.hooks.onState();
  }

  private frameSnowman(s: Stack, tray: boolean): void {
    this.rig.target.set(s.x, s.groundY + s.height * 0.5, s.z);
    this.rig.distance = clamp(s.height * (tray ? 2.6 : 2.75), 3.4, 22);
    this.rig.minDistance = 1.6;
    this.rig.maxDistance = Math.max(14, this.rig.distance * 1.3);
    // Seen from low down, so the sky stands behind it.
    this.rig.pitch = tray ? 0.075 : 0.05;
    this.rig.shift = tray ? 0.1 : 0.02;
    if (tray && this.size.h < 480) {
      // A phone on its side: the tray covers a third of the picture.
      this.rig.distance *= 1.3;
      this.rig.shift = 0.16;
    }
  }

  decorate(s: Stack): void {
    this.target = s;
    if (!s.decorated) s.facing = this.rig.currentYaw;
    if (!s.name) s.name = randomName(this.stacks.map((x) => x.name));
    this.setMode('decorate');
    this.rig.yaw = s.facing;
    this.frameSnowman(s, true);
    this.changed();
  }

  meet(s: Stack): void {
    this.target = s;
    this.setMode('meet');
    this.rig.yaw = s.facing + 0.18;
    this.frameSnowman(s, false);
    const life = this.lives.get(s)!;
    life.hop();
    life.wave();
    this.say(s, randomLine('hello', s.name));
    this.sound.hello();
  }

  wake(): void {
    const s = this.target;
    if (!s) return;
    if (s.awake) return this.meet(s);
    this.remember();
    if (this.dancing) this.setDancing(false);
    this.setMode('waking');
    this.rig.yaw = s.facing - 0.35;
    this.frameSnowman(s, false);
    this.rig.pitch = 0.06;
    this.rig.speed = 1.8;
    this.lives.get(s)!.wake();
    this.hooks.onState();
  }

  private onWake(s: Stack, e: WakeEvent): void {
    const y = s.groundY;
    if (e === 'gather') this.sound.gather();
    if (e === 'burst') {
      this.sound.magic();
      this.flash = calmMotion.matches ? 0.12 : 0.55;
      this.magicGlow = 1.6;
      const colors = ['#ffd98a', '#9fe8ff', '#ff9ec4', '#c9b6ff', '#ffffff'].map((c) => new THREE.Color(c).multiplyScalar(2.2));
      for (const color of colors) {
        this.magic.emit(46, { x: s.x, y: y + s.height * 0.55, z: s.z, spread: 3.6, vy: 1.6, jitter: 0.3, size: 0.13, life: 1.8, gravity: 1.6, drag: 1.5, color });
      }
      this.puff(s.x, y + 0.1, s.z, s.base.radius, 40, 2.2);
    }
    if (e === 'land') {
      this.sound.thump(s.base.radius);
      this.puff(s.x, y + 0.1, s.z, s.base.radius, 46, 2);
      s.awake = true;
      this.changed();
    }
    if (e === 'hello') {
      this.sound.hello();
      this.say(s, s.name ? t("Hello! I'm {name}!", { name: s.name }) : t("Hello! I'm alive!"), 3);
    }
    if (e === 'done' && this.mode === 'waking') {
      this.lastSeen.delete(s);
      this.setMode('meet');
      this.rig.yaw = s.facing + 0.15;
      this.frameSnowman(s, false);
      this.setDancing(true);
    }
  }

  setDancing(on: boolean): void {
    this.dancing = on;
    this.danceClock = 0;
    this.sound.setDance(on);
    for (const life of this.lives.values()) life.setDancing(on);
    if (on && this.target?.awake) this.say(this.target, randomLine('dance', this.target.name), 2.6);
    this.hooks.onState();
  }

  removeTarget(): void {
    const s = this.target;
    if (!s) return;
    this.remember();
    this.crumble(s);
    this.setMode('build');
    this.changed();
  }

  private crumble(s: Stack): void {
    s.balls.forEach((b, i) => this.puff(s.x, s.groundY + s.centreY(i), s.z, b.radius, 26 + b.radius * 40, 1.4));
    this.sound.thump(0.3);
    this.dropStack(s);
    s.dispose();
    this.refreshLanterns();
  }

  say(s: Stack, text: string, seconds = 3.2): void {
    this.bubbleStack = s;
    this.bubbleTime = seconds;
    this.hooks.onBubble(text, seconds);
  }

  private hushBubble(): void {
    this.bubbleTime = 0;
    this.bubbleStack = null;
    this.hooks.onBubble('', 0);
  }

  // ───────────────────────── Tools

  /** `from` is the mouse or finger that is dragging the item out of the tray. */
  setTool(def: ItemDef | null, color?: string, from: { id: number; x: number; y: number; touch: boolean } | null = null, again = false): void {
    this.clearGhost();
    this.chosen = null;
    this.tool = def ? { def, color: color ?? def.colors?.[0] ?? '#ffffff', roll: 0, size: 1 } : null;
    if (def && from) {
      this.touch = from.touch;
      this.press = { x: from.x, y: from.y, id: from.id, moved: false, kind: 'tray', again };
    }
    this.hooks.onState();
  }
  setToolColor(color: string): void {
    if (this.tool) this.tool.color = color;
    this.clearGhost();
    this.hooks.onState();
  }

  private clearGhost(): void {
    this.ghost.decos.forEach((d) => d.dispose());
    this.ghost = { key: '', decos: [], plan: null };
  }

  private updateGhost(): void {
    const tool = this.tool;
    const target = this.target;
    if (!tool || !target || this.mode !== 'decorate' || !this.pointerInside || this.press?.kind === 'orbit' || this.press?.kind === 'pinch') {
      if (this.ghost.decos.length) this.clearGhost();
      return;
    }
    const ray = this.raycaster.ray;
    const { def } = tool;
    let ballHit: { index: number; dir: THREE.Vector3; distance: number } | null = null;
    if (def.on !== 'ground') {
      // Analytical ray-sphere intersection against the target snowman's balls.
      for (let index = 0; index < target.balls.length; index++) {
        const b = target.balls[index];
        b.pivot.getWorldPosition(pickSphere.center);
        pickSphere.radius = b.radius * 1.04;
        const hit = ray.intersectSphere(pickSphere, v1);
        if (!hit) continue;
        const distance = hit.distanceTo(ray.origin);
        if (!ballHit || distance < ballHit.distance) {
          const dir = b.mount.worldToLocal(v2.copy(hit)).normalize().clone();
          ballHit = { index, dir, distance };
        }
      }
    }
    const plans: { ball: number; data: DecoData }[] = [];
    let ground: GroundItem | null = null;
    if (ballHit) {
      const home = homeBall(target, tool, ballHit.index, ballHit.dir);
      const dir = ballHit.dir;
      const wantsFlip = (d: THREE.Vector3) => !!def.pair && !onPositiveSide(target, d);
      const middle = Math.abs(dir.x * Math.cos(target.facing) - dir.z * Math.sin(target.facing)) < 0.09;
      plans.push({ ball: home, data: placeOnBall(target, tool, home, dir, wantsFlip(dir) && !middle) });
      const other = def.pair && this.mirror && !tool.single ? mirrored(target, dir) : null;
      if (other) plans.push({ ball: home, data: placeOnBall(target, tool, home, other, wantsFlip(other)) });
    } else if (def.on !== 'ball') {
      const p = raycastTerrain(ray, v1, 40);
      const clearance = 0.35 * tool.size;
      if (p && Math.hypot(p.x, p.z) < FIELD_RADIUS && !this.stacks.some((s) => Math.hypot(p.x - s.x, p.z - s.z) < s.base.radius + clearance)) {
        ground = { item: def.id, color: tool.color, x: p.x, z: p.z, yaw: this.towardsCamera(p) + tool.roll, s: tool.size / groundSize(def, 1) };
      }
    }
    const key = ground ? `g|${def.id}|${tool.color}` : plans.map((p) => `${p.ball}|${def.id}|${tool.color}|${!!p.data.flip}|${Math.round(tool.size * 50)}`).join('&');
    if (key !== this.ghost.key) {
      this.clearGhost();
      this.ghost.key = key;
      const noShadow = (d: Deco) => {
        d.outer.traverse((o) => {
          if (o instanceof THREE.Mesh) o.castShadow = false;
        });
        return d;
      };
      if (ground) {
        const deco = noShadow(new Deco({ item: def.id, color: tool.color, p: [0, 0, 0], q: [0, 0, 0, 1], s: 1 }, demoContext(tool.color)));
        this.scene.add(deco.outer);
        this.ghost.decos = [deco];
      } else {
        this.ghost.decos = plans.map((p) => {
          const ctx = target.context(p.ball, p.data);
          // While it follows the pointer, assume a perfectly round ball; the real fit happens on placing.
          const round = (target.balls[p.ball].radius * 1.025) / p.data.s;
          const deco = noShadow(new Deco(p.data, def.placement === 'centre' ? { ...ctx, surface: () => round } : ctx));
          target.balls[p.ball].mount.add(deco.outer);
          return deco;
        });
      }
    }
    if (ground) {
      const d = this.ghost.decos[0].outer;
      d.position.set(ground.x, terrainHeight(ground.x, ground.z) - 0.02, ground.z);
      d.rotation.set(0, ground.yaw, 0);
      d.scale.setScalar(ground.s);
      this.ghost.plan = { ground };
    } else {
      plans.forEach((p, i) => {
        const d = this.ghost.decos[i].outer;
        d.position.fromArray(p.data.p);
        d.quaternion.fromArray(p.data.q);
        d.scale.setScalar(p.data.s);
      });
      this.ghost.plan = plans.length ? plans.map((p) => ({ stack: target, ...p })) : null;
    }
    const pulse = 1 + 0.025 * Math.sin(this.time * 6);
    this.ghost.decos.forEach((d) => d.inner.scale.setScalar(pulse));
  }

  private towardsCamera(p: { x: number; z: number }): number {
    const cam = this.rig.camera.position;
    return Math.atan2(cam.x - p.x, cam.z - p.z);
  }

  /** Puts the previewed item in place. Returns false when the pointer is not over a valid spot. */
  private placeTool(remember = true): boolean {
    this.updateGhost();
    const plan = this.ghost.plan;
    if (!plan) return false;
    if (remember) this.remember();
    this.placed = [];
    if ('ground' in plan) {
      this.placed.push(this.addFriend(plan.ground));
      this.puff(plan.ground.x, terrainHeight(plan.ground.x, plan.ground.z), plan.ground.z, 0.2, 12, 0.9);
    } else {
      for (const p of plan) {
        // One scarf per neck, one hat per head: a new one replaces the old.
        const place = this.tool!.def.placement;
        if (place === 'hat' || place === 'neck') {
          for (const d of [...p.stack.balls[p.ball].decos]) if (d.def.placement === place && (place === 'neck' || d.def.id === p.data.item || !stacksWith(d.def.id, p.data.item))) p.stack.undecorate(d);
        }
        const deco = p.stack.decorate(p.ball, p.data);
        this.placed.push(deco);
        deco.hover = 1.6;
        deco.outer.updateWorldMatrix(true, false);
        deco.outer.getWorldPosition(v1);
        this.snowDust.emit(7, { x: v1.x, y: v1.y, z: v1.z, spread: 0.7, jitter: 0.05, size: 0.035, life: 0.5, gravity: 2, color: this.dustTint });
      }
    }
    this.sound.place();
    this.clearGhost();
    this.refreshLanterns();
    this.changed();
    return true;
  }

  // ───────────────────────── Adjusting without a scroll wheel or right button

  private choose(decos: Deco[]): void {
    this.chosen = decos.length ? { decos, remembered: false } : null;
    for (const d of decos) d.hover = Math.max(d.hover, 1.6);
    this.hooks.onState();
  }

  /** Which buttons make sense for the chosen decoration, or null when nothing is chosen. */
  get adjustable(): { resize: boolean } | null {
    const deco = this.mode === 'decorate' ? this.chosen?.decos[0] : undefined;
    return deco ? { resize: deco.def.placement !== 'neck' && deco.def.placement !== 'wrap' } : null;
  }

  adjustChosen(turn: number, grow: number): void {
    const c = this.chosen;
    const target = this.target;
    if (!c || !target || this.press) return;
    // However often you press, one undo brings back how it was.
    if (!c.remembered) this.remember();
    // A mirrored pair turns in opposite directions; the one you touched follows the button.
    const side = c.decos[0].data.flip ? -turn : turn;
    let last: Tool | null = null;
    const decos = c.decos.map((deco) => {
      const friend = this.friends.find((f) => f.deco === deco);
      if (friend) {
        const { def } = deco;
        const size = clampSize(groundSize(def, friend.data.s) * grow);
        this.removeDeco({ deco, stack: null, friend });
        return this.addFriend({ ...friend.data, yaw: friend.data.yaw + turn, s: size / groundSize(def, 1) });
      }
      const ball = target.balls.findIndex((b) => b.decos.includes(deco));
      const data = adjusted(target, ball, deco.data, side, grow);
      target.undecorate(deco);
      const next = target.decorate(ball, data);
      last = { def: next.def, color: data.color, roll: rollOf(target, ball, data), size: sizeOf(target, ball, data) };
      return next;
    });
    this.chosen = { decos, remembered: true };
    // The next one from the same tray item gets the same turn and size.
    if (last && this.tool?.def === (last as Tool).def) Object.assign(this.tool, { roll: (last as Tool).roll, size: (last as Tool).size });
    this.hoverDeco = null;
    this.refreshLanterns();
    this.changed();
  }

  removeChosen(): void {
    const c = this.chosen;
    if (!c || this.press) return;
    this.remember();
    for (const deco of c.decos) {
      const friend = this.friends.find((f) => f.deco === deco) ?? null;
      this.removeDeco({ deco, stack: friend ? null : this.target, friend });
    }
    this.chosen = null;
    this.sound.remove();
    this.changed();
  }

  private refreshLanterns(): void {
    this.lanterns = [];
    this.scene.traverse((o) => {
      if (o.userData.lantern) this.lanterns.push(o);
    });
  }

  // ───────────────────────── Pointer

  private listen(): void {
    const c = this.canvas;
    window.addEventListener('contextmenu', (e) => {
      if (!(e.target instanceof HTMLInputElement) && (e.target as HTMLElement).id !== 'photo-result') e.preventDefault();
    });
    c.addEventListener('webglcontextrestored', () => this.recover());
    c.addEventListener('pointerdown', (e) => this.onDown(e));
    window.addEventListener('pointermove', (e) => this.onMove(e));
    window.addEventListener('pointerup', (e) => this.onUp(e));
    window.addEventListener('pointercancel', (e) => {
      this.fingers.delete(e.pointerId);
      if (this.press && (this.press.kind === 'pinch' || this.press.id === e.pointerId)) this.cancelPress();
    });
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.fingers.clear();
      this.cancelPress();
    });
    c.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    window.addEventListener('keydown', (e) => this.onKey(e));
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('resize', () => this.resize());
    // Turning a phone can report the new size late.
    new ResizeObserver(() => {
      if (c.clientWidth !== this.size.w || c.clientHeight !== this.size.h) this.resize();
    }).observe(c);
    window.addEventListener('pagehide', () => this.saveNow());
    // An app that is swiped away on a phone gets no other warning than this.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) return;
      this.cancelPress();
      this.saveNow();
    });
  }

  /** The browser took the graphics chip away and gave it back: redraw what only lived there. */
  private recover(): void {
    this.quality.recover();
    this.trail.clear();
    for (const s of this.stacks) this.stampBase(s);
    this.shadowsDirty = true;
  }

  private aim(e: PointerEvent | WheelEvent): void {
    this.pointerPx = { x: e.clientX, y: e.clientY };
    this.pointerInside = e.target === this.canvas;
    const p = this.press;
    // Grows with the distance dragged, so a tap lands exactly where you touch.
    const lifts = this.touch && p && (p.kind === 'tray' || p.kind === 'carry' || p.kind === 'place');
    const lift = lifts ? clamp(Math.hypot(e.clientX - p.x, e.clientY - p.y) - TAP_SLACK, 0, FINGER_LIFT) : 0;
    this.pointer.set((e.clientX / this.size.w) * 2 - 1, 1 - ((e.clientY - lift) / this.size.h) * 2);
    this.raycaster.setFromCamera(this.pointer, this.rig.camera);
  }

  /** The size in the field of `px` screen pixels at a distance from the camera. */
  private worldSize(px: number, distance: number): number {
    return (px * 2 * distance * Math.tan((this.rig.camera.fov * Math.PI) / 360)) / this.size.h;
  }

  /** The nearest ball under the pointer, ignoring the one in hand. */
  private pickBall(): { stack: Stack; index: number; distance: number } | null {
    let best: { stack: Stack; index: number; distance: number } | null = null;
    for (const stack of this.stacks) {
      if (stack === this.held?.stack) continue;
      stack.balls.forEach((b, index) => {
        b.pivot.getWorldPosition(pickSphere.center);
        // Slightly larger than 1 so clicking protruding snow bumps never falls through to the ground.
        pickSphere.radius = b.radius * 1.07;
        if (this.touch) pickSphere.radius = Math.max(pickSphere.radius, this.worldSize(FINGER_REACH, pickSphere.center.distanceTo(this.raycaster.ray.origin)));
        const hit = this.raycaster.ray.intersectSphere(pickSphere, v1);
        if (!hit) return;
        const distance = hit.distanceTo(this.raycaster.ray.origin);
        if (!best || distance < best.distance) best = { stack, index, distance };
      });
    }
    return best;
  }

  private pickDeco(): DecoHit | null {
    const objects: THREE.Object3D[] = this.friends.map((f) => f.deco.outer);
    this.target?.balls.forEach((b) => b.decos.forEach((d) => objects.push(d.outer)));
    const balls = this.target?.balls.map((b) => b.mesh) ?? [];
    const hit = this.raycaster.intersectObjects([...objects, ...balls], true)[0];
    if (hit) {
      let o: THREE.Object3D | null = hit.object;
      while (o && !o.userData.deco) o = o.parent;
      if (o) {
        const deco = o.userData.deco as Deco;
        const friend = this.friends.find((f) => f.deco === deco) ?? null;
        return { deco, stack: friend ? null : this.target, friend, distance: hit.distance };
      }
      // Small surface items (buttons, coal eyes) are easy to miss by a few pixels: allow a gentle margin on the hit ball.
      if (this.target) {
        const ball = this.target.balls.find((b) => b.mesh === hit.object);
        if (ball) {
          const reach = Math.max(0.14, this.touch ? this.worldSize(FINGER_REACH, hit.distance) : 0);
          let best: { deco: Deco; dist: number } | null = null;
          for (const d of ball.decos) {
            if (d.def.placement !== 'surface') continue;
            d.outer.getWorldPosition(v1);
            const dist = v1.distanceTo(hit.point);
            if (dist < reach && (!best || dist < best.dist)) best = { deco: d, dist };
          }
          if (best) return { deco: best.deco, stack: this.target, friend: null, distance: hit.distance };
        }
      }
    }
    return null;
  }

  private onDown(e: PointerEvent): void {
    this.touch = e.pointerType !== 'mouse';
    if (this.touch) {
      // Fingers belong to what they touch first; let go of that, so we can see what they end above.
      if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
      if (e.isPrimary) this.fingers.clear();
      this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.fingers.size === 2) this.startPinch();
      if (this.fingers.size > 1) return;
    }
    if (this.press) return;
    this.aim(e);
    const dismissed = !!this.picked;
    this.picked = null;
    const at = { x: e.clientX, y: e.clientY, id: e.pointerId, moved: false };
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (e.button !== 0 || (e.shiftKey && !this.tool)) {
      this.press = { ...at, kind: 'orbit', button: e.button };
      return;
    }
    if (this.mode === 'build') {
      const pick = this.pickBall();
      if (pick && pick.stack.isSnowman) {
        this.press = { ...at, kind: 'snowman', stack: pick.stack, onTop: pick.index === pick.stack.balls.length - 1 };
        return;
      }
      if (pick) {
        if (!this.touch) this.hold(pick.stack, false);
        this.press = { ...at, kind: this.touch ? 'ball' : 'roll', stack: pick.stack };
        return;
      }
      const p = raycastTerrain(this.raycaster.ray, v1, 60);
      if (p && Math.hypot(p.x, p.z) < FIELD_RADIUS - MIN_RADIUS && !this.blocked(p.x, p.z, MIN_RADIUS)) {
        const spot = { x: p.x, z: p.z };
        if (!this.touch) this.startBall(spot);
        this.press = { ...at, kind: this.touch ? 'snow' : 'roll', spot, again: dismissed };
        return;
      }
      this.press = { ...at, kind: 'orbit' };
      return;
    }
    if (this.mode === 'decorate') {
      if (this.tool) {
        this.updateGhost();
        const kind = !this.ghost.plan ? 'orbit' : this.touch ? 'place' : 'none';
        this.press = { ...at, kind };
        if (kind === 'none') this.placeTool();
        return;
      }
      const hit = this.pickDeco();
      if (hit) {
        this.press = this.touch ? { ...at, kind: 'deco', hit } : { ...at, kind: 'carry', restore: this.pickUp(hit) };
        return;
      }
    }
    if (this.mode === 'meet' || this.mode === 'photo' || this.mode === 'title') {
      const pick = this.pickBall();
      this.press = { ...at, kind: 'orbit', stack: pick?.stack };
      return;
    }
    this.press = { ...at, kind: 'orbit' };
  }

  /** Makes a new little ball on the snow and takes it in hand. */
  private startBall(spot: { x: number; z: number }): void {
    const snapshot = JSON.stringify(this.serialize());
    const s = new Stack(spot.x, spot.z);
    s.add(new Ball(MIN_RADIUS));
    this.addStack(s);
    this.hold(s, true, snapshot);
  }

  /** Takes a decoration in hand to move it. Returns the field as it was. */
  private pickUp(hit: DecoHit): string {
    const restore = JSON.stringify(this.serialize());
    const { item, color, s } = hit.deco.data;
    const def = itemById.get(item)!;
    const ball = hit.stack?.balls.findIndex((b) => b.decos.includes(hit.deco)) ?? -1;
    const size = hit.friend ? groundSize(def, s) : sizeOf(hit.stack!, ball, hit.deco.data);
    const roll = hit.friend ? hit.friend.data.yaw - this.towardsCamera(hit.friend.data) : rollOf(hit.stack!, ball, hit.deco.data);
    this.removeDeco(hit);
    this.setTool(def, color);
    Object.assign(this.tool!, { size, roll, single: true });
    return restore;
  }

  // Two fingers: move over the field, zoom and turn, like on a map.

  private readFingers(): Omit<Pinch, 'twist'> {
    const [a, b] = [...this.fingers.values()];
    return { gap: Math.max(20, Math.hypot(b.x - a.x, b.y - a.y)), angle: Math.atan2(b.y - a.y, b.x - a.x), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  private startPinch(): void {
    if (this.mode === 'title' || this.mode === 'waking') return;
    const p = this.press;
    const h = this.held;
    const barelyRolled = !!h?.fresh && h.rolled < 0.5;
    // A hand that is really busy with something is not disturbed by a second finger.
    if (p && p.moved && p.kind !== 'orbit' && p.kind !== 'place' && !barelyRolled) return;
    if (p?.kind === 'tray') return;
    if (h) {
      this.held = null;
      this.hooks.onTag(null);
      this.dropStack(h.stack);
      h.stack.dispose();
      this.shadowsDirty = true;
    }
    this.picked = null;
    this.press = { x: 0, y: 0, moved: true, kind: 'pinch' };
    this.pinch = { ...this.readFingers(), twist: 0 };
  }

  private movePinch(): void {
    const last = this.pinch;
    if (!last || this.fingers.size < 2) return;
    const now = this.readFingers();
    const dx = now.x - last.x;
    const dy = now.y - last.y;
    const turn = angleDelta(last.angle, now.angle);
    const twist = last.twist + turn;
    this.rig.zoom(last.gap / now.gap);
    if (Math.abs(twist) > 0.16) this.rig.orbit(turn, 0);
    if (this.mode === 'build' || this.mode === 'photo') {
      const k = this.worldSize(1, this.rig.viewDistance);
      this.rig.pan(-dx * k, dy * k * 2);
    } else this.rig.orbit(-dx * 0.0052, dy * 0.0042);
    this.pinch = { ...now, twist };
  }

  private removeDeco(hit: { deco: Deco; stack: Stack | null; friend: Friend | null }): void {
    this.hoverDeco = null;
    if (hit.friend) {
      this.friends = this.friends.filter((f) => f !== hit.friend);
      hit.deco.dispose();
    } else {
      hit.stack?.undecorate(hit.deco);
    }
    this.refreshLanterns();
    this.shadowsDirty = true;
  }

  private onMove(e: PointerEvent): void {
    if (e.pointerType !== 'mouse') {
      const finger = this.fingers.get(e.pointerId);
      if (finger) Object.assign(finger, { x: e.clientX, y: e.clientY });
      if (this.press?.kind === 'pinch') return this.movePinch();
      if (this.press?.id !== e.pointerId) return;
    } else {
      if (this.press && this.press.id !== e.pointerId) return;
      this.touch = false;
    }
    const dx = e.clientX - this.pointerPx.x;
    const dy = e.clientY - this.pointerPx.y;
    this.aim(e);
    const p = this.press;
    if (!p) return;
    const moveThreshold = p.button === 2 ? 12 : this.touch ? TAP_SLACK : 6;
    if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) > moveThreshold) {
      p.moved = true;
      if (p.kind === 'snow') {
        this.startBall(p.spot!);
        p.kind = 'roll';
      } else if (p.kind === 'ball') {
        this.hold(p.stack!, false);
        p.kind = 'roll';
      } else if (p.kind === 'deco') {
        p.restore = this.pickUp(p.hit!);
        p.kind = 'carry';
      }
      if (p.kind === 'snowman' && p.stack) {
        if (p.onTop && !p.stack.decorated) {
          this.liftOff(p.stack);
          p.kind = 'roll';
        } else {
          p.kind = 'orbit';
          if (p.stack.decorated && p.onTop) this.hooks.onToast(t('Take the decorations off first, then you can lift this ball.'));
        }
      }
    }
    if (p.kind === 'orbit' && p.moved) this.rig.orbit(-dx * 0.0052, dy * 0.0042);
  }

  private onUp(e: PointerEvent): void {
    this.sound.wake();
    this.fingers.delete(e.pointerId);
    const p = this.press;
    if (p?.kind === 'pinch') {
      if (this.fingers.size < 2) this.press = this.pinch = null;
      this.pointerInside = false;
      return;
    }
    if (!p || p.id !== e.pointerId) return;
    this.aim(e);
    this.press = null;
    this.pointerMoved = p.moved;
    this.finish(p, e);
    // A finger that has left points at nothing.
    if (this.touch) this.pointerInside = false;
  }

  private finish(p: Press, e: PointerEvent): void {
    if (p.kind === 'roll') {
      const loose = this.held && !this.held.fresh && !p.moved ? this.held.stack : null;
      this.release();
      this.picked = loose;
    }
    else if (p.kind === 'snowman' && p.stack && !p.moved) {
      if (p.stack.awake) this.meet(p.stack);
      else this.decorate(p.stack);
    } else if (p.kind === 'tray') {
      // Dragged straight from the tray onto the snowman
      if (p.moved && this.pointerInside) {
        if (this.placeTool()) {
          this.setTool(null);
          if (this.touch) this.choose(this.placed);
        } else if (this.touch) this.setTool(null);
      } else if (!p.moved && p.again) this.setTool(null);
    } else if (p.kind === 'carry') {
      const restore = p.restore!;
      if (!p.moved) {
        this.putBack(restore);
      } else {
        this.remember(restore);
        const kept = this.pointerInside && this.placeTool(false);
        if (!kept) this.sound.remove();
        this.setTool(null);
        if (kept && this.touch) this.choose(this.placed);
        this.changed();
      }
    } else if (p.kind === 'snow') {
      if (!p.again) this.hooks.onToast(t('Drag over the snow to roll a ball.'));
    } else if (p.kind === 'ball') this.picked = p.stack!;
    else if (p.kind === 'deco') this.choose([p.hit!.deco]);
    else if (p.kind === 'place') {
      if (this.placeTool()) this.choose(this.placed);
    } else if (p.kind === 'orbit' && !p.moved) {
      if (this.chosen) this.choose([]);
      if (e.button === 2) this.quickRemove();
      else if (p.stack?.awake) {
        this.lives.get(p.stack)!.hop();
        this.sound.giggle();
        this.puff(p.stack.x, p.stack.groundY + 0.05, p.stack.z, p.stack.base.radius, 14, 1.2);
        if (this.mode === 'meet' && !this.dancing) this.say(p.stack, randomLine('poke', p.stack.name), 2.8);
      }
    }
  }

  private cancelPress(): void {
    const p = this.press;
    this.press = null;
    this.pinch = null;
    this.picked = null;
    this.pointerMoved = false;
    if (p?.kind === 'roll') this.release();
    if (p?.kind === 'carry') this.putBack(p.restore!);
  }

  /** Returns a decoration that was picked up to where it was. */
  private putBack(field: string): void {
    this.clearGhost();
    const id = this.target?.id;
    this.restore(JSON.parse(field) as FieldData);
    this.target = this.stacks.find((s) => s.id === id) ?? null;
    this.setTool(null);
  }

  /** The button next to a clicked snowball. */
  removePicked(): void {
    const s = this.picked;
    this.picked = null;
    if (this.mode !== 'build' || !s || !this.stacks.includes(s)) return;
    this.remember();
    this.crumble(s);
    this.changed();
  }

  /** Arrows above everything the ball in hand can go on. */
  private showDropSpots(): void {
    const h = this.held;
    if (!h || !(h.rolled > 1 || !h.fresh)) return this.hooks.onDropSpots([]);
    this.hooks.onDropSpots(
      this.stacks
        .filter((s) => s !== h.stack && s !== h.over && this.accepts(s))
        .map((s) => ({ ...this.toScreen(v1.set(s.x, s.groundY + s.height + 0.1, s.z)), on: s === h.beside })),
    );
  }

  private showPicked(): void {
    const s = this.picked;
    if (!s || this.held || this.mode !== 'build' || !this.stacks.includes(s)) {
      this.picked = null;
      return this.hooks.onPick(null);
    }
    this.hooks.onPick({ ...this.toScreen(v1.set(s.x, s.groundY + s.height + 0.12, s.z)), canStack: !!this.neighbour(s) });
  }

  /** Right-click or Delete: take off a decoration, or crumble a loose snowball. */
  private quickRemove(): void {
    if (this.mode === 'decorate') {
      const hit = this.pickDeco();
      if (hit) {
        this.remember();
        this.removeDeco(hit);
        this.sound.remove();
        this.changed();
        return;
      }
      if (this.tool) this.setTool(null);
    } else if (this.mode === 'build') {
      const pick = this.pickBall();
      const friend = this.pickDeco();
      if (friend?.friend && (!pick || friend.distance < pick.distance)) {
        this.remember();
        this.removeDeco(friend);
        this.sound.remove();
        this.changed();
        return;
      }
      if (!pick || pick.stack.isSnowman) return;
      this.remember();
      this.crumble(pick.stack);
      this.changed();
    }
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    this.aim(e);
    const delta = clamp(e.deltaY * (e.deltaMode === 1 ? 24 : 1), -120, 120);
    if (this.mode === 'title' || this.mode === 'waking') return;
    if (this.tool && this.ghost.plan && this.mode === 'decorate' && !e.ctrlKey) {
      if (e.shiftKey || e.altKey) this.resizeTool(Math.exp(-(delta || e.deltaX) * 0.0016));
      else this.tool.roll += delta * 0.0022;
      return;
    }
    this.rig.zoom(Math.exp(delta * (e.ctrlKey ? 0.008 : 0.0013)));
  }

  resizeTool(factor: number): void {
    if (this.tool) this.tool.size = clampSize(this.tool.size * factor);
  }

  private onKey(e: KeyboardEvent): void {
    if (e.target instanceof HTMLInputElement && e.target.type === 'text') return;
    if (document.querySelector('dialog[open]')) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z') {
      e.preventDefault();
      this.undo();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (this.tool && (k === '[' || k === ']')) this.tool.roll += k === '[' ? 0.14 : -0.14;
    if (this.tool && (k === '-' || k === '+' || k === '=')) this.resizeTool(k === '-' ? 0.92 : 1.09);
    if (k === 'delete' || k === 'backspace') {
      if (this.picked) this.removePicked();
      else if (!this.press) this.quickRemove();
    }
    if (k === 'escape') {
      if (this.hooks.onEscape?.()) return;
      this.picked = null;
      if (this.press?.kind === 'carry') this.cancelPress();
      else if (this.tool) this.setTool(null);
      else if (this.mode === 'decorate' || this.mode === 'meet') this.setMode('build');
      else if (this.mode === 'photo') this.leavePhoto();
      else if (document.fullscreenElement) void document.exitFullscreen();
    }
    if (['arrowleft', 'arrowright', 'arrowup', 'arrowdown', 'w', 'a', 's', 'd', 'q', 'e'].includes(k)) {
      if (e.target instanceof HTMLInputElement && e.target.type === 'range') return;
      if (k.startsWith('arrow')) e.preventDefault();
      this.keys.add(k);
    }
  }

  private beforePhoto: Mode = 'build';
  enterPhoto(): void {
    if (this.mode === 'photo' || this.mode === 'waking' || this.mode === 'title') return;
    this.cancelPress();
    const target = this.target;
    this.beforePhoto = this.mode;
    this.setMode('photo');
    this.target = target;
    if (target) this.rig.target.set(target.x, target.groundY + target.height * 0.52, target.z);
  }
  leavePhoto(): void {
    const t = this.target;
    if (t && this.beforePhoto === 'decorate') this.decorate(t);
    else if (t && this.beforePhoto === 'meet') {
      this.setMode('meet');
      this.target = t;
      this.frameSnowman(t, false);
    } else this.setMode('build');
  }

  // ───────────────────────── Rolling and stacking

  private groundTarget(y: number, out: THREE.Vector3): THREE.Vector3 {
    const { origin: o, direction: d } = this.raycaster.ray;
    const far = 45;
    let t = d.y < -0.01 ? (y - o.y) / d.y : far;
    if (t < 0 || t > far) t = far;
    return out.copy(d).multiplyScalar(t).add(o);
  }

  private hold(s: Stack, fresh: boolean, snapshot = JSON.stringify(this.serialize())): void {
    const offset = new THREE.Vector3(s.x, 0, s.z).sub(this.groundTarget(s.groundY + s.base.radius, v1));
    offset.y = 0;
    if (offset.length() > s.base.radius * 1.5) offset.setLength(s.base.radius * 1.5);
    this.held = { stack: s, ball: s.base, offset, over: null, lastOver: null, beside: null, dwell: 0, air: 0, rolled: 0, fresh, snapshot, blocked: null };
  }

  /** Takes the top ball off a snowman and into the hand. */
  private liftOff(from: Stack): void {
    const snapshot = JSON.stringify(this.serialize());
    this.lives.get(from)!.reset();
    from.awake = false;
    const ball = from.removeTop();
    const s = new Stack(from.x, from.z);
    s.add(ball);
    this.addStack(s);
    this.hold(s, false, snapshot);
    Object.assign(this.held!, { over: from, lastOver: from, air: 1 });
    this.sound.lift();
  }

  private blocked(x: number, z: number, r: number): boolean {
    v2.set(x, 0, z);
    this.resolve(v2, r, null);
    return Math.hypot(v2.x - x, v2.z - z) > 0.02;
  }

  /** Slides a circle out of everything solid and back into the field. */
  private resolve(p: THREE.Vector3, r: number, self: Stack | null): void {
    const push = (x: number, z: number, min: number) => {
      const dx = p.x - x;
      const dz = p.z - z;
      const d = Math.hypot(dx, dz);
      if (d >= min) return;
      const k = d > 1e-4 ? min / d : 0;
      p.x = d > 1e-4 ? x + dx * k : x + min;
      p.z = d > 1e-4 ? z + dz * k : z;
    };
    for (let i = 0; i < 4; i++) {
      for (const s of this.stacks) if (s !== self) push(s.x, s.z, (r + s.base.radius) * 0.96);
      for (const o of this.scenery.obstacles) push(o.x, o.z, o.r + r);
      for (const f of this.friends) push(f.data.x, f.data.z, 0.24 * f.data.s + r * 0.8);
      const d = Math.hypot(p.x, p.z);
      const max = FIELD_RADIUS - r * 0.5;
      if (d > max) {
        p.x *= max / d;
        p.z *= max / d;
      }
    }
  }

  /**
   * The stack a held ball would go on. Pointing at it always counts. So does pointing just above it,
   * where people naturally aim to put something on top, but only when `near` is set.
   */
  private findOver(held: Held, near: boolean): { stack: Stack; verdict: StackVerdict | 'decorated' } | null {
    const ray = this.raycaster.ray;
    const found = (reach: (s: Stack) => boolean): Stack | null => {
      let best: Stack | null = null;
      let bestD = Infinity;
      for (const s of this.stacks) {
        const d = Math.hypot(s.x - ray.origin.x, s.z - ray.origin.z);
        if (s !== held.stack && d < bestD && reach(s)) {
          best = s;
          bestD = d;
        }
      }
      return best;
    };
    const touches = (s: Stack, y: number, r: number) => {
      pickSphere.center.set(s.x, s.groundY + y, s.z);
      pickSphere.radius = r;
      return ray.intersectsSphere(pickSphere);
    };
    const at = found((s) => s.balls.some((b, i) => touches(s, s.centreY(i), b.radius * (b === s.top ? 1.08 : 0.95))));
    const above = () =>
      found((s) => {
        // A little sticky, so the ball does not flicker at the edge.
        const wide = Math.max(s.top.radius, held.ball.radius) * (s === held.over ? 1.4 : 1.1);
        const from = s.centreY(s.balls.length - 1);
        const to = s.height + held.ball.radius * 1.8;
        for (let y = from; ; y = Math.min(to, y + wide * 0.5)) {
          if (touches(s, y, wide)) return true;
          if (y >= to) return false;
        }
      });
    const s = at ?? (near ? above() : null);
    if (!s) return null;
    if (s.top.decos.length) return { stack: s, verdict: 'decorated' };
    return { stack: s, verdict: canStack(s.top.radius, held.ball.radius, s.balls.length) };
  }

  private updateHeld(dt: number): void {
    const h = this.held;
    if (!h) {
      this.sound.rolling(0, 0, dt);
      return;
    }
    const s = h.stack;
    const aimed = this.press?.moved && (h.rolled > 0.3 || !h.fresh);
    // Rolling past behind a ball should not catch on it, so above it the pointer must rest for a moment.
    const near = aimed ? this.findOver(h, true) : null;
    h.dwell = near ? h.dwell + dt : 0;
    const over = near && (h.over || h.dwell > 0.16) ? near : aimed ? this.findOver(h, false) : null;
    const next = over && over.verdict !== 'too-tall' && over.verdict !== 'decorated' ? over.stack : null;
    h.blocked = over && !next ? (over.verdict === 'decorated' ? t('Take the decorations off its head first') : t('{n} balls is the limit', { n: MAX_BALLS })) : null;
    if (next !== h.over) {
      if (next) {
        this.sound.lift();
        h.lastOver = next;
      } else {
        // Come down where the pointer is.
        this.groundTarget(s.groundY + h.ball.radius, v1);
        this.resolve(v1, h.ball.radius, s);
        s.place(v1.x, v1.z);
      }
      h.over = next;
    }
    h.air = clamp(h.air + (h.over ? dt : -dt) * 4.2, 0, 1);

    let speed = 0;
    if (!h.over && h.air < 0.35) {
      this.groundTarget(s.groundY + h.ball.radius, v1);
      h.offset.multiplyScalar(Math.exp(-1.2 * dt));
      v1.add(h.offset);
      const dx = v1.x - s.x;
      const dz = v1.z - s.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.004) {
        const step = Math.min(dist * (1 - Math.exp(-11 * dt)), topSpeed(h.ball.radius) * dt);
        const from = { x: s.x, z: s.z };
        v1.set(s.x + (dx / dist) * step, 0, s.z + (dz / dist) * step);
        this.resolve(v1, h.ball.radius, s);
        const mx = v1.x - from.x;
        const mz = v1.z - from.z;
        const moved = Math.min(Math.hypot(mx, mz), 1);
        if (moved > 1e-4) {
          speed = moved / Math.max(dt, 1e-3);
          h.rolled += moved;
          const r = h.ball.radius;
          const ahead = r * 0.95;
          const fresh = this.trail.freshness(v1.x + (mx / moved) * ahead, v1.z + (mz / moved) * ahead);
          h.ball.roll(mx, mz);
          h.ball.setRadius(r + growth(r, moved, fresh) * this.appetite(h));
          s.place(v1.x, v1.z);
          const steps = Math.max(1, Math.ceil(moved / (r * 0.35)));
          for (let i = 1; i <= steps; i++) {
            const f = i / steps;
            this.trail.stamp(lerp(from.x, v1.x, f), lerp(from.z, v1.z, f), r * 0.8, 0.035 + r * 0.1);
          }
          if (Math.random() < speed * dt * 9) {
            this.snowDust.emit(1 + Math.floor(fresh * 2), {
              x: s.x + (mx / moved) * r * 0.6, y: s.groundY + 0.05, z: s.z + (mz / moved) * r * 0.6,
              vx: (mx / moved) * speed * 0.3, vy: 0.9, vz: (mz / moved) * speed * 0.3,
              spread: 0.6, jitter: r * 0.45, size: 0.055, life: 0.55, gravity: 4, color: this.dustTint,
            });
          }
          s.balls[0].pivot.position.y = s.restHeight(h.ball.radius);
        }
      }
      this.followHeld(dt);
    }
    this.sound.rolling(speed, h.ball.radius, dt);
    h.beside = !h.over && !h.blocked && this.press?.moved && (h.rolled > 1 || !h.fresh) ? (this.neighbour(s, 0.4) ?? this.looksBeside(h)) : null;

    // Blend between rolling on the ground and floating above the snowman.
    const goal = h.lastOver;
    if (h.air > 0 && goal && this.stacks.includes(goal)) {
      const k = smoothstep(0, 1, h.air);
      const topY = goal.groundY + goal.centreY(goal.balls.length - 1) + jointDistance(goal.top.radius, h.ball.radius);
      const float = 0.09 + 0.025 * Math.sin(this.time * 4);
      const ground = s.groundY + s.restHeight(h.ball.radius);
      s.root.position.x = lerp(s.x, goal.x, k);
      s.root.position.z = lerp(s.z, goal.z, k);
      s.root.position.y = s.groundY + (lerp(ground, topY + float, k) - ground) + Math.sin(k * Math.PI) * 0.35;
    } else {
      s.place(s.x, s.z);
    }

    v1.copy(s.root.position);
    v1.y += s.restHeight(h.ball.radius) + h.ball.radius * 1.15;
    const at = this.toScreen(v1);
    if (this.touch) at.y -= 30; // clear of the finger
    const text = h.blocked ?? t(h.over || h.beside ? 'Let go to stack' : h.rolled < 0.25 && h.fresh ? 'Keep rolling' : sizeName(h.ball.radius));
    this.hooks.onTag({ ...at, text, warn: !!h.blocked });
    this.shadowsDirty = true;
  }

  /** A finished ball on its way to a snowman should arrive at about the size you made it. */
  private appetite(h: Held): number {
    if (h.fresh) return 1;
    let near = Infinity;
    for (const s of this.stacks) if (s !== h.stack) near = Math.min(near, Math.hypot(s.x - h.stack.x, s.z - h.stack.z));
    return lerp(0.15, 1, smoothstep(1.5, 5.5, h.rolled)) * lerp(0.2, 1, smoothstep(1.5, 4.5, near));
  }

  /** Lets the view drift along when a ball is rolled towards the edge of the picture. */
  private followHeld(dt: number): void {
    const s = this.held!.stack;
    // Only when the mouse is near the edge of the picture, and slowly enough to stay in control.
    const ex = Math.max(0, Math.abs(this.pointer.x) - 0.66);
    const ey = Math.max(0, this.pointer.y - 0.5, -0.86 - this.pointer.y);
    const dx = s.x - this.rig.target.x;
    const dz = s.z - this.rig.target.z;
    const dist = Math.hypot(dx, dz);
    const step = Math.min(1, (ex + ey) * 4) * 3.6 * dt;
    if (step <= 0 || dist < 0.5) return;
    this.rig.target.x += (dx / dist) * step;
    this.rig.target.z += (dz / dist) * step;
    this.rig.keepInside(17);
  }

  private release(): void {
    const h = this.held;
    if (!h) return;
    // Let go quickly above a ball: that was meant to go on top as well.
    const last = !h.over && this.press === null && (h.rolled > 0.3 || !h.fresh) && this.pointerMoved ? this.findOver(h, true) : null;
    if (last && last.verdict !== 'too-tall' && last.verdict !== 'decorated') h.over = last.stack;
    if (this.pointerMoved) h.over ??= h.beside;
    this.held = null;
    this.hooks.onTag(null);
    const s = h.stack;
    if (h.over) {
      this.combine(s, h.over);
      this.remember(h.snapshot);
    } else if (h.fresh && h.rolled < 0.3) {
      this.puff(s.x, s.groundY + 0.1, s.z, 0.15, 10, 0.8);
      this.dropStack(s);
      s.dispose();
      this.hooks.onToast(t(this.touch ? 'Drag over the snow to roll a ball.' : 'Keep the button down and drag to roll.'));
      this.changed();
      return;
    } else {
      s.place(s.x, s.z);
      s.layout();
      if (h.rolled > 0.05 || h.air > 0) this.remember(h.snapshot);
      const dressed = this.stacks.some((o) => o !== s && o.top.decos.length > 0 && (h.blocked || Math.hypot(o.x - s.x, o.z - s.z) - o.base.radius - s.base.radius < 0.4));
      if (this.pointerMoved && dressed) this.hooks.onToast(t('This snowman is already dressed. Stack your ball with another loose ball.'));
    }
    this.changed();
  }

  /** Puts a loose ball on another stack, whatever their sizes, with a little hop. */
  private combine(loose: Stack, target: Stack): void {
    const from = new Map<Ball, THREE.Vector3>();
    for (const b of [loose.base, target.base]) from.set(b, b.pivot.getWorldPosition(new THREE.Vector3()));
    const ball = loose.balls.pop()!;
    this.dropStack(loose);
    loose.root.removeFromParent();
    this.lives.get(target)?.reset();
    const tooBig = canStack(target.top.radius, ball.radius, target.balls.length) === 'too-big';
    const moving = [ball];
    if (tooBig && !target.isSnowman) {
      // The larger ball belongs underneath, so they trade places.
      const small = target.removeTop();
      this.resolve(v1.set(target.x, 0, target.z), ball.radius, target);
      target.place(v1.x, v1.z);
      target.add(ball);
      target.add(small);
      this.stampBase(target);
      moving.push(small);
    } else {
      if (tooBig) ball.setRadius(target.top.radius);
      target.add(ball);
    }
    for (const b of moving) this.hops.set(b, { stack: target, from: from.get(b)!, t: 0 });
    this.updateHops(0);
    this.sound.lift();
  }

  private hops = new Map<Ball, { stack: Stack; from: THREE.Vector3; t: number }>();
  private updateHops(dt: number): void {
    for (const [ball, hop] of this.hops) {
      const { stack } = hop;
      const i = stack.balls.indexOf(ball);
      if (i < 0 || !this.stacks.includes(stack)) {
        this.hops.delete(ball);
        continue;
      }
      hop.t = Math.min(1, hop.t + dt / 0.38);
      const rest = i ? jointDistance(stack.balls[i - 1].radius, ball.radius) : stack.restHeight(ball.radius);
      const k = smoothstep(0, 1, hop.t);
      ball.pivot.position.copy(ball.pivot.parent!.worldToLocal(v1.copy(hop.from))).multiplyScalar(1 - k);
      ball.pivot.position.y += rest * k + (i ? Math.sin(k * Math.PI) * 0.45 : 0);
      this.shadowsDirty = true;
      if (hop.t < 1) continue;
      ball.pivot.position.set(0, rest, 0);
      this.hops.delete(ball);
      if (i !== stack.balls.length - 1) continue;
      this.sound.thump(ball.radius);
      this.puff(stack.x, stack.groundY + stack.centreY(i) - ball.radius * 0.8, stack.z, ball.radius * 0.8, 34, 1.3);
      this.wobble.set(stack, 0);
    }
  }

  private accepts(target: Stack): boolean {
    return !target.top.decos.length && target.balls.length < MAX_BALLS;
  }

  /** The nearest stack a loose ball could go on, within `reach` metres between their surfaces. */
  private neighbour(loose: Stack, reach = Infinity): Stack | null {
    let best: Stack | null = null;
    let bestGap = reach;
    for (const s of this.stacks) {
      if (s === loose || !this.accepts(s)) continue;
      const gap = Math.hypot(s.x - loose.x, s.z - loose.z) - s.base.radius - loose.base.radius;
      if (gap < bestGap) {
        bestGap = gap;
        best = s;
      }
    }
    return best;
  }

  /** Balls that touch in the picture, even if one is a few steps in front of the other. */
  private looksBeside(h: Held): Stack | null {
    const loose = h.stack;
    const disc = (s: Stack, i: number) => {
      const c = this.toScreen(v1.set(s.x, s.groundY + s.centreY(i), s.z));
      const edge = this.toScreen(v1.setY(v1.y + s.balls[i].radius));
      return { ...c, r: Math.abs(c.y - edge.y) };
    };
    const mine = disc(loose, 0);
    let best: Stack | null = null;
    let bestGap = Infinity;
    for (const s of this.stacks) {
      if (s === loose || !this.accepts(s) || Math.hypot(s.x - loose.x, s.z - loose.z) - s.base.radius - loose.base.radius > 3.2) continue;
      s.balls.forEach((_, i) => {
        const d = disc(s, i);
        const gap = Math.hypot(d.x - mine.x, d.y - mine.y) - d.r - mine.r;
        if (gap < Math.min(d.r, mine.r) * (s === h.beside ? 0.95 : 0.7) && gap < bestGap) {
          bestGap = gap;
          best = s;
        }
      });
    }
    return best;
  }

  /** The button next to a clicked snowball: no dragging needed. */
  stackPicked(): void {
    const s = this.picked;
    this.picked = null;
    const target = s && this.mode === 'build' && this.stacks.includes(s) ? this.neighbour(s) : null;
    if (!s || !target) return;
    this.remember();
    this.combine(s, target);
    this.changed();
  }

  private wobble = new Map<Stack, number>();
  private updateWobble(dt: number): void {
    for (const [s, t0] of this.wobble) {
      const t = t0 + dt;
      if (t > 0.9 || !this.stacks.includes(s)) {
        s.root.scale.setScalar(1);
        this.wobble.delete(s);
        continue;
      }
      this.wobble.set(s, t);
      const k = -0.11 * Math.exp(-t * 6) * Math.cos(t * 22);
      s.root.scale.set(1 - k * 0.5, 1 + k, 1 - k * 0.5);
      this.shadowsDirty = true;
    }
  }

  private puff(x: number, y: number, z: number, radius: number, count: number, power: number): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const c = Math.cos(a);
      const d = Math.sin(a);
      this.snowDust.emit(1, {
        x: x + c * radius * 0.85, y, z: z + d * radius * 0.85,
        vx: c * power * (0.4 + Math.random() * 0.6), vy: power * (0.25 + Math.random() * 0.55), vz: d * power * (0.4 + Math.random() * 0.6),
        jitter: 0.04, size: 0.075, life: 0.75, gravity: 3.2, drag: 1.4, color: this.dustTint,
      });
    }
  }

  // ───────────────────────── Frame

  toScreen(p: THREE.Vector3): { x: number; y: number } {
    const q = p.clone().project(this.rig.camera);
    return { x: ((q.x + 1) / 2) * this.size.w, y: ((1 - q.y) / 2) * this.size.h };
  }

  resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    const turned = w > h !== this.size.w > this.size.h;
    this.size = { w, h };
    if (turned && this.mode === 'title') this.frameTitle();
    if (turned && this.target && (this.mode === 'decorate' || this.mode === 'meet')) this.frameSnowman(this.target, this.mode === 'decorate');
    const level = LEVELS[this.quality.level];
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    const full = w * h * dpr * dpr;
    const k = Math.min(1, Math.sqrt(level.pixels / full));
    this.post.setSize(w * dpr * k, h * dpr * k, level.samples);
    this.atmosphere.setShadowSize(level.shadow);
    this.snowfall.density = level.flakes;
    this.updateParticleScale();
    this.shadowsDirty = true;
  }

  private updateParticleScale(): void {
    const fov = this.rig.camera.fov;
    this.lastFov = fov;
    const scale = this.post.height / (2 * Math.tan((fov * Math.PI) / 360));
    this.snowfall.uniforms.uScale.value = scale;
    this.snowDust.uniforms.uScale.value = scale;
    this.smoke.uniforms.uScale.value = scale;
    this.magic.uniforms.uScale.value = scale;
  }

  private updateHover(): void {
    let ball: Ball | null = null;
    let deco: Deco | null = null;
    let cursor = 'default';
    if (this.pointerInside && !this.press) {
      if (this.mode === 'build') {
        const pick = this.pickBall();
        ball = pick ? pick.stack.balls[pick.index] : null;
        cursor = pick ? (pick.stack.isSnowman ? 'pointer' : 'grab') : 'crosshair';
      } else if (this.mode === 'decorate') {
        if (this.tool) cursor = this.ghost.plan ? 'none' : 'default';
        else {
          deco = this.frame % 3 === 0 ? (this.pickDeco()?.deco ?? null) : this.hoverDeco;
          cursor = deco ? 'grab' : 'default';
        }
      } else if (this.mode === 'meet') cursor = this.pickBall()?.stack.awake ? 'pointer' : 'default';
      else if (this.mode === 'photo') cursor = 'move';
    } else if (this.press) {
      cursor = this.press.kind === 'orbit' && !this.press.moved ? 'default' : 'grabbing';
      if (this.press.kind === 'roll') ball = this.held?.ball ?? null;
    }
    this.hoverBall = ball;
    this.hoverDeco = deco;
    if (this.canvas.style.cursor !== cursor) this.canvas.style.cursor = cursor;
  }

  private updateKeys(dt: number): void {
    if (!this.keys.size || this.mode === 'title' || this.mode === 'waking') return;
    const on = (...k: string[]) => (k.some((x) => this.keys.has(x)) ? 1 : 0);
    const turn = on('q') - on('e');
    if (this.mode === 'build' || this.mode === 'photo') {
      const speed = this.rig.distance * 0.75 * dt;
      this.rig.pan((on('d', 'arrowright') - on('a', 'arrowleft')) * speed, (on('w', 'arrowup') - on('s', 'arrowdown')) * speed);
      this.rig.orbit(turn * dt * 1.6, 0);
    } else {
      this.rig.orbit((turn + on('a', 'arrowleft') - on('d', 'arrowright')) * dt * 1.6, (on('w', 'arrowup') - on('s', 'arrowdown')) * dt);
    }
  }

  private updateLives(dt: number): void {
    this.danceClock += dt;
    const beatPos = this.sound.beat() ?? this.danceClock / DANCE_BEAT;
    const base = { time: this.time, beat: beatPos % 1, beatIndex: Math.floor(beatPos) };
    const cam = this.rig.camera.position;
    let moving = false;
    for (const [s, life] of this.lives) {
      if (!life.active || (this.mode === 'decorate' && s === this.target)) continue;
      let gaze: THREE.Vector3 | null = null;
      if (this.pointerInside && this.mode !== 'title') {
        const d = Math.hypot(cam.x - s.x, cam.y - s.groundY - s.height * 0.8, cam.z - s.z);
        gaze = this.raycaster.ray.at(d * 0.72, v3);
      } else gaze = v3.copy(cam);
      life.update(dt, { ...base, gaze });
      if (life.activeMotion) moving = true;
      if (life.waking) this.swirl(s, dt);
      else if (this.lastSeen.has(s)) this.lastSeen.delete(s);
    }
    // Friends bob along to the music and hop about now and then
    this.friends.forEach((f) => {
      const isFriend = f.deco.def.role === 'friend';
      if (isFriend) {
        const t = this.time * 0.6 + f.seed;
        const mood = Math.sin(t) * Math.sin(t * 0.37 + 2) > 0.55 ? 1 : 0;
        const beat = this.dancing ? Math.sin(base.beat * Math.PI) : mood * Math.abs(Math.sin(this.time * 7 + f.seed));
        f.deco.inner.position.y = beat * 0.09;
        f.deco.inner.scale.set(1 - beat * 0.04 + 0.02, 0.97 + beat * 0.08, 1 - beat * 0.04 + 0.02);
        f.deco.inner.rotation.y = 0.25 * Math.sin(t * 0.8) + (this.dancing ? 0.3 * Math.sin((base.beatIndex + base.beat) * Math.PI) : 0);
        f.deco.inner.rotation.z = this.dancing ? 0.12 * Math.sin((base.beatIndex + base.beat) * Math.PI) : 0;
        if (beat > 0.02) moving = true;
      }
    });
    if (moving && this.frame % 2 === 0) this.shadowsDirty = true;
  }

  /** Magic dust that spirals up around a waking snowman. */
  private swirl(s: Stack, dt: number): void {
    const seen = (this.lastSeen.get(s) ?? 0) + dt;
    this.lastSeen.set(s, seen);
    const phase = seen;
    if (phase > 7.2) {
      this.lastSeen.delete(s);
      return;
    }
    if (phase < 2.1) {
      this.magicGlow = Math.max(this.magicGlow, phase * 0.45);
      for (let i = 0; i < 3; i++) {
        for (let n = 0; n < 2; n++) {
          const f = phase / 2.1;
          const a = phase * 7.5 + (i * Math.PI * 2) / 3 + n * 0.06;
          const rad = s.base.radius * lerp(1.75, 0.75, f) + 0.1;
          this.magic.emit(1, {
            x: s.x + Math.cos(a) * rad, y: s.groundY + 0.1 + f * s.height * 1.08, z: s.z + Math.sin(a) * rad,
            spread: 0.16, jitter: 0.025, vy: 0.12, size: 0.1, life: 1.1, gravity: 0.25, color: swirlColors[i],
          });
        }
      }
    }
  }

  tick(now: number): void {
    const raw = Math.min(1, Math.max(0, (now - this.clock) / 1000));
    this.clock = now;
    this.quality.tick(raw);
    this.step(Math.min(raw, 0.05));
    this.quality.measure(() => this.draw());
  }

  step(dt: number): void {
    this.lastDt = dt;
    this.time += dt;
    this.frame++;
    snowUniforms.uTime.value = this.time;
    if (this.mode === 'title') {
      if (!calmMotion.matches) this.rig.yaw = -0.1 + Math.sin(this.time * 0.11) * 0.13;
      // Nothing should block the view from right in front of the camera.
      const cam = this.rig.camera.position;
      for (const s of this.stacks) s.root.visible = Math.hypot(cam.x - s.x, cam.z - s.z) > 5;
    }
    if (this.mode === 'waking') this.rig.yaw += dt * 0.12;
    this.updateKeys(dt);
    this.rig.update(dt, this.size.w / this.size.h);
    if (Math.abs(this.rig.camera.fov - this.lastFov) > 0.05) this.updateParticleScale();
    this.raycaster.setFromCamera(this.pointer, this.rig.camera);
    this.updateHeld(dt);
    this.updateLives(dt);
    this.updateHops(dt);
    this.updateWobble(dt);
    this.updateGhost();
    this.updateHover();
    this.showPicked();
    this.showDropSpots();

    for (const s of this.stacks) {
      for (const b of s.balls) {
        const u = b.material.userData.uHover;
        const on = b === this.hoverBall || (this.mode === 'build' && !!this.hoverBall && s.isSnowman && s.balls.includes(this.hoverBall)) || (!!this.held && (s === this.held.beside || s === this.held.over));
        u.value = damp(u.value, on ? 1 : 0, 12, dt);
        for (const d of b.decos) this.popDeco(d, dt);
      }
    }
    for (const f of this.friends) this.popDeco(f.deco, dt);

    if (this.atmosphere.update(dt, this.rig.target, this.rig.viewDistance * 1.35)) this.shadowsDirty = true;
    this.scenery.update(this.time, this.atmosphere.lamps, this.atmosphere.haze);
    this.dustTint.copy(this.atmosphere.hemi.color).multiplyScalar(this.atmosphere.hemi.intensity * 0.5);
    this.dustTint.add(tmpColor.copy(this.atmosphere.sun.color).multiplyScalar(this.atmosphere.sun.intensity * 0.24));
    this.snowfall.update(this.dustTint);

    this.smokeDebt += dt * 5;
    while (this.smokeDebt > 1) {
      this.smokeDebt -= 1;
      const c = this.scenery.chimney;
      smokeColor.copy(this.dustTint).multiplyScalar(0.62);
      this.smoke.emit(1, { x: c.x, y: c.y, z: c.z, vx: 0.28, vy: 0.75, vz: 0.05, spread: 0.12, jitter: 0.1, size: 0.62, life: 4.2, gravity: -0.03, drag: 0.15, color: smokeColor });
    }
    if (this.dancing && this.atmosphere.night > 0.2 && Math.random() < dt * 14) {
      for (const s of this.stacks) {
        if (!s.awake) continue;
        const a = Math.random() * 7;
        this.magic.emit(1, { x: s.x + Math.cos(a) * 1.2, y: s.groundY + Math.random() * s.height, z: s.z + Math.sin(a) * 1.2, vy: 0.4, spread: 0.1, size: 0.07, life: 1.8, color: magicSparkleColor });
      }
    }
    this.snowDust.update(dt);
    this.smoke.update(dt);
    this.magic.update(dt);
    this.updateLamps(dt);

    this.flash = damp(this.flash, 0, 5, dt);
    this.post.flash = this.flash;
    this.post.exposure = this.atmosphere.exposure;
    this.post.bloomStrength = lerp(0.42, 0.72, this.atmosphere.night);

    if (this.bubbleTime > 0 && this.bubbleStack) {
      this.bubbleTime -= dt;
      const s = this.bubbleStack;
      s.top.pivot.getWorldPosition(v1);
      v1.y += s.top.radius * 1.25;
      // Beside the head, so hats stay visible
      const right = v2.setFromMatrixColumn(this.rig.camera.matrixWorld, 0);
      v1.addScaledVector(right, s.top.radius * 1.15);
      const p = this.toScreen(v1);
      this.hooks.onBubbleMove(p.x, p.y);
    }
  }

  private popDeco(d: Deco, dt: number): void {
    const goal = d === this.hoverDeco ? 0.6 : 0;
    if (Math.abs(d.hover - goal) < 0.002 && goal === 0) return;
    d.hover = damp(d.hover, goal, 11, dt);
    d.outer.scale.setScalar(d.data.s * (1 + d.hover * 0.1));
    this.shadowsDirty = true;
  }

  private updateLamps(dt: number): void {
    this.magicGlow = damp(this.magicGlow, 0, 1.7, dt);
    const spots: { p: THREE.Vector3; power: number; color: string }[] = [];
    const s = this.target;
    if (this.magicGlow > 0.02 && s) {
      spots.push({ p: v1.set(s.x, s.groundY + s.height * 0.6, s.z).add(s.faceDir(v2).multiplyScalar(s.base.radius + 0.7)).clone(), power: this.magicGlow * 9, color: '#ffdca0' });
    }
    const near = this.lanterns
      .map((o) => o.getWorldPosition(new THREE.Vector3()))
      .sort((a, b) => a.distanceToSquared(this.rig.target) - b.distanceToSquared(this.rig.target));
    for (const p of near) spots.push({ p, power: 4.2 * this.atmosphere.lamps, color: '#ffae58' });
    this.lampPool.forEach((l, i) => {
      const spot = spots[i];
      l.intensity = spot ? spot.power : 0;
      if (spot) {
        l.position.copy(spot.p);
        l.color.set(spot.color);
      }
    });
  }

  draw(target: THREE.WebGLRenderTarget | null = null): void {
    this.renderer.info.reset();
    this.trail.render(this.renderer, target ? 0 : this.lastDt, this.settings.snowfall);
    this.atmosphere.sky.prepare(this.renderer, this.rig.camera, this.post.width, this.post.height);
    if (this.shadowsDirty) {
      this.renderer.shadowMap.needsUpdate = true;
      this.shadowsDirty = false;
      for (const life of this.lives.values()) life.shadowsDrawn();
    }
    this.post.render(this.scene, this.rig.camera, target);
  }

  /** Draws the current view at print size, zoomed to `fraction` of the screen height. */
  snapshot(width: number, height: number, fraction: number): HTMLCanvasElement {
    const cam = this.rig.camera;
    const old = { fov: cam.fov, aspect: cam.aspect, view: cam.view ? { ...cam.view } : null };
    const rt = new THREE.WebGLRenderTarget(width, height, { depthBuffer: false });
    this.ghost.decos.forEach((d) => (d.outer.visible = false));
    cam.fov = (Math.atan(Math.tan((old.fov * Math.PI) / 360) * fraction) * 360) / Math.PI;
    cam.aspect = width / height;
    // The picture on screen may be moved up or down; the photo must show the same part.
    const shift = old.view ? old.view.offsetY / old.view.fullHeight : 0;
    cam.setViewOffset(width, height, 0, (shift / fraction) * height, width, height);
    const flakes = this.snowfall.uniforms.uScale.value;
    const scale = height / (2 * Math.tan((cam.fov * Math.PI) / 360));
    for (const u of [this.snowfall.uniforms, this.snowDust.uniforms, this.smoke.uniforms, this.magic.uniforms]) u.uScale.value = scale;
    this.post.setSize(width, height, 4);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    try {
      this.draw(rt);
      const px = new Uint8Array(width * height * 4);
      this.renderer.readRenderTargetPixels(rt, 0, 0, width, height, px);
      const image = new ImageData(width, height);
      for (let y = 0; y < height; y++) {
        image.data.set(px.subarray((height - 1 - y) * width * 4, (height - y) * width * 4), y * width * 4);
      }
      canvas.getContext('2d')!.putImageData(image, 0, 0);
    } finally {
      rt.dispose();
      this.ghost.decos.forEach((d) => (d.outer.visible = true));
      cam.fov = old.fov;
      cam.aspect = old.aspect;
      cam.clearViewOffset();
      if (old.view) cam.setViewOffset(old.view.fullWidth, old.view.fullHeight, old.view.offsetX, old.view.offsetY, old.view.width, old.view.height);
      cam.updateProjectionMatrix();
      for (const u of [this.snowfall.uniforms, this.snowDust.uniforms, this.smoke.uniforms, this.magic.uniforms]) u.uScale.value = flakes;
      this.resize();
      this.quality.pause(1.5);
    }
    return canvas;
  }
}

/** Earmuffs or antlers can be worn together with another hat. */
function stacksWith(a: string, b: string): boolean {
  const extra = ['earmuffs', 'antlers'];
  return extra.includes(a) !== extra.includes(b);
}

/** A first guess at what the graphics chip can handle; the governor corrects it while playing. */
function guessLevel(renderer: THREE.WebGLRenderer): number {
  const gl = renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  if (/swiftshader|llvmpipe|software|basic render/i.test(name)) return 0;
  if (/(nvidia|geforce|rtx|radeon (rx|pro)|apple m\d|arc)/i.test(name)) return 4;
  return 2;
}
