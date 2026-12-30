// What lies beyond the open sides: the lawn and its low sea wall, the beach, the Caribbean sea
// with sun glitter, and the hills around the bay (low far shore to the south, high relief behind).
import * as THREE from 'three';
import { SEA_LEVEL, SUN_DIR, box, canvasTexture, makeRandom, mergeGeometries } from './shared.js';
import { PALM_SPOTS, PALM_TRUNK } from './palms.js';
import { ROOF } from './structure.js';

/** Shore line of the land, as [x, z] points (counter-clockwise seen from above, sea towards -Z and far +X). */
const SHORE = [
  [-700, 700], [-700, -150], [-420, -175], [-290, -168], [-205, -128], [-150, -84], [-104, -52], [-70, -39], [-46, -36],
  [46, -36], [72, -34], [98, -25], [122, -8], [141, 22], [152, 66], [171, 130], [215, 205], [330, 330], [700, 700],
];

function shoreShape(offset) {
  const pts = SHORE.map(([x, z], i) => {
    if (!offset) return new THREE.Vector2(x, -z);
    const a = SHORE[Math.max(0, i - 1)];
    const b = SHORE[Math.min(SHORE.length - 1, i + 1)];
    const tx = b[0] - a[0];
    const tz = b[1] - a[1];
    const l = Math.hypot(tx, tz) || 1;
    return new THREE.Vector2(x + (-tz / l) * -offset, -(z + (tx / l) * -offset));
  });
  const shape = new THREE.Shape();
  shape.moveTo(pts[0].x, pts[0].y);
  shape.splineThru(pts.slice(1));
  shape.closePath();
  return shape;
}

const SEA_VERTEX_PARS = /* glsl */`
varying vec3 vSeaPos;`;
const SEA_VERTEX_MAIN = /* glsl */`
vSeaPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;`;
const SEA_FRAGMENT_PARS = /* glsl */`
varying vec3 vSeaPos;
uniform float uSeaTime;
uniform vec3 uSeaDeep;
uniform vec3 uSeaShallow;
float seaLost_ = 0.0;`;
const SEA_FRAGMENT_COLOR = /* glsl */`
{
	float d = max( - 36.0 - vSeaPos.z, 0.0 ) + 0.5 * max( abs( vSeaPos.x ) - 130.0, 0.0 );
	diffuseColor.rgb = mix( uSeaDeep, uSeaShallow, exp( - d / 42.0 ) );
}`;
// Analytic wave slopes. Each wave fades out when it becomes smaller than the pixel footprint and its
// lost slope variance widens the specular lobe instead (the glitter path stays alive in the distance).
const SEA_FRAGMENT_NORMAL = /* glsl */`
{
	vec2 p = vSeaPos.xz;
	float fw = length( fwidth( p ) );
	p += 1.7 * sin( p.yx * 0.19 + uSeaTime * 0.17 );
	vec2 slope = vec2( 0.0 );
	float lost = 0.0;
	#define SEA_WAVE( dir, len, amp, omega ) { float w_ = 1.0 - smoothstep( 0.18 * len, 0.5 * len, fw ); slope += dir * ( amp * w_ * cos( dot( p, dir ) * ( 6.2832 / len ) - uSeaTime * omega ) ); lost += amp * amp * ( 1.0 - w_ * w_ ) * 0.5; }
	SEA_WAVE( vec2( 0.92, - 0.39 ), 31.0, 0.030, 1.41 )
	SEA_WAVE( vec2( 0.71, - 0.70 ), 17.0, 0.040, 1.90 )
	SEA_WAVE( vec2( 0.99, 0.14 ), 9.3, 0.055, 2.57 )
	SEA_WAVE( vec2( 0.50, - 0.87 ), 5.1, 0.065, 3.48 )
	SEA_WAVE( vec2( 0.87, 0.50 ), 2.7, 0.075, 4.78 )
	SEA_WAVE( vec2( 0.26, - 0.97 ), 1.3, 0.080, 6.89 )
	SEA_WAVE( vec2( 0.97, - 0.26 ), 0.7, 0.075, 9.38 )
	normal = normalize( ( viewMatrix * vec4( normalize( vec3( - slope.x, 1.0, - slope.y ) ), 0.0 ) ).xyz );
	float alpha = roughnessFactor * roughnessFactor;
	roughnessFactor = sqrt( sqrt( alpha * alpha + 2.0 * lost ) );
}`;
const SEA_FRAGMENT_END = /* glsl */`
reflectedLight.directSpecular = min( reflectedLight.directSpecular, vec3( 55.0 ) );`;

