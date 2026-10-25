import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Game } from '../docs/js/game.js';
import { createWorldState } from '../docs/js/domain/world-state.js';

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
    if (scheduled.length) scheduled.shift()();
    else game.animate();
    expect(scheduled).toHaveLength(1);
    expect(game.prevTime).toBe(time);
  }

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
});
