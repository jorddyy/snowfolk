import { language, t } from '../i18n';

export type Frame = 'postcard' | 'instant' | 'plain';
export const PHOTO = { w: 1800, h: 1200 };

/** Size of the viewfinder on screen: 3:2, or square for an instant print. */
export function frameBox(frame: Frame): { w: number; h: number } {
  const shape = frame === 'instant' ? 1 : 1.5;
  const h = Math.min(window.innerHeight * 0.74, (window.innerWidth * (window.innerWidth < 700 ? 0.94 : 0.86)) / shape);
  return { w: Math.round(h * shape), h: Math.round(h) };
}

const TITLE = "'Bagel Fat One', sans-serif";
const TEXT = "'Nunito Variable', sans-serif";

/** Puts the picture on paper: a postcard with a stamp, an instant print, or as it is. */
export function composePhoto(picture: HTMLCanvasElement, frame: Frame, name: string): HTMLCanvasElement {
  if (frame === 'plain') return picture;
  const canvas = document.createElement('canvas');
  const c = canvas.getContext('2d')!;
  const date = new Date().toLocaleDateString(language() === 'nl' ? 'nl-NL' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  if (frame === 'instant') {
    const m = 70;
    canvas.width = 1200 + m * 2;
    canvas.height = 1200 + m + 250;
    c.fillStyle = '#fbf9f4';
    c.fillRect(0, 0, canvas.width, canvas.height);
    c.drawImage(picture, (picture.width - picture.height) / 2, 0, picture.height, picture.height, m, m, 1200, 1200);
    c.textAlign = 'center';
    c.fillStyle = '#23407c';
    const title = name || t('Out in the snow');
    fit(c, title, 88, 1100, TITLE);
    c.fillText(title, canvas.width / 2, 1200 + m + 118);
    c.fillStyle = '#6b7690';
    c.font = `600 40px ${TEXT}`;
    c.fillText(date, canvas.width / 2, 1200 + m + 186);
    return canvas;
  }
  const m = 56;
  canvas.width = picture.width + m * 2;
  canvas.height = picture.height + m * 2;
  c.fillStyle = '#fffaf0';
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.drawImage(picture, m, m);
  const text = name ? t('Greetings from {name}', { name }) : t('Greetings from the snow');
  c.textAlign = 'left';
  fit(c, text, 122, 1240, TITLE);
  c.lineJoin = 'round';
  c.lineWidth = 26;
  c.strokeStyle = '#c8402f';
  c.strokeText(text, m + 60, canvas.height - m - 74);
  c.fillStyle = '#fffaf0';
  c.fillText(text, m + 60, canvas.height - m - 74);
  stamp(c, canvas.width - m - 250, m + 46, date);
  return canvas;
}

function fit(c: CanvasRenderingContext2D, text: string, size: number, max: number, family: string): void {
  do {
    c.font = `${size}px ${family}`;
    size -= 4;
  } while (c.measureText(text).width > max && size > 30);
}

function stamp(c: CanvasRenderingContext2D, x: number, y: number, date: string): void {
  const w = 196;
  const h = 236;
  c.save();
  c.translate(x + w / 2, y + h / 2);
  c.rotate(0.05);
  c.fillStyle = '#fffaf0';
  c.fillRect(-w / 2, -h / 2, w, h);
  c.globalCompositeOperation = 'source-over';
  // Perforated edge
  c.beginPath();
  for (let i = 0; i <= 11; i++) {
    const px = -w / 2 + (i * w) / 11;
    c.moveTo(px + 6, -h / 2);
    c.arc(px, -h / 2, 6, 0, 7);
    c.moveTo(px + 6, h / 2);
    c.arc(px, h / 2, 6, 0, 7);
  }
  for (let i = 1; i < 13; i++) {
    const py = -h / 2 + (i * h) / 13;
    c.moveTo(-w / 2 + 6, py);
    c.arc(-w / 2, py, 6, 0, 7);
    c.moveTo(w / 2 + 6, py);
    c.arc(w / 2, py, 6, 0, 7);
  }
  c.fillStyle = 'rgba(35, 64, 124, 0.35)';
  c.fill();
  c.fillStyle = '#2f7f79';
  c.fillRect(-w / 2 + 16, -h / 2 + 16, w - 32, h - 32);
  c.fillStyle = '#f6f9ff';
  c.beginPath();
  c.arc(0, 40, 40, 0, 7);
  c.arc(0, -12, 29, 0, 7);
  c.fill();
  c.fillStyle = '#23242f';
  c.fillRect(-22, -70, 44, 34);
  c.fillRect(-33, -40, 66, 8);
  c.beginPath();
  c.arc(-10, -16, 4, 0, 7);
  c.arc(10, -16, 4, 0, 7);
  c.fill();
  c.fillStyle = '#f07a1f';
  c.beginPath();
  c.moveTo(0, -11);
  c.lineTo(24, -5);
  c.lineTo(0, -1);
  c.fill();
  c.fillStyle = '#c8402f';
  c.fillRect(-26, 11, 52, 11);
  c.fillStyle = '#fffaf0';
  c.textAlign = 'center';
  c.font = `800 17px ${TEXT}`;
  c.fillText(date.toUpperCase(), 0, h / 2 - 27, w - 46);
  c.restore();
}