function patch(source, anchor, addition) {
  if (!source.includes(anchor)) throw new Error(`landscape: shader anchor not found in three.js r188: ${anchor}`);
  return source.replace(anchor, `${anchor}\n${addition}`);
}

function hillsGeometry() {
  const rnd = makeRandom(31);
  const sunAz = Math.atan2(SUN_DIR.z, SUN_DIR.x);
  const noise = (seed) => {
    const k = [];
    for (let i = 0; i < 9; i++) k.push([1 + Math.floor(rnd() * 3) + i * 4, rnd() * 6.283, 1 / (1 + i * 0.8)]);
    return (a) => { let v = 0; let n = 0; for (const [f, p, w] of k) { v += w * Math.sin(a * f + p + seed); n += w; } return 0.5 + 0.5 * v / n; };
  };
  // [radius, height, from, to (azimuth, radians, 0 = +X, towards -Z negative), base colour, haze mix]
  const layers = [
    [1700, 52, -3.2, -0.95, [0.13, 0.24, 0.12], 0.26],
    [2600, 105, -3.3, -0.86, [0.17, 0.27, 0.20], 0.42],
    [3900, 185, -3.4, -0.80, [0.24, 0.32, 0.33], 0.58],
    [2300, 200, -0.12, 3.25, [0.13, 0.23, 0.11], 0.22],
    [3500, 430, 0.1, 3.1, [0.17, 0.27, 0.19], 0.42],
    [4700, 900, 0.45, 2.75, [0.24, 0.32, 0.33], 0.6],
  ];
  const haze = [1.05, 0.98, 0.95];
  const warm = [2.3, 1.55, 0.95];
  const position = [];
  const color = [];
  for (const [radius, height, from, to, base, hz] of layers) {
    const profile = noise(radius);
    const n = Math.round((to - from) * 60);
    const ring = [];
    for (let i = 0; i <= n; i++) {
      const a = from + (to - from) * i / n;
      const edge = Math.min(1, Math.min(i, n - i) / 22); // slopes down to the sea at both ends
      const h = height * (0.25 + 0.75 * profile(a)) * Math.sin(edge * Math.PI / 2) ** 1.5;
      const da = ((a - sunAz + 9.4248) % 6.2832) - 3.1416;
      const glow = Math.exp(-da * da / 0.5);
      const mixc = (c, i3, k) => c + (haze[i3] - c) * k + (warm[i3] - c) * glow * 0.45;
      ring.push({
        x: Math.cos(a) * radius, z: Math.sin(a) * radius, h,
        top: [mixc(base[0], 0, hz * 0.8), mixc(base[1], 1, hz * 0.8), mixc(base[2], 2, hz * 0.8)],
        low: [mixc(base[0], 0, Math.min(1, hz + 0.3)), mixc(base[1], 1, Math.min(1, hz + 0.3)), mixc(base[2], 2, Math.min(1, hz + 0.3))],
      });
    }
    for (let i = 0; i < n; i++) {
      const a = ring[i];
      const b = ring[i + 1];
      position.push(a.x, SEA_LEVEL, a.z, b.x, SEA_LEVEL, b.z, b.x, b.h, b.z, a.x, SEA_LEVEL, a.z, b.x, b.h, b.z, a.x, a.h, a.z);
      color.push(...a.low, ...b.low, ...b.top, ...a.low, ...b.top, ...a.top);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(position), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(color), 3));
  return g;
}

