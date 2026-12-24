import * as THREE from 'three';
import { makeNoiseTexture } from '../core/noiseTexture';
import { TRAIL_HALF } from './trail';

/** Values shared by every snowy surface; the atmosphere updates them once per frame. */
export const snowUniforms = {
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uSunColor: { value: new THREE.Color(1, 1, 1) },
  uSkyTint: { value: new THREE.Color(0.5, 0.6, 0.9) },
  uSparkle: { value: 1 },
  uNoise: { value: makeNoiseTexture() as THREE.Texture },
};

const GLSL_COMMON = /* glsl */ `
uniform float uTime; uniform vec3 uSunDir; uniform vec3 uSunColor; uniform vec3 uSkyTint;
uniform float uSparkle; uniform sampler2D uNoise;
varying vec3 vSnowPos;
varying vec3 vSnowWorld;
vec3 snowHash(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}
// Tiny ice crystals: each cell holds one mirror with its own tilt that flashes at certain angles.
float snowGlint(vec3 p, vec3 view) {
  vec3 cell = floor(p);
  vec3 h = snowHash(cell);
  vec3 f = fract(p) - 0.5 - (h - 0.5) * 0.5;
  float dotMask = 1.0 - smoothstep(0.08, 0.3, length(f));
  vec3 mirror = normalize(snowHash(cell + 17.0) * 2.0 - 1.0);
  float flash = pow(abs(dot(mirror, normalize(view + uSunDir))), 28.0);
  return dotMask * flash * step(0.45, h.x);
}
`;

/** Snowballs and snowy lumps. Colour comes from vertex colours when present. */
export function makeSnowMaterial(): THREE.MeshLambertMaterial & {
  userData: { uHover: { value: number }; uScale: { value: number } };
} {
  const mat = new THREE.MeshLambertMaterial({ color: 0xf6f9ff });
  const uHover = { value: 0 };
  const uScale = { value: 1 };
  mat.userData = { uHover, uScale };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, snowUniforms, { uHover, uScale });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSnowPos; varying vec3 vSnowWorld;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vSnowPos = position;
        vSnowWorld = (modelMatrix * vec4(position, 1.0)).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${GLSL_COMMON}\nuniform float uHover; uniform float uScale;`)
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec3 q = vSnowPos * uScale;
          // Project the grain from the three sides, so it never smears.
          vec3 w = abs(cross(dFdx(vSnowPos), dFdy(vSnowPos)));
          w = w * w; w /= (w.x + w.y + w.z + 1e-20);
          vec3 g = (vec3(0.0, texture2D(uNoise, q.yz * 0.55).ba) - vec3(0.0, 0.5, 0.5)) * w.x
            + (texture2D(uNoise, q.zx * 0.55 + 0.37).brb - 0.5) * vec3(1.0, 0.0, 1.0) * w.y
            + (vec3(texture2D(uNoise, q.xy * 0.55 + 0.71).ba, 0.0) - vec3(0.5, 0.5, 0.0)) * w.z;
          normal = normalize(normal + (viewMatrix * vec4(g, 0.0)).xyz * 0.55);
        }`,
      )
      .replace(
        '#include <opaque_fragment>',
        `{
          vec3 V = normalize(vViewPosition);
          float rim = pow(1.0 - clamp(dot(normal, V), 0.0, 1.0), 3.0);
          outgoingLight += rim * uSkyTint * (0.32 + uHover * 1.1);
          outgoingLight += uHover * vec3(0.05, 0.045, 0.03);
          float dist = length(vViewPosition);
          vec3 wv = normalize(cameraPosition - vSnowWorld);
          outgoingLight += snowGlint(vSnowPos * uScale * 62.0, wv) * uSunColor * uSparkle * (1.0 - smoothstep(6.0, 15.0, dist)) * 1.6;
        }
        #include <opaque_fragment>`,
      );
  };
  mat.customProgramCacheKey = () => 'snow-lump';
  return mat as never;
}

/** The field itself: tracks, drifts and sparkle. */
export function makeGroundMaterial(trail: THREE.Texture): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ color: 0xf3f7ff });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, snowUniforms, { uTrail: { value: trail } });
    const trailFn = /* glsl */ `
      uniform sampler2D uTrail;
      float trailHeightVal(vec2 t) {
        return t.g * (1.0 - smoothstep(0.0, 0.05, t.r)) - t.r;
      }
      float trailHeight(vec2 uv) {
        return trailHeightVal(texture2D(uTrail, uv).rg);
      }
      float trailMask(vec2 uv) {
        vec2 e = smoothstep(vec2(0.0), vec2(0.02), uv) * smoothstep(vec2(0.0), vec2(0.02), 1.0 - uv);
        return e.x * e.y;
      }`;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vSnowPos; varying vec3 vSnowWorld;\n${trailFn}`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec2 tuv = position.xz / ${(TRAIL_HALF * 2).toFixed(1)} + 0.5;
        transformed.y += trailHeight(tuv) * trailMask(tuv);
        vSnowPos = transformed; vSnowWorld = transformed;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${GLSL_COMMON}\n${trailFn}`)
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        float snowDist = length(vViewPosition);
        float packed_ = 0.0;
        {
          vec2 p = vSnowWorld.xz;
          float near = 1.0 - smoothstep(18.0, 60.0, snowDist);
          vec2 slope = (texture2D(uNoise, p * 0.045).ba - 0.5) * 0.22;
          slope += (texture2D(uNoise, p * vec2(0.21, 0.16) + 0.3).ab - 0.5) * 0.24 * near;
          vec2 tuv = p / ${(TRAIL_HALF * 2).toFixed(1)} + 0.5;
          float m = trailMask(tuv);
          if (m > 0.0) {
            const float e = 1.0 / 1024.0;
            float w = ${(TRAIL_HALF * 2).toFixed(1)} * e * 2.0;
            vec2 txp = texture2D(uTrail, tuv + vec2(e, 0.0)).rg;
            vec2 txn = texture2D(uTrail, tuv - vec2(e, 0.0)).rg;
            vec2 typ = texture2D(uTrail, tuv + vec2(0.0, e)).rg;
            vec2 tyn = texture2D(uTrail, tuv - vec2(0.0, e)).rg;
            vec2 grad = vec2(trailHeightVal(txp) - trailHeightVal(txn),
                             trailHeightVal(typ) - trailHeightVal(tyn)) / w;
            slope += clamp(grad, -1.6, 1.6) * m;
            packed_ = smoothstep(0.0, 0.12, (txp.r + txn.r + typ.r + tyn.r) * 0.25) * m;
          }
          normal = normalize(normal + (viewMatrix * vec4(-slope.x, 0.0, -slope.y, 0.0)).xyz);
          diffuseColor.rgb *= mix(vec3(1.0), vec3(0.8, 0.875, 0.985), packed_);
        }`,
      )
      .replace(
        '#include <opaque_fragment>',
        `if (snowDist < 26.0) {
          vec3 wv = normalize(cameraPosition - vSnowWorld);
          float fadeOut = 1.0 - smoothstep(9.0, 26.0, snowDist);
          float s = snowGlint(vSnowWorld * vec3(34.0, 20.0, 34.0), wv);
          outgoingLight += s * uSunColor * uSparkle * fadeOut * (1.0 - packed_ * 0.6) * 2.2;
        }
        #include <opaque_fragment>`,
      );
  };
  mat.customProgramCacheKey = () => 'snow-ground';
  return mat;
}
