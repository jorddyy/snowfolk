import type { BallData, DecoData, StackData } from './game/stack';
import { itemById } from './game/items';
import { MAX_BALLS, MAX_RADIUS, MIN_RADIUS } from './game/rules';
import { FIELD_RADIUS } from './world/terrain';
import type { Graphics } from './core/quality';
import { type Language, preferredLanguage } from './i18n';

export interface GroundItem {
  item: string;
  color: string;
  x: number;
  z: number;
  yaw: number;
  s: number;
}
export interface FieldData {
  stacks: StackData[];
  ground: GroundItem[];
}
export interface Settings {
  time: number;
  snowfall: number;
  aurora: boolean;
  muted: boolean;
  graphics: Graphics;
  language: Language;
}
export const DEFAULT_SETTINGS: Settings = { time: 0.62, snowfall: 0.4, aurora: true, muted: false, graphics: 'auto', language: 'en' };

const FIELD_KEY = 'snowfolk.field.v1';
const SETTINGS_KEY = 'snowfolk.settings.v1';

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const nums = (x: unknown, n: number): x is number[] => Array.isArray(x) && x.length === n && x.every(isNum);
const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' ? (x as Record<string, unknown>) : {});
const color = (x: unknown) => (typeof x === 'string' && /^#[0-9a-f]{3,8}$/i.test(x) ? x : '#c8402f');
const inField = (x: number, z: number) => Math.hypot(x, z) <= FIELD_RADIUS + 1;

/** Saved data can be old, hand-edited or damaged; keep only what is certainly fine. */
export function cleanField(raw: unknown): FieldData {
  const out: FieldData = { stacks: [], ground: [] };
  const root = obj(raw);
  for (const s of Array.isArray(root.stacks) ? root.stacks : []) {
    const d = obj(s);
    if (!isNum(d.x) || !isNum(d.z) || !inField(d.x, d.z) || !Array.isArray(d.balls)) continue;
    const balls: BallData[] = [];
    for (const b of d.balls.slice(0, MAX_BALLS)) {
      const bd = obj(b);
      if (!isNum(bd.r)) continue;
      const decos: DecoData[] = [];
      for (const x of Array.isArray(bd.decos) ? bd.decos.slice(0, 200) : []) {
        const dd = obj(x);
        if (typeof dd.item !== 'string' || !itemById.has(dd.item)) continue;
        if (!nums(dd.p, 3) || !nums(dd.q, 4) || !isNum(dd.s) || dd.s <= 0 || dd.s > 10) continue;
        decos.push({ item: dd.item, color: color(dd.color), p: dd.p as DecoData['p'], q: dd.q as DecoData['q'], s: dd.s, ...(dd.flip === true ? { flip: true } : {}) });
      }
      balls.push({
        r: Math.min(MAX_RADIUS, Math.max(MIN_RADIUS, bd.r)),
        v: isNum(bd.v) ? Math.abs(Math.floor(bd.v)) % 4 : 0,
        q: nums(bd.q, 4) && Math.hypot(...bd.q) > 0.1 ? (bd.q as BallData['q']) : [0, 0, 0, 1],
        decos,
      });
    }
    if (!balls.length) continue;
    out.stacks.push({
      id: typeof d.id === 'string' ? d.id : Math.random().toString(36).slice(2),
      x: d.x,
      z: d.z,
      facing: isNum(d.facing) ? d.facing : 0,
      name: typeof d.name === 'string' ? d.name.slice(0, 24) : '',
      awake: d.awake === true && balls.length > 1,
      balls,
    });
  }
  for (const g of Array.isArray(root.ground) ? root.ground.slice(0, 200) : []) {
    const d = obj(g);
    if (typeof d.item !== 'string' || !itemById.has(d.item) || !isNum(d.x) || !isNum(d.z) || !inField(d.x, d.z)) continue;
    out.ground.push({ item: d.item, color: color(d.color), x: d.x, z: d.z, yaw: isNum(d.yaw) ? d.yaw : 0, s: isNum(d.s) && d.s > 0 && d.s < 10 ? d.s : 1 });
  }
  return out;
}

export function cleanSettings(raw: unknown): Settings {
  const d = obj(raw);
  const unit = (x: unknown, fallback: number) => (isNum(x) ? Math.min(1, Math.max(0, x)) : fallback);
  const flag = (x: unknown, fallback: boolean) => (typeof x === 'boolean' ? x : fallback);
  return {
    time: unit(d.time, DEFAULT_SETTINGS.time),
    snowfall: unit(d.snowfall, DEFAULT_SETTINGS.snowfall),
    aurora: flag(d.aurora, true),
    muted: flag(d.muted, false),
    graphics: d.graphics === 'fast' || d.graphics === 'pretty' ? d.graphics : 'auto',
    language: d.language === 'en' || d.language === 'nl' ? d.language : preferredLanguage(),
  };
}

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}
function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private windows or a full disk: play on without saving.
  }
}

/** Null when nothing was ever saved here; an empty field is a choice. */
export const loadField = (): FieldData | null => {
  const raw = read(FIELD_KEY);
  return raw && typeof raw === 'object' ? cleanField(raw) : null;
};
export const saveField = (f: FieldData) => write(FIELD_KEY, f);
export const loadSettings = () => cleanSettings(read(SETTINGS_KEY));
export const saveSettings = (s: Settings) => write(SETTINGS_KEY, s);