/**
 * Shadows on the lawn, which lies outside the court-fitted shadow map: one soft decal per palm
 * (trunk and crown) and the shadow of the roof, projected along the sun.
 */
function groundShadows(palmCount) {
  const P = [];
  const UV = [];
  const y = -0.345;
  const kx = -SUN_DIR.x / SUN_DIR.y;
  const kz = -SUN_DIR.z / SUN_DIR.y;
  const quad = (a, b, c, d, solid) => {
    const uv = solid ? [[0.5, 0.5], [0.5, 0.5], [0.5, 0.5], [0.5, 0.5]] : [[0, 0], [1, 0], [1, 1], [0, 1]];
    const v = [a, b, c, d];
    for (const i of [0, 2, 1, 0, 3, 2]) { P.push(v[i][0], y, v[i][1]); UV.push(uv[i][0], uv[i][1]); }
  };
  const l = Math.hypot(kx, kz);
  const ax = kx / l; // unit vector along the shadows
  const az = kz / l;
  for (let i = 0; i < palmCount; i++) {
    const [x, z, s, yaw] = PALM_SPOTS[i];
    const h = PALM_TRUNK * s + 0.36;
    const tx = x + 1.7 * s * Math.cos(yaw) + kx * h;
    const tz = z - 1.7 * s * Math.sin(yaw) + kz * h;
    const w = 0.24;
    quad([x - az * w, z + ax * w], [x + az * w, z - ax * w], [tx + az * w, tz - ax * w], [tx - az * w, tz + ax * w], true);
    const ra = 11.5 * s; // crown: stretched along the sun
    const rb = 3.7 * s;
    quad([tx - ax * ra - az * rb, tz - az * ra + ax * rb], [tx - ax * ra + az * rb, tz - az * ra - ax * rb],
      [tx + ax * ra + az * rb, tz + az * ra - ax * rb], [tx + ax * ra - az * rb, tz + az * ra + ax * rb], false);
  }
  const corner = (x, z, h) => [x + kx * (h + 0.36), z + kz * (h + 0.36)];
  quad(corner(-ROOF.halfX - 0.6, ROOF.zFront, ROOF.yFront), corner(ROOF.halfX + 0.6, ROOF.zFront, ROOF.yFront),
    corner(ROOF.halfX + 0.6, ROOF.zBack, ROOF.yBack), corner(-ROOF.halfX - 0.6, ROOF.zBack, ROOF.yBack), true);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(UV), 2));
  return g;
}

/**
 * @param {object} pipeline
 * @param {{ skyEnvironment: THREE.Texture }} options
 * @returns {{ group: THREE.Group, update: (dt: number, time: number) => void, dispose: () => void }}
 */
