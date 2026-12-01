import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Game } from '../docs/js/game.js';
import { createWorldState } from '../docs/js/domain/world-state.js';
import { exitTerminalMode } from '../docs/js/systems/alphgpt.js';

vi.mock('../docs/js/renderer/composer.js', () => ({ isLowEndDevice: () => true }));

const games = [];
const makeGame = config => { const game = new Game(config); games.push(game); return game; };
afterEach(() => { for (const game of games.splice(0)) game.dispose(); exitTerminalMode(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Game frame ownership', () => {
  it('invalidates stale callbacks after stop and does not render after a stop during update', () => {
    let next = 0;
    const callbacks = new Map();
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback) => { callbacks.set(++next, callback); return next; }));
    vi.stubGlobal('cancelAnimationFrame', vi.fn((id) => callbacks.delete(id)));
    const game = makeGame({ renderer: { render: vi.fn() }, scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(), controls: { isLocked: false },
      worldState: createWorldState({ playerSpawn: [0, 0], playerHeight: 1.7 }), touchControls: null });
    vi.spyOn(game.audio, 'startAmbient').mockImplementation(() => {});
    const update = vi.spyOn(game.animation, 'update').mockImplementation(() => game.stop());
    game.start();
    const stale = callbacks.get(1);
    game.stop();
    game.start();
    stale();
    expect(update).not.toHaveBeenCalled();
    callbacks.get(2)();
    expect(update).toHaveBeenCalledTimes(1);
    expect(game.renderer.render).not.toHaveBeenCalled();
    expect(callbacks.has(3)).toBe(false);
    game.dispose();
    game.start();
    expect(requestAnimationFrame).toHaveBeenCalledTimes(3);
  });
  it('starts once and owns only one pending native frame', () => {
    const callbacks = [];
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback) => { callbacks.push(callback); return callbacks.length; }));
    const game = makeGame({ renderer: { render: vi.fn() }, scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(), controls: { isLocked: false },
      worldState: createWorldState({ playerSpawn: [0, 0], playerHeight: 1.7 }), touchControls: null });
    const ambient = vi.spyOn(game.audio, 'startAmbient').mockImplementation(() => {});
    game.start();
    game.start();
    expect(ambient).toHaveBeenCalledTimes(1);
    expect(callbacks).toHaveLength(1);
  });
});

describe('Game-owned terminal frames', () => {
  it.each([false, true])('advances zoom and handles cancellation (cancel=%s)', (cancel) => {
    let clock = 0, id = 0;
    const callbacks = new Map();
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    vi.stubGlobal('requestAnimationFrame', vi.fn((cb) => { callbacks.set(++id, cb); return id; }));
    vi.stubGlobal('cancelAnimationFrame', vi.fn((key) => callbacks.delete(key)));
    document.body.innerHTML = '<div id="start-screen" style="display:none"></div><div id="panel-alphgpt" class="info-panel" hidden><input id="alphgpt-input"></div>';
    const controls = { isLocked: false, lock: vi.fn(), unlock: vi.fn() };
    const game = makeGame({ renderer: { render: vi.fn() }, scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(), controls,
      worldState: createWorldState({ playerSpawn: [0, 0], playerHeight: 1.7 }), touchControls: null });
    vi.spyOn(game.audio, 'startAmbient').mockImplementation(() => {});
    vi.spyOn(game.animation, 'update').mockImplementation(() => {});
    vi.spyOn(game.audio, 'update').mockImplementation(() => {});
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    mesh.position.set(0, 0, -2); mesh.updateMatrixWorld(true);
    game.camera.position.set(0, 0, 0); game.camera.lookAt(0, 0, -2); game.camera.updateMatrixWorld(true);
    const original = game.camera.position.clone(), quaternion = game.camera.quaternion.clone();
    game.worldState.room.interactables.push({ mesh, panelId: 'panel-alphgpt' });
    game.start();
    game.interact();
    expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
    const tick = (time) => { clock = time; const [key, cb] = callbacks.entries().next().value; callbacks.delete(key); cb(time); };
    tick(400);
    expect(game.camera.position.equals(original)).toBe(false);
    expect(game.worldState.ui.isPanelOpen).toBe(false);
    if (cancel) {
      game.closePanels();
      expect(game.camera.position.equals(original)).toBe(true);
      expect(game.camera.quaternion.equals(quaternion)).toBe(true);
    }
    tick(799);
    expect(game.worldState.ui.isPanelOpen).toBe(false);
    tick(800);
    expect(game.worldState.ui.isPanelOpen).toBe(!cancel);
    expect(controls.unlock).toHaveBeenCalledTimes(cancel ? 0 : 1);
    expect(document.activeElement.id === 'alphgpt-input').toBe(!cancel);
    game.dispose(); exitTerminalMode();
  });
  it('uses the injected clock for owned frames, terminal zoom and manual frames', () => {
    let now = 50000, id = 0;
    const callbacks = new Map();
    vi.spyOn(performance, 'now').mockReturnValue(3);
    vi.stubGlobal('requestAnimationFrame', vi.fn(cb => { callbacks.set(++id, cb); return id; }));
    vi.stubGlobal('cancelAnimationFrame', vi.fn(key => callbacks.delete(key)));
    document.body.innerHTML = '<div id="start-screen" style="display:none"></div><div id="panel-alphgpt" class="info-panel" hidden><input id="alphgpt-input"></div>';
    const game = makeGame({ renderer: { render: vi.fn() }, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(),
      controls: { isLocked: false, lock: vi.fn(), unlock: vi.fn() },
      worldState: createWorldState({ playerSpawn: [0, 0], playerHeight: 1.7 }), touchControls: null, clock: () => now });
    vi.spyOn(game.audio, 'startAmbient').mockImplementation(() => {});
    const update = vi.spyOn(game.animation, 'update').mockImplementation(() => {});
    vi.spyOn(game.audio, 'update').mockImplementation(() => {});
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    mesh.position.set(0, 0, -2); mesh.updateMatrixWorld(true);
    game.camera.position.set(0, 0, 0); game.camera.lookAt(0, 0, -2); game.camera.updateMatrixWorld(true);
    game.worldState.room.interactables.push({ mesh, panelId: 'panel-alphgpt' });
    game.start(); game.interact();
    now = 50400; const cb = callbacks.get(1); callbacks.delete(1); cb(999);
    expect(update).toHaveBeenLastCalledWith(0.4, 50400);
    expect(game.worldState.ui.isPanelOpen).toBe(false);
    now = 50800; game.animate();
    expect(update).toHaveBeenLastCalledWith(0.4, 50800);
    expect(game.worldState.ui.isPanelOpen).toBe(true);
    game.dispose(); exitTerminalMode();
  });
  it('allows a manual frame without scheduling a loop', () => {
    vi.stubGlobal('requestAnimationFrame', vi.fn());
    const game = makeGame({ renderer: { render: vi.fn() }, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(),
      controls: { isLocked: false }, worldState: createWorldState({ playerSpawn: [0, 0], playerHeight: 1.7 }), touchControls: null });
    vi.spyOn(game.animation, 'update').mockImplementation(() => {});
    vi.spyOn(game.audio, 'update').mockImplementation(() => {});
    game.animate();
    expect(game.renderer.render).toHaveBeenCalledTimes(1);
    expect(requestAnimationFrame).not.toHaveBeenCalled();
    game.dispose();
  });
});
