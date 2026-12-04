import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createKerbGeometry } from './kerbs.mjs';
const S = 0.1;
export const CAR_URL = `${import.meta.env.BASE_URL}assets/blender/41bd9781-8e6b-4535-89a1-3876273f0b20/model.glb`;
let carTemplatePromise = null;
async function loadCarTemplate() {
  const carAsset = await new GLTFLoader().loadAsync(CAR_URL);
  carAsset.scene.updateMatrixWorld(true);
  const template = new THREE.Group(),
    parts = new Map();
  carAsset.scene.traverse(mesh => {
    if (!mesh.isMesh) return;
    if (mesh.name.startsWith('wheel_front')) {
      const wheel = mesh.clone();
      mesh.matrixWorld.decompose(wheel.position, wheel.quaternion, wheel.scale);
      template.add(wheel);
      return;
    }
    if (!parts.has(mesh.material)) parts.set(mesh.material, []);
    const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    if (!geometry.attributes.uv)
      geometry.setAttribute(
        'uv',
        new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count * 2), 2)
      );
    parts.get(mesh.material).push(geometry);
  });
  for (const [material, geometries] of parts) {
    const merged = mergeGeometries(geometries);
    if (!merged) throw new Error('Car batching failed');
    template.add(new THREE.Mesh(merged, material));
    geometries.forEach(g => g.dispose());
  }
  return template;
}
function getCarTemplate() {
  return (carTemplatePromise ??= loadCarTemplate().catch(error => {
    carTemplatePromise = null;
    throw error;
  }));
}
function randomGenerator(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
function standard(color, options = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.9, ...options });
}
function texture(seed, base, kind) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const c = canvas.getContext('2d'),
    random = randomGenerator(seed);
  c.fillStyle = base;
  c.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 8000; i++) {
    c.fillStyle = random() > 0.5 ? '#ecdfb416' : '#12221b20';
    const size = kind === 'grass' ? 2 + random() * 4 : 1 + random() * 2;
    c.fillRect(random() * 256, random() * 256, size, size);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}
