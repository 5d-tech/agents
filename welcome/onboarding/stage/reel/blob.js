// The blob, as a mesh in the reel's renderer: the same character as the
// kit's 2D blob (presence.js: a soft body lit from the upper left, a halo,
// thin rings), but in each scene's world, so it's lit by the scene's light
// and occluded by its objects. One mesh morphs into what a scene needs: the
// sun (scenes 1, 5), a ball on the beat (scene 2), a stamp (scene 3), a
// drop of ink (scene 4).
//
//   const b = new BlobMesh()      b.group goes into a scene's graph
//   b.radius = r                  its body's radius, in world units
//   b.hue = h                     its colour (degrees), as Pr's
//   b.form = "blob" | "orb" | "star"   eases its outline
//   b.sun = 0..1                  becomes the sun: a white-gold disc, a
//                                 corona and a ring of light (eased by the
//                                 scene, not by the mesh)
//   b.ink = 0..1                  becomes ink: near black, glossy, no halo
//   b.drop = 0..1                 narrows to a drop's point at its top
//   b.glow = n                    extra light (HDR), for a flash
//   b.opacity = 0..1
//   b.key(dirWorld, color)        the scene's key light on it
//   b.squash(amount, dirWorld)    an impact, springing back
//   b.update(dt, camera)          every frame, before rendering
import * as THREE from "three";
import { hsl, Spring } from "./kit.js";

const FORMS = { orb: 0.025, blob: 0.1, star: 0.16 };

/** Additive light that leaves the frame's alpha alone, so a glow never
 * turns a see-through part of the frame opaque. */
export const ADD = {
  blending: THREE.CustomBlending,
  blendSrc: THREE.SrcAlphaFactor,
  blendDst: THREE.OneFactor,
  blendSrcAlpha: THREE.ZeroFactor,
  blendDstAlpha: THREE.OneFactor,
};

