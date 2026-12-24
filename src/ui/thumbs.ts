import * as THREE from 'three';
import { demoContext, type ItemDef } from '../game/items';

/** Renders little portraits of the items for the tray, with the game's own renderer. */
export class Thumbs {
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(26, 1, 0.01, 50);
  private rt: THREE.WebGLRenderTarget;
  private cache = new Map<string, string>();
  private size = 144;

  constructor(private renderer: THREE.WebGLRenderer) {
    this.rt = new THREE.WebGLRenderTarget(this.size, this.size, { samples: 4 });
    const key = new THREE.DirectionalLight('#fff3e0', 2.6);
    key.position.set(-2, 3, 4);
    const rim = new THREE.DirectionalLight('#a9c4ff', 1.4);
    rim.position.set(3, 1.5, -2);
    this.scene.add(key, rim, new THREE.HemisphereLight('#ffffff', '#c9b9c9', 1.7));
  }

  get(def: ItemDef, color: string): string {
    const id = `${def.id}|${color}`;
    const hit = this.cache.get(id);
    if (hit) return hit;
    const model = def.build(demoContext(color));
    const view = new THREE.Vector3(0.32, 0.22, 1);
    if (def.id === 'carrot' || def.role === 'arm') view.set(1, 0.35, 0.55);
    if (def.id === 'broom') view.set(1, 0.1, 0.4);
    this.scene.add(model);
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    const ball = box.getBoundingSphere(new THREE.Sphere());
    let radius = ball.radius * 0.93;
    if (def.id === 'smile' || def.id === 'grin' || def.id === 'moustache' || def.id === 'cheek') radius *= 1.02;
    this.cam.position.copy(view.normalize()).multiplyScalar(radius / Math.sin((this.cam.fov * Math.PI) / 360)).add(ball.center);
    this.cam.lookAt(ball.center);

    const r = this.renderer;
    const n = this.size;
    const clear = r.getClearColor(new THREE.Color());
    const alpha = r.getClearAlpha();
    const auto = r.autoClear;
    r.autoClear = true;
    r.setClearColor(0x000000, 0);
    r.setRenderTarget(this.rt);
    r.render(this.scene, this.cam);
    const px = new Uint8Array(n * n * 4);
    r.readRenderTargetPixels(this.rt, 0, 0, n, n, px);
    r.setRenderTarget(null);
    r.setClearColor(clear, alpha);
    r.autoClear = auto;
    this.scene.remove(model);
    model.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });

    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = n;
    const image = new ImageData(n, n);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const s = ((n - 1 - y) * n + x) * 4;
        const d = (y * n + x) * 4;
        const a = px[s + 3] / 255;
        for (let k = 0; k < 3; k++) {
          const linear = a > 0 ? Math.min(1, px[s + k] / 255 / a) : 0;
          image.data[d + k] = 255 * (linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055);
        }
        image.data[d + 3] = px[s + 3];
      }
    }
    canvas.getContext('2d')!.putImageData(image, 0, 0);
    const url = canvas.toDataURL();
    this.cache.set(id, url);
    return url;
  }
}