function ribbon(P, width, material, height) {
  const positions = [],
    uv = [],
    indices = [];
  for (let i = 0; i <= P.track.length; i++) {
    const p = P.track[i % P.track.length],
      s = i === P.track.length ? P.length : p.s;
    for (const side of [1, -1]) {
      positions.push(
        (p.x - ((Math.sin(p.angle) * width) / 2) * side) * S,
        height,
        (p.y + ((Math.cos(p.angle) * width) / 2) * side) * S
      );
      uv.push((s * S) / 9, side === 1 ? 0 : 1);
    }
    if (i < P.track.length) {
      const a = i * 2;
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, material);
  mesh.receiveShadow = true;
  return mesh;
}
function instances(scene, geometry, material, count) {
  const m = new THREE.InstancedMesh(geometry, material, count);
  m.castShadow = true;
  m.receiveShadow = true;
  scene.add(m);
  return m;
}
export async function createScenery(P, racers) {
  const theme = P.course.theme;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(theme.background);
  const groundMap = texture(4451, theme.grass, 'grass');
  groundMap.repeat.set(55, 55);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(260, 250), standard('#ffffff', { map: groundMap }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(80, -0.05, 75);
  ground.receiveShadow = true;
  scene.add(ground);
  const gravelMap = texture(72, theme.gravel, 'gravel');
  scene.add(ribbon(P, P.WIDTH + 40, standard('#c3bda4', { map: gravelMap }), 0.005));
  scene.add(ribbon(P, P.WIDTH, standard('#ffffff', { map: texture(812, theme.asphalt, 'asphalt') }), 0.035));
  for (const side of [-1, 1]) {
    const kerbs = new THREE.Mesh(createKerbGeometry(P, side), standard('#ffffff', { vertexColors: true }));
    kerbs.name = `kerb-${side}`;
    kerbs.receiveShadow = true;
    scene.add(kerbs);
  }
  // Guardrails and posts form two inexpensive instanced draws per side. They
  // stand at P.RAIL_OFFSET from the nearest centreline, where physics stops the
  // cars, so the barrier is the outline of all road corridors together. Pieces
  // that would stand inside the corridor of another part of the road (the
  // inside of a bend tighter than the offset, or a nearby section) are left
  // out: no rail where cars can drive, none across the road.
  const railOffset = P.RAIL_OFFSET,
    inCorridor = (x, y) => P.nearest(x, y).distance < railOffset - 2;
  for (const side of [-1, 1]) {
    const count = Math.ceil(P.length / 27),
      point = i => {
        const p = P.at((i * P.length) / count);
        return {
          x: p.x - Math.sin(p.angle) * railOffset * side,
          y: p.y + Math.cos(p.angle) * railOffset * side,
        };
      },
      railMatrices = [],
      postMatrices = [],
      o = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const a = point(i),
        b = point(i + 1),
        mx = (a.x + b.x) / 2,
        my = (a.y + b.y) / 2;
      if (!inCorridor(a.x, a.y)) {
        o.position.set(a.x * S, 0.37, a.y * S);
        o.rotation.y = -Math.atan2(b.y - a.y, b.x - a.x);
        o.scale.set(1, 1, 1);
        o.updateMatrix();
        postMatrices.push(o.matrix.clone());
      }
      if (inCorridor(a.x, a.y) || inCorridor(b.x, b.y) || inCorridor(mx, my)) continue;
      o.position.set(mx * S, 0.65, my * S);
      o.rotation.y = -Math.atan2(b.y - a.y, b.x - a.x);
      o.scale.set(Math.hypot(b.x - a.x, b.y - a.y) * S + 0.06, 1, 1);
      o.updateMatrix();
      railMatrices.push(o.matrix.clone());
    }
    const rails = instances(
        scene,
        new THREE.BoxGeometry(1, 0.25, 0.13),
        standard('#9da9a0', { metalness: 0.6, roughness: 0.5 }),
        railMatrices.length
      ),
      posts = instances(
        scene,
        new THREE.BoxGeometry(0.12, 0.74, 0.14),
        standard('#5c6d64', { metalness: 0.5 }),
        postMatrices.length
      );
    railMatrices.forEach((m, i) => rails.setMatrixAt(i, m));
    postMatrices.forEach((m, i) => posts.setMatrixAt(i, m));
  }
  const start = P.at(0),
    checks = instances(scene, new THREE.BoxGeometry(0.6, 0.012, 0.94), standard('#ffffff'), 36),
    o = new THREE.Object3D();
  let k = 0;
  for (let row = 0; row < 3; row++)
    for (let col = 0; col < 12; col++) {
      const x = row * 0.6 - 0.9,
        z = ((col - 5.5) * P.WIDTH * S) / 12;
      o.position.set(
        start.x * S + Math.cos(start.angle) * x - Math.sin(start.angle) * z,
        0.05,
        start.y * S + Math.sin(start.angle) * x + Math.cos(start.angle) * z
      );
      o.rotation.y = -start.angle;
      o.scale.set(1, 1, (P.WIDTH * S) / 12 / 0.94);
      o.updateMatrix();
      checks.setMatrixAt(k, o.matrix);
      checks.setColorAt(k++, new THREE.Color((row + col) % 2 ? '#25312f' : '#e0e0c8'));
    }
  checks.castShadow = false;
  // Direction arrows are painted into the road, rather than floating UI.
  const arrowShape = new THREE.Shape();
  arrowShape.moveTo(-0.7, -0.55);
  arrowShape.lineTo(0, 0);
  arrowShape.lineTo(-0.7, 0.55);
  arrowShape.lineTo(-0.5, 0.7);
  arrowShape.lineTo(0.35, 0);
  arrowShape.lineTo(-0.5, -0.7);
  arrowShape.closePath();
  const arrowGeo = new THREE.ShapeGeometry(arrowShape);
  arrowGeo.rotateX(-Math.PI / 2);
  const arrowPoints = [];
  for (let s = 150; s < P.length; s += 310) arrowPoints.push(P.at(s));
  const arrows = new THREE.InstancedMesh(
    arrowGeo,
    new THREE.MeshBasicMaterial({ color: '#c7cfb3', transparent: true, opacity: 0.35, depthWrite: false }),
    arrowPoints.length
  );
  arrowPoints.forEach((p, i) => {
    o.position.set(p.x * S, 0.052, p.y * S);
    o.rotation.set(0, -p.angle, 0);
    o.scale.set(1, 1, 1);
    o.updateMatrix();
    arrows.setMatrixAt(i, o.matrix);
  });
  arrows.castShadow = arrows.receiveShadow = false;
  arrows.computeBoundingSphere();
  scene.add(arrows);
  // A mixed, volumetric canopy with individual trunks and three crown layers.
  const random = randomGenerator(P.course.seed),
    trees = [];
  for (let i = 0; i < theme.trees; i++) {
    const x = random() * 2300 - 350,
      z = random() * 2200 - 350,
      r = 18 + random() * 21;
    if (P.nearest(x, z).distance < railOffset + 18 + r * 0.8) continue;
    trees.push({
      x: x * S,
      z: z * S,
      r: r * S,
      h: 3.2 + random() * 4.5,
      pine: random() < (theme.pines ?? 0.24),
      tint: random(),
    });
  }
  // Spatial batches let both the camera and the shadow camera cull the forest.
  // One world-sized InstancedMesh submits every tree even with most offscreen.
  const chunks = new Map(),
    trunkGeometry = new THREE.CylinderGeometry(0.17, 0.26, 1, 7),
    crownGeometry = new THREE.IcosahedronGeometry(1, 1),
    trunkMaterial = standard(theme.trunk),
    crownMaterial = standard('#ffffff', { flatShading: true });
  trees.forEach((t, i) => {
    const key = `${Math.floor(t.x / 24)},${Math.floor(t.z / 24)}`;
    if (!chunks.has(key)) chunks.set(key, []);
    chunks.get(key).push({ ...t, index: i });
  });
  const greens = theme.greens;
  for (const batch of chunks.values()) {
    const trunks = instances(scene, trunkGeometry, trunkMaterial, batch.length),
      crowns = instances(scene, crownGeometry, crownMaterial, batch.length * 3);
    batch.forEach((t, i) => {
      o.position.set(t.x, t.h * 0.35, t.z);
      o.rotation.set(0, t.tint * 6, 0);
      o.scale.set(1, t.h * 0.7, 1);
      o.updateMatrix();
      trunks.setMatrixAt(i, o.matrix);
      for (let layer = 0; layer < 3; layer++) {
        const size = t.r * (1 - layer * 0.19);
        o.position.set(
          t.x + (layer - 1) * t.r * 0.18,
          t.h * 0.55 + layer * t.h * 0.2,
          t.z + Math.sin(t.index) * layer * 0.25
        );
        o.scale.set(size, size * (t.pine ? 1.25 : 0.72), size * 0.88);
        o.updateMatrix();
        crowns.setMatrixAt(i * 3 + layer, o.matrix);
        crowns.setColorAt(
          i * 3 + layer,
          new THREE.Color(greens[(Math.floor(t.tint * 5) + layer) % greens.length])
        );
      }
    });
    trunks.computeBoundingSphere();
    crowns.computeBoundingSphere();
  }
  const rocks = [],
    b = P.bounds,
    rockMinX = b.minX - 180,
    rockSpanX = b.maxX - b.minX + 360,
    rockMinZ = b.minY - 180,
    rockSpanZ = b.maxY - b.minY + 360;
  for (let i = 0; i < theme.rocks; i++) {
    const x = rockMinX + random() * rockSpanX,
      z = rockMinZ + random() * rockSpanZ;
    const distance = P.nearest(x, z).distance;
    if (distance < P.WIDTH / 2 + 42) continue;
    const scale =
      (P.course.id === 'serpentine' ? 0.65 : 0.3) + random() * (P.course.id === 'serpentine' ? 1.3 : 0.65);
    // A big rock must not poke through the rail into the drivable shoulder
    // (its radius is scale scene units). Checked after drawing the scale, so the
    // random sequence and every other rock stay where they were.
    if (distance < railOffset + scale / S + 3) continue;
    rocks.push({ x: x * S, z: z * S, scale });
  }
  const rockMesh = instances(
    scene,
    new THREE.DodecahedronGeometry(1, 0),
    standard(theme.rock, { flatShading: true }),
    rocks.length
  );
  rocks.forEach((r, i) => {
    o.position.set(r.x, r.scale * 0.35, r.z);
    o.scale.set(r.scale, r.scale * 0.65, r.scale * 0.8);
    o.rotation.set(i * 0.3, i * 0.7, 0);
    o.updateMatrix();
    rockMesh.setMatrixAt(i, o.matrix);
  });
  const sun = new THREE.DirectionalLight(theme.sun, 2.8);
  sun.position.set(30, 90, 30);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = sun.shadow.camera.bottom = -65;
  sun.shadow.camera.right = sun.shadow.camera.top = 65;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 220;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.035;
  sun.shadow.radius = 3;
  scene.add(sun, sun.target);
  scene.add(new THREE.HemisphereLight(theme.sky, theme.ambient, 2.5));
  const template = await getCarTemplate(),
    courseTemplate = template.clone(true),
    models = [];
  // Clone merged geometries per course so disposeScene() never frees cached template buffers.
  courseTemplate.traverse(mesh => {
    if (mesh.isMesh) mesh.geometry = mesh.geometry.clone();
  });
  for (const racer of racers) {
    const model = courseTemplate.clone(true);
    model.name = `car-${racer.id}`;
    const materials = new Map();
    let tailLight = null;
    model.traverse(mesh => {
      if (!mesh.isMesh) return;
      mesh.castShadow = mesh.receiveShadow = true;
      const original = mesh.material;
      if (!materials.has(original)) {
        const m = original.clone();
        if (m.name === 'rally_paint') m.color.set(racer.id === 'player' ? '#1472bc' : racer.color);
        if (m.name === 'headlights') {
          m.emissive.set('#e9d799');
          m.emissiveIntensity = 0.4;
        }
        if (m.name === 'tail_lights') {
          m.emissive.set('#a81f16');
          m.emissiveIntensity = 0.25;
          tailLight = m;
        }
        materials.set(original, m);
      }
      mesh.material = materials.get(original);
    });
    const wheels = [];
    model.traverse(node => {
      if (node.name.startsWith('wheel_front')) wheels.push({ node, base: node.quaternion.clone() });
    });
    scene.add(model);
    models.push({ model, wheels, tailLight });
  }
  const marker = new THREE.Mesh(
    new THREE.RingGeometry(2.55, 2.66, 48),
    new THREE.MeshBasicMaterial({
      color: '#9cddff',
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      depthTest: false,
    })
  );
  marker.rotation.x = -Math.PI / 2;
  marker.renderOrder = 12;
  scene.add(marker);
  const gateGroup = new THREE.Group(),
    gateMaterial = standard('#b9e377', { emissive: '#45531c', emissiveIntensity: 0.2 });
  for (const side of [-1, 1]) {
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.25, 0.65, 6), gateMaterial);
    cone.position.set(0, 0.35, side * ((P.WIDTH * S) / 2 + 0.15));
    gateGroup.add(cone);
  }
  scene.add(gateGroup);
  // Static scenery matrices never need to be rebuilt during a turn.
  scene.updateMatrixWorld(true);
  scene.traverse(object => {
    if (object.isInstancedMesh || object === ground) object.matrixAutoUpdate = false;
  });
  return {
    scene,
    models,
    sun,
    marker,
    gateGroup,
    treeCount: trees.length,
    forestChunks: chunks.size,
    carMeshes: courseTemplate.children.length,
    modelURL: CAR_URL,
  };
}
