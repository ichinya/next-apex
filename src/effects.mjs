import * as THREE from 'three';
import {
  BatchedRenderer,
  ParticleSystem,
  ConstantValue,
  IntervalValue,
  ConstantColor,
  ConeEmitter,
  SphereEmitter,
  RenderMode,
  ColorOverLife,
  Gradient,
  SizeOverLife,
  PiecewiseBezier,
  Bezier,
} from 'three.quarks';

const MAX_SKIDS = 480;

function particleTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d'),
    radial = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  radial.addColorStop(0, '#fff');
  radial.addColorStop(0.35, '#ffffffe0');
  radial.addColorStop(1, '#ffffff00');
  g.fillStyle = radial;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
export class RaceEffects {
  constructor(scene, count) {
    this.batch = new BatchedRenderer();
    scene.add(this.batch);
    this.dust = [];
    this.texture = particleTexture();
    this.emittedFrames = 0;
    for (let i = 0; i < count; i++) {
      const rate = new ConstantValue(0),
        system = new ParticleSystem({
          duration: 2,
          looping: true,
          worldSpace: true,
          startLife: new IntervalValue(0.7, 1.3),
          startSpeed: new IntervalValue(0.4, 1.4),
          startSize: new IntervalValue(0.25, 0.65),
          startColor: new ConstantColor(new THREE.Vector4(0.8, 0.7, 0.5, 0.3)),
          emissionOverTime: rate,
          shape: new ConeEmitter({ radius: 0.4, angle: 0.7 }),
          material: new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, depthWrite: false }),
          renderMode: RenderMode.BillBoard,
          behaviors: [
            new ColorOverLife(
              new Gradient(
                [
                  [new THREE.Vector3(0.75, 0.66, 0.45), 0],
                  [new THREE.Vector3(0.85, 0.77, 0.59), 1],
                ],
                [
                  [0, 0],
                  [0.3, 0.1],
                  [0, 1],
                ]
              )
            ),
            new SizeOverLife(new PiecewiseBezier([[new Bezier(0.5, 0.8, 1.2, 1.5), 0]])),
          ],
        });
      system.emitter.rotation.x = -Math.PI / 2;
      scene.add(system.emitter);
      this.batch.addSystem(system);
      this.dust.push({ rate, system });
    }
    this.sparkRate = new ConstantValue(0);
    this.sparks = new ParticleSystem({
      duration: 1,
      looping: true,
      worldSpace: true,
      startLife: new IntervalValue(0.12, 0.4),
      startSpeed: new IntervalValue(2, 5),
      startSize: new IntervalValue(0.035, 0.12),
      emissionOverTime: this.sparkRate,
      shape: new SphereEmitter({ radius: 0.25 }),
      material: new THREE.MeshBasicMaterial({
        map: this.texture,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
      renderMode: RenderMode.BillBoard,
      behaviors: [
        new ColorOverLife(
          new Gradient(
            [
              [new THREE.Vector3(1, 0.68, 0.16), 0],
              [new THREE.Vector3(1, 0.2, 0.02), 1],
            ],
            [
              [0.9, 0],
              [0, 1],
            ]
          )
        ),
      ],
    });
    scene.add(this.sparks.emitter);
    this.batch.addSystem(this.sparks);
    const skidGeo = new THREE.PlaneGeometry(0.46, 0.22);
    skidGeo.rotateX(-Math.PI / 2);
    this.skids = new THREE.InstancedMesh(
      skidGeo,
      new THREE.MeshBasicMaterial({
        color: '#14191b',
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }),
      MAX_SKIDS
    );
    this.skids.count = 0;
    this.skids.frustumCulled = false;
    this.skidCursor = 0;
    this.skidScratch = new THREE.Object3D();
    this.lastSkidPos = Array.from({ length: count }, () => ({ x: Infinity, z: Infinity }));
    scene.add(this.skids);
  }
  reset() {
    this.skids.count = 0;
    this.skidCursor = 0;
    this.skids.instanceMatrix.needsUpdate = true;
    for (const p of this.lastSkidPos) p.x = p.z = Infinity;
  }
  addSkid(x, z, angle) {
    const o = this.skidScratch;
    o.position.set(x, 0.041, z);
    o.rotation.set(0, -angle, 0);
    o.updateMatrix();
    this.skids.setMatrixAt(this.skidCursor, o.matrix);
    this.skidCursor = (this.skidCursor + 1) % MAX_SKIDS;
    if (this.skids.count < MAX_SKIDS) this.skids.count++;
    this.skids.instanceMatrix.needsUpdate = true;
  }
  update(delta, states, moving, actions = null) {
    let collision = null;
    states.forEach((s, i) => {
      const { rate, system } = this.dust[i];
      rate.value = moving && s.offroad && s.v > 5 ? Math.min(40, s.v * 0.25) : 0;
      if (rate.value) this.emittedFrames++;
      system.emitter.position.set(
        s.x * 0.1 - Math.cos(s.heading) * 1.7,
        0.25,
        s.y * 0.1 - Math.sin(s.heading) * 1.7
      );
      if (moving && !s.offroad && !s.finished && s.v > 38) {
        const slip = Math.abs(Math.atan2(Math.sin(s.heading - s.motion), Math.cos(s.heading - s.motion)));
        const braking = (actions?.[i]?.throttle ?? 0) <= -2;
        if (braking || slip > 0.14) {
          const rx = s.x * 0.1 - Math.cos(s.heading) * 1.25,
            rz = s.y * 0.1 - Math.sin(s.heading) * 1.25,
            last = this.lastSkidPos[i];
          if (Math.hypot(rx - last.x, rz - last.z) >= 0.36) {
            last.x = rx;
            last.z = rz;
            const nx = -Math.sin(s.heading) * 0.72,
              nz = Math.cos(s.heading) * 0.72;
            this.addSkid(rx + nx, rz + nz, s.motion);
            this.addSkid(rx - nx, rz - nz, s.motion);
          }
        }
      } else {
        this.lastSkidPos[i].x = this.lastSkidPos[i].z = Infinity;
      }
      // Sparks for car-to-car contact and guardrail scrapes; the player's car wins.
      if (moving && (s.contact || s.wall) && (!collision || i === 0)) collision = s;
    });
    this.sparkRate.value = collision ? 65 : 0;
    if (collision) {
      this.sparks.emitter.position.set(collision.x * 0.1, 0.45, collision.y * 0.1);
      this.emittedFrames++;
    }
    this.batch.update(delta);
  }
  get stats() {
    return {
      library: 'three.quarks',
      systems: this.dust.length + 1,
      particles: this.dust.reduce((sum, d) => sum + d.system.particleNum, 0) + this.sparks.particleNum,
      emittedFrames: this.emittedFrames,
    };
  }
  dispose() {
    for (const system of [...this.dust.map(d => d.system), this.sparks]) {
      system.material.dispose();
      system.dispose();
    }
    this.skids.geometry.dispose();
    this.skids.material.dispose();
    this.skids.dispose();
    this.texture.dispose();
  }
}
