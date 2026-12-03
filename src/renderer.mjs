import * as THREE from 'three';
import {
  EffectComposer,
  RenderPass,
  EffectPass,
  ToneMappingEffect,
  ToneMappingMode,
  SMAAEffect,
  SMAAPreset,
  BloomEffect,
  VignetteEffect,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { createScenery } from './scenery.mjs';
import { RaceEffects } from './effects.mjs';
const S = 0.1,
  WALL_COLOR = '#ff8a70',
  // Best-run ghost: a see-through, cool-tinted copy of the player's car.
  GHOST_OPACITY = 0.35,
  GHOST_FADED = 0.4; // share of GHOST_OPACITY left a turn after the ghost's last recorded turn
// Colour of a forecast's end marker: guardrail contact, grass, or the line's own colour.
const pathColor = (path, index) =>
  path.wall ? WALL_COLOR : path.offroad ? '#efbb7d' : index ? '#b7e4ed' : '#d7ff85';
function disposeScene(scene) {
  const geometries = new Set(),
    materials = new Set(),
    textures = new Set();
  scene.traverse(object => {
    if (object.geometry) geometries.add(object.geometry);
    for (const material of (Array.isArray(object.material) ? object.material : [object.material]).filter(
      Boolean
    ))
      materials.add(material);
    if (object.isInstancedMesh) object.dispose();
    object.shadow?.dispose();
  });
  for (const material of materials) {
    for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
    material.dispose();
  }
  geometries.forEach(geometry => geometry.dispose());
  textures.forEach(texture => texture.dispose());
  scene.clear();
}
export class RaceRenderer {
  static async create(canvas, P, racers) {
    const view = new RaceRenderer(canvas, P);
    Object.assign(view, await createScenery(P, racers));
    view.finishSetup(racers);
    return view;
  }
  constructor(canvas, P) {
    this.P = P;
    this.canvas = canvas;
    this.width = 1;
    this.height = 1;
    this.frames = 0;
    this.renderMilliseconds = 0;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    // Render sharp on HiDPI screens; sustained slow frames lower this in draw().
    this.pixelRatio = Math.min(devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    // PCFSoftShadowMap was removed in three r187 and silently fell back to this.
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.info.autoReset = false;
    this.dirty = true;
    this.cameraMoving = true;
    this.slowFrames = 0;
    this.camera = new THREE.OrthographicCamera(-40, 40, 30, -30, 0.1, 350);
    this.target = { x: 40, y: 82, z: 1 };
    this.predictions = new THREE.Group();
    // Forecast materials live as long as the renderer: disposing the last material of
    // a kind deletes its shader program, and compiling it again mid-race froze turns
    // for seconds with software WebGL.
    this.forecastMaterials = new Map();
    this.labels = [];
    this.ghostTrack = null;
    this.ghostEnabled = true;
  }
  finishSetup(racers) {
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.autoUpdate = false;
    this.sun.shadow.needsUpdate = true;
    this.scene.add(this.predictions);
    this.buildGhost();
    this.composer = new EffectComposer(this.renderer, {
      frameBufferType: THREE.HalfFloatType,
      multisampling: 0,
    });
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.ao = new N8AOPostPass(this.scene, this.camera, 960, 600);
    this.ao.setQualityMode('Low');
    this.ao.configuration.aoRadius = 0.9;
    this.ao.configuration.intensity = 1.65;
    this.ao.configuration.distanceFalloff = 1;
    this.ao.configuration.halfRes = true;
    this.ao.configuration.gammaCorrection = false;
    this.composer.addPass(this.ao);
    this.composer.addPass(
      new EffectPass(
        this.camera,
        new BloomEffect({ intensity: 0.12, luminanceThreshold: 1.2, mipmapBlur: true }),
        new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }),
        new VignetteEffect({ darkness: 0.22, offset: 0.35 }),
        new SMAAEffect({ preset: SMAAPreset.MEDIUM })
      )
    );
    this.effects = new RaceEffects(this.scene, racers.length);
    this.layer = document.createElement('div');
    this.layer.className = 'racer-label-layer';
    this.canvas.parentElement.appendChild(this.layer);
    racers.forEach(r => {
      const label = document.createElement('span');
      label.className = 'racer-label';
      label.dataset.racer = r.id;
      label.style.color = r.color;
      this.layer.appendChild(label);
      this.labels.push(label);
    });
    this.ghostLabel = document.createElement('span');
    this.ghostLabel.className = 'racer-label ghost-label';
    this.ghostLabel.hidden = true;
    this.layer.appendChild(this.ghostLabel);
    this.updateLabels();
    this.badges = [1, 2].map(n => {
      const label = document.createElement('span');
      label.className = 'prediction-badge';
      label.textContent = n;
      this.layer.appendChild(label);
      return label;
    });
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.canvas);
    this.resize();
    this.precompile();
  }
  // Compile the shaders of every material in the scene while the track loads, hidden
  // and off-screen ones included (the gate cones, the ghost, scenery the camera has
  // not reached): compiled on first sight they froze a turn mid-race for seconds with
  // software WebGL. The scene is drawn into the composer's buffer, not the screen,
  // and the shaders differ, so they are compiled for that buffer.
  precompile() {
    const target = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.composer.inputBuffer);
    this.renderer.compile(this.scene, this.camera);
    this.renderer.setRenderTarget(target);
    // Software WebGL links a program when it is first checked, which three.js does on
    // first use: check them all now.
    for (const program of this.renderer.info.programs) program.getUniforms();
  }
  /** Display names come from RaceI18n by racer id; call again after a language switch. */
  updateLabels() {
    const I18n = globalThis.RaceI18n;
    for (const label of this.labels) label.textContent = I18n.racerName(label.dataset.racer);
    this.ghostLabel.textContent = I18n.t('ghost.label');
  }
  // The ghost shares the player car's geometry; its one material is disposed with the scene.
  buildGhost() {
    const material = new THREE.MeshStandardMaterial({
        name: 'ghost',
        color: '#9edff0',
        emissive: '#2b7f96',
        emissiveIntensity: 0.55,
        roughness: 0.5,
        metalness: 0,
        transparent: true,
        opacity: GHOST_OPACITY,
        depthWrite: false,
      }),
      model = this.models[0].model.clone(true);
    model.name = 'car-ghost';
    model.traverse(mesh => {
      if (!mesh.isMesh) return;
      mesh.material = material;
      mesh.castShadow = mesh.receiveShadow = false;
    });
    model.visible = false;
    this.scene.add(model);
    this.ghostModel = model;
    this.ghostMaterial = material;
  }
  /** track: a RaceGhost track for the current course and laps, or null. */
  setGhost(track, enabled, session) {
    this.ghostTrack = track;
    this.ghostEnabled = enabled;
    if (session) this.placeGhost(session);
    this.invalidate();
  }
  /** Where the ghost is now: turn index session.turns at the animation's progress (0 while planning). */
  ghostAt(session) {
    if (!this.ghostTrack || !this.ghostEnabled) return null;
    return globalThis.RaceGhost.ghostAt(this.ghostTrack, session.turns, session.animation?.progress ?? 0);
  }
  get ghostVisible() {
    return !!this.ghostModel?.visible;
  }
  placeGhost(session) {
    const g = this.ghostAt(session),
      label = this.ghostLabel;
    this.ghostModel.visible = !!g;
    if (!g) {
      label.hidden = true;
      return;
    }
    this.ghostModel.position.set(g.x * S, 0.035, g.y * S);
    this.ghostModel.rotation.y = -g.heading;
    // Past its last recorded turn the ghost waits at its final position, faded.
    this.ghostMaterial.opacity = GHOST_OPACITY * (1 - (1 - GHOST_FADED) * Math.min(1, g.after));
    this.labelAt(label, g.x * S, 2.1, g.y * S, 0, -2);
    // No label once it has stopped, nor while it overlaps the player's car and label.
    const player = session.visuals[0];
    if (g.done || Math.hypot(g.x - player.x, g.y - player.y) < 45) label.hidden = true;
  }
  async setCourse(P, racers) {
    // Keep the WebGL context, post-processing, labels and resize observer alive.
    const scenery = await createScenery(P, racers),
      previous = this.scene;
    previous.remove(this.predictions);
    this.effects.dispose();
    Object.assign(this, scenery);
    this.scene.add(this.predictions);
    this.buildGhost();
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.autoUpdate = false;
    this.sun.shadow.needsUpdate = true;
    this.composer.setMainScene(this.scene);
    this.ao.scene = this.scene;
    this.effects = new RaceEffects(this.scene, racers.length);
    this.first = this.second = null;
    this.started = false;
    disposeScene(previous);
    this.precompile();
    this.invalidate();
  }
  resize() {
    const box = this.canvas.getBoundingClientRect();
    this.width = Math.max(1, box.width);
    this.height = Math.max(1, box.height);
    this.renderer.setSize(this.width, this.height, false);
    this.composer.setSize(this.width, this.height);
    for (const material of this.forecastMaterials.values()) material.resolution?.set(this.width, this.height);
    this.invalidate();
  }
  invalidate() {
    this.dirty = true;
    this.cameraMoving = true;
  }
  needsDraw(session) {
    return !!session.animation || this.dirty || this.cameraMoving || this.effects.stats.particles > 0;
  }
  setForecast(first, second) {
    if (this.first === first && this.second === second) return;
    this.invalidate();
    this.first = first;
    this.second = second;
    this.predictions.traverse(o => o.geometry?.dispose());
    this.predictions.clear();
    const material = (key, create) => {
      if (!this.forecastMaterials.has(key)) this.forecastMaterials.set(key, create());
      return this.forecastMaterials.get(key);
    };
    [first, second].forEach((path, index) => {
      if (!path) return;
      // Segments are coloured by surface: road, grass (amber) or guardrail contact (red).
      const surface = s => (s.wall ? 'wall' : s.offroad ? 'grass' : 'road');
      const draw = (samples, kind) => {
        if (samples.length < 2) return;
        const line = new Line2(
          new LineGeometry().setPositions(samples.flatMap(s => [s.x * S, 0.18, s.y * S])),
          material(`line ${index} ${kind}`, () => {
            const line = new LineMaterial({
              color:
                kind === 'wall' ? WALL_COLOR : kind === 'grass' ? '#f5b76f' : index ? '#b7e4ed' : '#d7ff85',
              transparent: true,
              opacity: index ? 0.43 : 0.95,
              linewidth: index ? 2 : 2.8,
              dashed: true,
              dashSize: index ? 0.28 : 0.8,
              gapSize: index ? 0.5 : 0.55,
              depthTest: false,
              depthWrite: false,
            });
            line.resolution.set(this.width, this.height);
            return line;
          })
        );
        line.computeLineDistances();
        line.renderOrder = 10;
        this.predictions.add(line);
      };
      let run = [path.samples[0]],
        kind = surface(path.samples[0]);
      for (let i = 1; i < path.samples.length; i++) {
        const s = path.samples[i];
        if (surface(s) !== kind) {
          run.push(s);
          draw(run, kind);
          run = [s];
          kind = surface(s);
        } else run.push(s);
      }
      draw(run, kind);
      const end = path.state,
        points = [
          [-2.1, 0.15, -1.0],
          [2.1, 0.15, -1.0],
          [2.1, 0.15, 1.0],
          [-2.1, 0.15, 1.0],
        ].map(p => new THREE.Vector3(...p));
      const color = pathColor(path, index),
        ghost = new THREE.LineLoop(
          new THREE.BufferGeometry().setFromPoints(points),
          material(
            `outline ${index} ${color}`,
            () =>
              new THREE.LineBasicMaterial({
                color,
                transparent: true,
                opacity: index ? 0.3 : 0.7,
                depthTest: false,
              })
          )
        );
      ghost.position.set(end.x * S, 0, end.y * S);
      ghost.rotation.y = -end.heading;
      ghost.renderOrder = 11;
      this.predictions.add(ghost);
    });
  }
  project(x, y, z) {
    return new THREE.Vector3(x, y, z).project(this.camera);
  }
  labelAt(label, x, y, z, dx = 0, dy = 0) {
    const p = this.project(x, y, z);
    label.style.transform = `translate(${(p.x * 0.5 + 0.5) * this.width + dx}px,${(-p.y * 0.5 + 0.5) * this.height + dy}px) translate(-50%,-100%)`;
    label.hidden = p.x < -1.1 || p.x > 1.1 || p.y < -1.1 || p.y > 1.1;
  }
  draw(session, delta) {
    const visual = session.visuals[0],
      a = session.animation,
      first = a ? a.result.paths[0] : session.forecast,
      second = a ? a.continuation : session.second;
    const aim = globalThis.RacePlanning.cameraTarget(
        visual,
        first,
        second,
        session.racers,
        this.width,
        this.height,
        session.overview
      ),
      smooth = 1 - Math.exp(-delta * 5);
    if (!this.started) {
      this.target = { x: aim.x * S, y: aim.y * S, z: aim.z };
      this.started = true;
    }
    this.target.x += (aim.x * S - this.target.x) * smooth;
    this.target.y += (aim.y * S - this.target.y) * smooth;
    this.target.z += (aim.z - this.target.z) * smooth;
    this.cameraMoving =
      Math.abs(aim.x * S - this.target.x) + Math.abs(aim.y * S - this.target.y) > 0.002 ||
      Math.abs(aim.z - this.target.z) > 0.0001;
    if (!this.cameraMoving) {
      this.target.x = aim.x * S;
      this.target.y = aim.y * S;
      this.target.z = aim.z;
    }
    const c = this.camera,
      z = this.target.z;
    c.left = (-this.width * S) / (2 * z);
    c.right = -c.left;
    c.top = (this.height * S) / (2 * z);
    c.bottom = -c.top;
    c.updateProjectionMatrix();
    c.position.set(this.target.x, 95, this.target.y + 62);
    c.lookAt(this.target.x, 0, this.target.y);
    c.updateMatrixWorld();
    this.sun.position.set(this.target.x - 36, 90, this.target.y - 25);
    this.sun.target.position.set(this.target.x, 0, this.target.y);
    this.sun.shadow.needsUpdate = !!a || this.cameraMoving || this.dirty;
    session.visuals.forEach((s, i) => {
      const { model, wheels } = this.models[i];
      model.position.set(s.x * S, 0.035, s.y * S);
      model.rotation.y = -s.heading;
      for (const wheel of wheels)
        wheel.node.quaternion
          .copy(wheel.base)
          .multiply(
            new THREE.Quaternion().setFromAxisAngle(
              new THREE.Vector3(0, 1, 0),
              a ? -a.result.racers[i].action.steer * 0.16 : 0
            )
          );
      this.labelAt(this.labels[i], s.x * S, 2.1, s.y * S, 0, -2);
    });
    this.placeGhost(session);
    this.marker.position.set(visual.x * S, 0.1, visual.y * S);
    this.marker.material.opacity = session.overview ? 0.95 : 0.55;
    // The next gate wraps every lap; there is none after the finish.
    const gate = this.P.gateAhead(session.state);
    this.gateGroup.visible = !!gate;
    if (gate) {
      this.gateGroup.position.set(gate.x * S, 0, gate.y * S);
      this.gateGroup.rotation.y = -gate.angle;
    }
    this.predictions.visible = !a && !session.state.finished;
    this.badges.forEach((badge, i) => {
      const path = i ? this.second : this.first;
      if (!path || !this.predictions.visible) {
        badge.hidden = true;
        return;
      }
      badge.style.color = pathColor(path, i);
      this.labelAt(badge, path.state.x * S, 0.3, path.state.y * S, i ? 32 : 15, -8);
    });
    this.effects.update(delta, session.visuals, !!a);
    this.renderer.info.reset();
    const start = performance.now();
    this.composer.render(delta);
    this.renderMilliseconds = performance.now() - start;
    this.frames++;
    this.dirty = false;
    // Sustained missed frames lower only the render resolution, never simulation
    // time or turn duration. Keep AO and the full 3D scene on every device.
    if (a && delta > 0.028) this.slowFrames++;
    else this.slowFrames = Math.max(0, this.slowFrames - 2);
    if (this.slowFrames >= 24 && this.pixelRatio > 0.65) {
      this.pixelRatio = Math.max(0.65, this.pixelRatio * 0.8);
      this.renderer.setPixelRatio(this.pixelRatio);
      this.resize();
      this.slowFrames = 0;
    }
    return { aim, playerScreenX: (this.project(visual.x * S, 0, visual.y * S).x * 0.5 + 0.5) * this.width };
  }
  get stats() {
    return {
      engine: 'Three.js',
      revision: THREE.REVISION,
      course: this.P.course.id,
      modelURL: this.modelURL,
      cars: this.models.length,
      trees: this.treeCount,
      forestChunks: this.forestChunks,
      carMeshes: this.carMeshes,
      pixelRatio: this.pixelRatio,
      postprocessing: this.composer.passes.length,
      ambientOcclusion: this.ao.enabled,
      particles: this.effects.stats,
      frames: this.frames,
      renderMilliseconds: Math.round(this.renderMilliseconds * 10) / 10,
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      memory: { ...this.renderer.info.memory },
    };
  }
}