export function createLandscape(pipeline, { skyEnvironment }) {
  const { tier } = pipeline;
  const group = new THREE.Group();
  group.name = 'landscape';
  const rnd = makeRandom(5);

  // ---- land: lawn on a low bank, beach around it ----
  const grass = canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = '#6c8f40';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 5000; i++) {
      g.fillStyle = `hsla(${74 + rnd() * 30}, ${38 + rnd() * 20}%, ${30 + rnd() * 16}%, 0.35)`;
      g.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 3, 1 + rnd() * 3);
    }
  }, { repeat: true, anisotropy: tier.anisotropy });
  const landGeometry = new THREE.ExtrudeGeometry(shoreShape(0), { depth: 2.2, bevelEnabled: false, curveSegments: 10 });
  landGeometry.rotateX(-Math.PI / 2).translate(0, -0.36 - 2.2, 0); // top of the lawn 36 cm below the floor
  { // world-scale uv so that the grass tiles every 9 m
    const p = landGeometry.attributes.position;
    const uv = landGeometry.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / 13, p.getZ(i) / 13 + p.getY(i) / 13);
  }
  const land = new THREE.Mesh(landGeometry, new THREE.MeshStandardMaterial({ map: grass, roughness: 0.95 }));
  group.add(land);

  const sandGeometry = new THREE.ShapeGeometry(shoreShape(9), 10).rotateX(-Math.PI / 2);
  const sand = new THREE.Mesh(sandGeometry, new THREE.MeshStandardMaterial({ color: 0xdcc69a, roughness: 0.95 }));
  sand.position.y = SEA_LEVEL + 0.12;
  group.add(sand);

  // ---- low sea wall and promenade in front of the court ----
  const wallParts = [];
  wallParts.push(box(96, 0.75, 0.5, 0, -0.1, -35.2, '#d8d0bd'));
  wallParts.push(box(96, 0.08, 0.62, 0, 0.31, -35.2, '#e6dfcd'));
  wallParts.push(box(96, 0.04, 2.6, 0, -0.33, -33.4, '#cfc6b0')); // promenade
  for (let x = -44; x <= 44; x += 8) wallParts.push(box(0.7, 0.95, 0.7, x, 0.0, -35.2, '#e6dfcd'));
  const wall = new THREE.Mesh(mergeGeometries(wallParts), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
  group.add(wall);

  // ---- shadows on the lawn ----
  const blob = canvasTexture(128, 128, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.translate(w / 2, h / 2);
    for (let i = 0; i < 17; i++) { // a star of fronds, soft
      const a = i / 17 * Math.PI * 2 + rnd();
      const grad = g.createLinearGradient(0, 0, Math.cos(a) * w * 0.48, Math.sin(a) * h * 0.48);
      grad.addColorStop(0, 'rgba(255,255,255,0.9)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.strokeStyle = grad;
      g.lineWidth = 9;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(Math.cos(a) * w * 0.46, Math.sin(a) * h * 0.46);
      g.stroke();
    }
    const core = g.createRadialGradient(0, 0, 0, 0, 0, w * 0.2);
    core.addColorStop(0, 'rgba(255,255,255,1)');
    core.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = core;
    g.fillRect(-w / 2, -h / 2, w, h);
  }, { data: true });
  const shadowMaterial = new THREE.MeshBasicMaterial({ color: 0x0b1a12, alphaMap: blob, transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const shadows = new THREE.Mesh(groundShadows(Math.min(tier.palms, PALM_SPOTS.length)), shadowMaterial);
  shadows.renderOrder = 1;
  group.add(shadows);

  // ---- sea ----
  const seaUniforms = {
    uSeaTime: { value: 0 },
    uSeaDeep: { value: new THREE.Color(0.006, 0.045, 0.085) },
    uSeaShallow: { value: new THREE.Color(0.025, 0.24, 0.23) },
  };
  const seaMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.085, metalness: 0, envMap: skyEnvironment, envMapIntensity: 1 });
  seaMaterial.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, seaUniforms);
    shader.vertexShader = patch(patch(shader.vertexShader, '#include <common>', SEA_VERTEX_PARS), '#include <begin_vertex>', SEA_VERTEX_MAIN);
    let fs = patch(shader.fragmentShader, '#include <common>', SEA_FRAGMENT_PARS);
    fs = patch(fs, '#include <map_fragment>', SEA_FRAGMENT_COLOR);
    fs = patch(fs, '#include <normal_fragment_maps>', SEA_FRAGMENT_NORMAL);
    fs = patch(fs, '#include <aomap_fragment>', SEA_FRAGMENT_END);
    shader.fragmentShader = fs;
  };
  seaMaterial.customProgramCacheKey = () => 'muc-sea';
  const sea = new THREE.Mesh(new THREE.CircleGeometry(4900, 48).rotateX(-Math.PI / 2), seaMaterial);
  sea.position.y = SEA_LEVEL;
  group.add(sea);

  // ---- hills ----
  const hills = new THREE.Mesh(hillsGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  hills.frustumCulled = false;
  group.add(hills);

  return {
    group,
    update(dt, time) { seaUniforms.uSeaTime.value = time; },
    dispose() {
      for (const m of [land, sand, wall, sea, hills, shadows]) { m.geometry.dispose(); m.material.dispose(); }
      grass.dispose();
      blob.dispose();
    },
  };
}