const VERT = /* glsl */ `
uniform float uTime, uAmp, uStar, uSquash, uDrop;
uniform vec3 uSquashDir;
varying vec3 vN;
varying vec3 vV;
varying vec3 vObj;
void main() {
  vec3 n = normalize(position);
  // A soft outline that moves: a few slow waves over the sphere.
  float d = sin(dot(n, vec3(2.1, 1.3, 0.7)) * 2.0 + uTime * 1.1)
          + 0.7 * sin(dot(n, vec3(-1.2, 2.4, 1.6)) * 2.6 - uTime * 1.4)
          + 0.5 * sin(dot(n, vec3(0.6, -1.7, 2.8)) * 3.4 + uTime * 0.9);
  // star: points
  float s = pow(abs(sin(atan(n.y, n.x) * 3.0 + uTime * 0.6)), 6.0) * uStar;
  vec3 p = n * (1.0 + uAmp * d * 0.5 * (1.0 - uDrop) + s);
  // a drop of ink: narrowing to a point at the top, a little taller
  float tip = sqrt(clamp((1.0 - n.y) * 0.5, 0.0, 1.0));
  p.xz *= mix(1.0, tip * 1.08, uDrop);
  p.y += uDrop * max(n.y, 0.0) * 0.5;
  // squash along a direction (object space), keeping its volume
  float along = dot(p, uSquashDir);
  p += uSquashDir * along * (-uSquash) + (p - uSquashDir * along) * (uSquash * 0.5);
  vObj = n;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vV = -mv.xyz;
  // the normal of the displaced surface, approximately: the sphere's,
  // tilted by the squash
  vN = normalize(normalMatrix * normalize(n + uSquashDir * along * uSquash));
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = /* glsl */ `
uniform vec3 uC0, uC1, uC2, uRim, uKey, uKeyColor, uGlow;
uniform float uSun, uOpacity, uInk;
varying vec3 vN;
varying vec3 vV;
varying vec3 vObj;
void main() {
  vec3 n = normalize(vN);
  vec3 V = normalize(vV);
  // lit from the upper left, as the 2D blob: three stops
  vec3 L = normalize(vec3(-0.45, 0.55, 0.7));
  float k = dot(n, L) * 0.5 + 0.5;
  vec3 c = mix(uC2, uC1, smoothstep(0.05, 0.62, k));
  c = mix(c, uC0, smoothstep(0.7, 1.0, k));
  // the scene's own light on it
  c += uKeyColor * max(dot(n, uKey), 0.0) * 0.45;
  float f = pow(1.0 - max(dot(n, V), 0.0), 2.6);
  c += uRim * f * 0.55;
  // the sun: a disc, brightest at its middle (limb darkening)
  float mu = max(dot(n, V), 0.0);
  vec3 sun = vec3(9.0, 5.6, 2.6) * (0.55 + 0.45 * pow(mu, 0.6)) + vec3(2.0, 0.6, 0.1) * f;
  c = mix(c, sun, uSun);
  c += uGlow;
  // ink: nearly black, glossy (a sharp highlight from the upper left), the
  // page it hangs over caught in its rim
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(n, H), 0.0), 90.0);
  vec3 ink = vec3(0.022, 0.018, 0.016) + vec3(0.05, 0.04, 0.03) * k + vec3(1.6, 1.5, 1.35) * spec + vec3(0.55, 0.48, 0.38) * f * 0.7;
  c = mix(c, ink, uInk);
  gl_FragColor = vec4(c, uOpacity);
}`;

// The halo and the corona: one billboard, drawn behind the body.
const HALO_VERT = /* glsl */ `
uniform float uSize;
varying vec2 vP;
void main() {
  vP = position.xy;
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  mv.xy += position.xy * uSize * length(modelMatrix[0].xyz);
  gl_Position = projectionMatrix * mv;
}`;
const HALO_FRAG = /* glsl */ `
uniform vec3 uHalo, uSunHalo;
uniform float uSun, uOpacity, uSize, uRing, uInk;
varying vec2 vP;
void main() {
  float r = length(vP) * uSize; // in body radii
  // the 2D blob's halo: strong at its body, gone by 1.9 radii
  float h = smoothstep(1.9, 0.6, r);
  h = h * h * 0.5;
  // the sun's corona: wide, falling off slowly
  float co = exp(-max(r - 0.9, 0.0) * 1.6) * 0.45 + exp(-max(r - 1.0, 0.0) * 5.0) * 1.2;
  vec3 c = (uHalo * h * (1.0 - uSun) + uSunHalo * co * uSun) * (1.0 - uInk);
  // a ring of light at 1.6 radii: the sun's, that becomes the next scene's
  float ring = exp(-pow((r - 1.62) / 0.035, 2.0)) * uRing;
  c += vec3(6.0, 3.6, 1.6) * ring;
  gl_FragColor = vec4(c * uOpacity, 1.0);
}`;

export class BlobMesh {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = "blob";
    this.u = {
      uTime: { value: 0 },
      uAmp: { value: FORMS.blob },
      uStar: { value: 0 },
      uSquash: { value: 0 },
      uSquashDir: { value: new THREE.Vector3(0, 1, 0) },
      uC0: { value: new THREE.Color() },
      uC1: { value: new THREE.Color() },
      uC2: { value: new THREE.Color() },
      uRim: { value: new THREE.Color() },
      uKey: { value: new THREE.Vector3(0, 1, 0) },
      uKeyColor: { value: new THREE.Color(0, 0, 0) },
      uGlow: { value: new THREE.Color(0, 0, 0) },
      uSun: { value: 0 },
      uOpacity: { value: 1 },
      uInk: { value: 0 },
      uDrop: { value: 0 },
    };
    this.body = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1, 32),
      new THREE.ShaderMaterial({
        uniforms: this.u,
        vertexShader: VERT,
        fragmentShader: FRAG,
        transparent: true,
      }),
    );
    this.body.renderOrder = 2;
    this.hu = {
      uSize: { value: 4.5 },
      uHalo: { value: new THREE.Color() },
      uSunHalo: { value: new THREE.Color(2.2, 0.9, 0.3) },
      uSun: this.u.uSun,
      uOpacity: this.u.uOpacity,
      uInk: this.u.uInk,
      uRing: { value: 0 },
    };
    this.halo = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        uniforms: this.hu,
        vertexShader: HALO_VERT,
        fragmentShader: HALO_FRAG,
        transparent: true,
        depthWrite: false,
        ...ADD,
      }),
    );
    this.halo.renderOrder = 1;
    this.halo.frustumCulled = false;
    // Thin rings, faint at rest, tilted toward the camera as the 2D ones are.
    this.rings = new THREE.Group();
    this.ringMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(),
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
      ...ADD,
    });
    for (const [r, sq, w] of [
      [1.36, 0.32, 0.022],
      [1.56, 0.2, 0.014],
    ]) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(r, w, 6, 160),
        this.ringMat,
      );
      ring.userData.sq = sq;
      this.rings.add(ring);
    }
    this.group.add(this.halo, this.body, this.rings);
    this.radius = 1;
    this.form = "blob";
    this.sun = 0;
    this.ink = 0;
    this.drop = 0;
    this.glow = 0;
    this.opacity = 1;
    this.ringOn = 1;
    this.squashS = new Spring(0, 900, 22);
    this.t = 0;
    this._hue = null;
    this.hue = 20;
  }
  set hue(h) {
    if (h === this._hue) return;
    this._hue = h;
    const u = this.u;
    hsl(h + 10, 90, 92, u.uC0.value);
    hsl(h, 78, 62, u.uC1.value);
    hsl(h - 4, 62, 22, u.uC2.value);
    hsl(h + 20, 90, 85, u.uRim.value);
    hsl(h, 80, 60, this.hu.uHalo.value).multiplyScalar(0.9);
    hsl(h + 30, 70, 75, this.ringMat.color);
  }
  get hue() {
    return this._hue;
  }
  key(dirWorld, color) {
    this.keyWorld = dirWorld.clone().normalize();
    this.u.uKeyColor.value.copy(color);
  }
  squash(amount, dirWorld) {
    this.squashS.x = amount;
    this.squashS.v = 0;
    // into the body's own space (it isn't rotated, only scaled)
    this.u.uSquashDir.value.copy(dirWorld).normalize();
  }
  update(dt, camera) {
    this.t += dt;
    const u = this.u;
    u.uTime.value = this.t;
    const amp =
      this.form === "star" ? FORMS.blob : (FORMS[this.form] ?? FORMS.blob);
    u.uAmp.value += (amp * (1 - this.sun) - u.uAmp.value) * (1 - 0.02 ** dt);
    u.uStar.value +=
      ((this.form === "star" ? 0.22 : 0) - u.uStar.value) * (1 - 0.001 ** dt);
    u.uSun.value = this.sun;
    u.uOpacity.value = this.opacity;
    u.uSquash.value = this.squashS.step(dt, 0);
    u.uGlow.value.setScalar(this.glow);
    this.hu.uRing.value = this.ringOn * this.sun;
    this.group.scale.setScalar(this.radius);
    this.hu.uSize.value = 1.9 + 2.6 * this.sun;
    if (this.keyWorld)
      u.uKey.value
        .copy(this.keyWorld)
        .transformDirection(camera.matrixWorldInverse);
    // rings face the camera, then tilt, and turn slowly
    this.rings.quaternion.copy(camera.quaternion);
    this.rings.children.forEach((ring, i) => {
      ring.rotation.set(
        Math.acos(ring.userData.sq),
        0,
        Math.sin(this.t * (0.4 - i * 0.67)) * 0.38 + i * 0.6,
      );
    });
    this.ringMat.opacity =
      0.32 * this.opacity * (1 - this.sun) * (1 - this.ink);
    this.u.uInk.value = this.ink;
    this.u.uDrop.value = this.drop;
    this.rings.visible = this.ringMat.opacity > 0.01;
  }
}
