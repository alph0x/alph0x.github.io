import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Game } from '../docs/js/game.js';
import { createWorldState } from '../docs/js/domain/world-state.js';
import { buildLevel } from '../docs/js/level/index.js';
import { AnimationSystem } from '../docs/js/systems/animation/index.js';
import { registerParallaxTarget } from '../docs/js/systems/animation/parallax.js';
import { ScreenReflections } from '../docs/js/systems/screen-reflections.js';

vi.mock('../docs/js/level/index.js', () => ({ buildLevel: vi.fn() }));

describe('Game.animate render budget', () => {
  let now;
  let scheduled;
  let game;
  let updates;

  beforeEach(() => {
    now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    scheduled = [];
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback) => {
      scheduled.push(callback);
      return scheduled.length;
    }));
    game = new Game({
      renderer: {
        render: vi.fn(), getPixelRatio: () => 1,
        getSize: (v) => v.set(800, 600),
      },
      scene: { traverse: vi.fn() },
      camera: new THREE.PerspectiveCamera(),
      controls: { isLocked: true },
      worldState: createWorldState({ playerSpawn: [0.5, 0.5], playerHeight: 1.7 }),
      touchControls: { isActive: true, update: vi.fn() },
    });
    game.worldState.ui.isPanelOpen = true;
    game._updateMovement = vi.fn();
    game.animation.update = vi.fn();
    game.audio.update = vi.fn();
    game.interaction.updatePrompt = vi.fn();
    game.alphgptContext.update = vi.fn();
    game.reflections.update = vi.fn();
    updates = [game._updateMovement, game.touchControls.update, game.animation.update,
      game.audio.update, game.interaction.updatePrompt, game.alphgptContext.update];
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function tick(time) {
    now = time;
    if (!scheduled.length) {
      game.audio.startAmbient = vi.fn();
      game.start();
      // Exclude the initial scheduling call once; each measured callback schedules its successor.
      requestAnimationFrame.mockClear();
    }
    scheduled.shift()();
    expect(scheduled).toHaveLength(1);
    expect(game.prevTime).toBe(time);
  }

  it('starts elapsed time at scheduling after a delayed build and ambient setup', async () => {
    game.composer = null;
    let finishBuild;
    const built = new Promise((resolve) => { finishBuild = resolve; });
    buildLevel.mockReturnValueOnce(built);
    game.loading.start = vi.fn();
    game.input.bind = vi.fn();
    game.reflections.init = vi.fn();
    game.audio.startAmbient = vi.fn(() => { now += 200; });
    const ready = game.init();
    now = 10000;
    finishBuild();
    await built;
    await ready;
    game.start();
    expect(scheduled).toHaveLength(1);
    tick(10216);
    for (const update of updates.filter((fn) => fn !== game.touchControls.update)) {
      expect(update.mock.lastCall[0]).toBeCloseTo(0.016);
    }
    expect(game.animation.update).toHaveBeenLastCalledWith(0.016, 10216);
    tick(10249);
    expect(game._updateMovement).toHaveBeenLastCalledWith(0.033);
    expect(game.animation.update).toHaveBeenLastCalledWith(0.033, 10249);
  });

  it.each(['composer', 'renderer'])('keeps updates and rAF alive while gating %s and reflections', (path) => {
    if (path === 'composer') {
      game.composer = { render: vi.fn(), gradePass: { uniforms: { time: { value: 0 } } } };
    } else game.composer = null;
    const render = path === 'composer' ? game.composer.render : game.renderer.render;
    tick(0);
    tick(500);
    tick(510);
    expect(render).toHaveBeenCalledTimes(1);
    expect(game.reflections.update).toHaveBeenCalledTimes(1);
    for (const update of updates) expect(update).toHaveBeenCalledTimes(3);
    for (const update of updates.filter((fn) => fn !== game.touchControls.update)) {
      expect(update.mock.lastCall[0]).toBeCloseTo(0.01);
    }
    expect(game.animation.update).toHaveBeenLastCalledWith(0.01, 510);
    expect(requestAnimationFrame).toHaveBeenCalledTimes(3);
    tick(1499);
    expect(render).toHaveBeenCalledTimes(1);
    tick(1500);
    expect(render).toHaveBeenCalledTimes(2);
    expect(game.reflections.update).toHaveBeenCalledTimes(2);
    if (path === 'composer') expect(game.composer.gradePass.uniforms.time.value).toBe(1.5);
    else expect(render).toHaveBeenLastCalledWith(game.scene, game.camera);
  });

  it('renders immediately on close and refreshes the estimate before reopening', () => {
    game.composer = null;
    tick(0);
    tick(500);
    expect(game.renderer.render).toHaveBeenCalledTimes(1);
    game.worldState.ui.isPanelOpen = false;
    tick(510);
    expect(game.renderer.render).toHaveBeenCalledTimes(2);
    tick(526.7);
    tick(543.4);
    game.worldState.ui.isPanelOpen = true;
    tick(560.1);
    tick(576.8);
    expect(game.renderer.render).toHaveBeenCalledTimes(6);
    expect(game.reflections.update).toHaveBeenCalledTimes(6);
    for (const update of updates) expect(update).toHaveBeenCalledTimes(7);
  });
  it.each(['composer', 'renderer'])('retains slow-cycle evidence across a fast first callback for %s', (path) => {
    if (path === 'composer') {
      game.composer = { render: vi.fn(), gradePass: { uniforms: { time: { value: 0 } } } };
    } else game.composer = null;
    const render = path === 'composer' ? game.composer.render : game.renderer.render;
    tick(0);
    tick(500);
    for (let time = 516; time < 1500; time += 16) tick(time);
    tick(1500);
    expect(render).toHaveBeenCalledTimes(2);
    tick(1516); // Fast callback before the browser's deferred commit wait.
    expect(render).toHaveBeenCalledTimes(2);
    tick(2016); // The expensive commit is observed on a later callback.
    tick(2032);
    expect(render).toHaveBeenCalledTimes(2);
    for (const update of updates) expect(update).toHaveBeenCalledTimes(requestAnimationFrame.mock.calls.length);
  });

  it('recovers full cadence after an entirely cheap render cycle', () => {
    game.composer = null;
    tick(0);
    tick(500);
    for (let time = 516; time < 1500; time += 16) tick(time);
    tick(1500);
    for (let time = 1516; time < 3000; time += 16) tick(time);
    tick(3000);
    const count = game.renderer.render.mock.calls.length;
    tick(3016);
    tick(3032);
    expect(game.renderer.render).toHaveBeenCalledTimes(count + 2);
  });

  it.each(['pointer', 'touch'])('budgets initial boot until the first %s exploration entry only', (entry) => {
    game.composer = null;
    game.worldState.ui.isPanelOpen = false;
    game.controls.isLocked = false;
    game.touchControls.isActive = false;
    tick(0);
    tick(500);
    tick(516);
    expect(game.renderer.render).toHaveBeenCalledTimes(1);
    if (entry === 'pointer') game.controls.isLocked = true;
    else game.touchControls.isActive = true;
    tick(532);
    expect(game.renderer.render).toHaveBeenCalledTimes(2);
    game.controls.isLocked = false;
    game.touchControls.isActive = false;
    tick(1032);
    tick(1048);
    expect(game.renderer.render).toHaveBeenCalledTimes(4);
  });

  it('budgets terminal entry before the panel opens and returns to exploration on cancellation', () => {
    game.composer = null;
    game.worldState.ui.isPanelOpen = false;
    tick(0); // End the initial boot transition by entering exploration.
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    game.interaction._startTerminalZoom('panel-alphgpt', mesh);
    tick(500);
    expect(game.worldState.ui.isPanelOpen).toBe(false);
    expect(game.renderer.render).toHaveBeenCalledTimes(1);
    game.controls.lock = vi.fn();
    game.interaction.closePanels();
    tick(516);
    expect(game.renderer.render).toHaveBeenCalledTimes(2);
  });

  it('incorporates a wait on a skipped tick without counting deliberate idle time as cost', () => {
    game.composer = null;
    tick(0);
    tick(60);
    for (const time of [76, 92, 108, 124, 140, 156, 172, 180]) tick(time);
    expect(game.renderer.render).toHaveBeenCalledTimes(2);
    tick(196);
    tick(316); // A 120 ms wait arrives after the first callback of this cycle.
    for (const time of [332, 348, 360]) tick(time);
    expect(game.renderer.render).toHaveBeenCalledTimes(2);
    for (let time = 376; time < 540; time += 16) tick(time);
    tick(540); // Three times the peak interval, rather than three times cycle age.
    expect(game.renderer.render).toHaveBeenCalledTimes(3);
  });

  it.each([8.3, 16.7])('preserves %s ms cadence during boot and open panels', (interval) => {
    game.composer = null;
    game.controls.isLocked = false;
    game.touchControls.isActive = false;
    game.worldState.ui.isPanelOpen = false;
    for (let i = 0; i < 20; i++) tick(i * interval);
    game.worldState.ui.isPanelOpen = true;
    for (let i = 20; i < 40; i++) tick(i * interval);
    expect(game.renderer.render).toHaveBeenCalledTimes(40);
    expect(game.reflections.update).toHaveBeenCalledTimes(40);
  });

  it('permits a real render immediately after a long suspension and recovers after cheap callbacks', () => {
    game.composer = null;
    tick(0);
    tick(10000);
    expect(game.renderer.render).toHaveBeenCalledTimes(2);
    tick(10016);
    expect(game.renderer.render).toHaveBeenCalledTimes(2);
    for (let time = 10032; time < 11500; time += 16) tick(time);
    tick(11500);
    tick(11516);
    expect(game.renderer.render).toHaveBeenCalledTimes(4);
  });

  it.each([false, true])('captures initialized reflections before presentation (earlier ticks: %s)', async (earlierTicks) => {
    game.composer = null;
    game.controls.isLocked = false;
    game.touchControls.isActive = false;
    game.worldState.ui.isPanelOpen = false;
    const scene = new THREE.Scene();
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(document.createElement('canvas')),
    }));
    game.scene = scene;
    game.reflections = new ScreenReflections(scene, game.renderer);
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false });
    let target = null;
    const captures = [];
    const windowGroup = new THREE.Group();
    windowGroup.position.set(10, 0, 20);
    const layer = new THREE.Object3D();
    layer.position.set(2, 0, 3);
    layer.userData._parallax = true;
    layer.userData._parallaxFactor = 0.1;
    registerParallaxTarget(layer);
    game.camera.position.set(4, 0, 8);
    game.animation = new AnimationSystem({ scene, worldState: game.worldState, camera: game.camera });
    game.renderer.setRenderTarget = vi.fn((value) => { target = value; });
    game.renderer.getRenderTarget = () => target;
    game.renderer.render.mockImplementation(() => {
      if (target) captures.push({ target, position: layer.position.clone() });
      else if (screen.parent) {
        expect(captures.length).toBeGreaterThan(0);
        expect(captures[0].position.x).toBeCloseTo(2.6);
        expect(captures[0].position.z).toBeCloseTo(4.2);
      }
    });
    let finishBuild;
    const built = new Promise((resolve) => { finishBuild = resolve; });
    buildLevel.mockReturnValueOnce(built);
    game.loading.start = vi.fn();
    game.input.bind = vi.fn();
    game.init();
    if (earlierTicks) {
      tick(0);
      tick(500); // Establish an active slow boot budget before targets exist.
    }
    scene.add(screen, windowGroup);
    windowGroup.add(layer);
    finishBuild();
    await built;
    // No callback-time capture of the unanimated build position.
    expect(captures).toHaveLength(0);
    if (earlierTicks) {
      tick(516); // A gated tick still updates the newly built layer.
      expect(captures).toHaveLength(0);
    }
    game.controls.isLocked = true;
    tick(532);
    expect(captures).toHaveLength(1);
    expect(captures[0].target.texture).toBe(screen.material.map);
    expect(captures[0].position.equals(layer.position)).toBe(true);
    expect(target).toBeNull();
    // Leave boot through ordinary exploration; capture only every sixth rendered tick.
    game.controls.isLocked = true;
    for (let i = 1; i <= 5; i++) tick(532 + i * 16);
    expect(captures).toHaveLength(1);
    tick(628);
    expect(captures).toHaveLength(2);
  });

  it.each(['low-end', 'no-target'])('keeps initialization harmless with %s reflections', async (mode) => {
    game.composer = null;
    game.scene = new THREE.Scene();
    const material = new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(document.createElement('canvas')),
    });
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(), material);
    if (mode === 'low-end') game.scene.add(screen);
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: mode === 'low-end' });
    game.reflections = new ScreenReflections(game.scene, game.renderer);
    game.renderer.setRenderTarget = vi.fn();
    const built = Promise.resolve();
    buildLevel.mockReturnValueOnce(built);
    game.loading.start = vi.fn();
    game.input.bind = vi.fn();
    game.init();
    await built;
    tick(0);
    expect(game.renderer.setRenderTarget).not.toHaveBeenCalled();
    expect(game.renderer.render).toHaveBeenCalledExactlyOnceWith(game.scene, game.camera);
    expect(screen.material).toBe(material);
  });

});
