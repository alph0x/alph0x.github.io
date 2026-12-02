import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Game } from '../docs/js/game.js';
import { createWorldState } from '../docs/js/domain/world-state.js';
import { exitTerminalMode, isTerminalMode } from '../docs/js/systems/alphgpt.js';

vi.mock('../docs/js/level/index.js', () => ({ buildLevel: async () => {} }));
vi.mock('../docs/js/renderer/composer.js', () => ({ isLowEndDevice: () => false, buildComposer: () => null }));
vi.mock('../docs/js/systems/animation/index.js', () => ({ AnimationSystem: class {} }));
vi.mock('../docs/js/systems/audio.js', () => ({ AudioSystem: class {} }));
vi.mock('../docs/js/systems/screen-reflections.js', () => ({ ScreenReflections: class { init() {} } }));

let game;
let listeners;
const html = readFileSync('docs/index.html', 'utf8');
function key(code, key = code) {
  document.dispatchEvent(new KeyboardEvent('keydown', { code, key, bubbles: true, cancelable: true }));
}
beforeEach(async () => {
  vi.useFakeTimers();
  listeners = [];
  for (const target of [document, window]) {
    const add = target.addEventListener.bind(target);
    vi.spyOn(target, 'addEventListener').mockImplementation((type, listener, options) => {
      if (process.env.CHAT_UI_NEGATIVE_FIXTURE === 'close' && target === document && type === 'click') return;
      listeners.push({ target, type, listener, options });
      add(type, listener, options);
    });
  }
  document.body.innerHTML = html.match(/<body[^>]*>([\s\S]*?)<\/body>/)[1].replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
  const controls = new THREE.EventDispatcher();
  controls.isLocked = false;
  controls.lock = vi.fn(() => { controls.isLocked = true; controls.dispatchEvent({ type: 'lock' }); });
  controls.unlock = vi.fn(() => { controls.isLocked = false; controls.dispatchEvent({ type: 'unlock' }); });
  game = new Game({
    renderer: {}, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), controls,
    worldState: createWorldState({ playerSpawn: [0, 0], playerHeight: 1.7 }), touchControls: null,
  });
  await game.init();
  await vi.advanceTimersByTimeAsync(400);
  document.getElementById('start-btn').click();
  expect(document.getElementById('start-screen').style.display).toBe('none');
});
afterEach(() => {
  game.input.unbind();
  game.interaction.closePanels();
  exitTerminalMode();
  for (const { target, type, listener, options } of listeners) target.removeEventListener(type, listener, options);
  vi.clearAllTimers();
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.innerHTML = '';
});
function open() {
  game.interaction.openPanel('panel-alphgpt');
  expect(game.worldState.ui.isPanelOpen).toBe(true);
  expect(document.getElementById('panel-alphgpt').hidden).toBe(false);
  expect(document.getElementById('start-screen').style.display).toBe('none');
}
function closed() {
  expect(game.worldState.ui.isPanelOpen).toBe(false);
  expect(document.querySelectorAll('.info-panel.active')).toHaveLength(0);
  expect(document.getElementById('panel-alphgpt').hidden).toBe(true);
  expect(document.getElementById('start-screen').style.display).toBe('none');
}
describe('Actual Game, Input and Interaction DOM registration', () => {
  it('closes with the Game.init close-button listener', () => {
    open();
    document.querySelector('#panel-alphgpt .panel-close').click();
    closed();
  });
  it('closes with the actual dialog Escape listener', () => {
    open();
    key('Escape', 'Escape');
    closed();
  });
  it('keeps panel and canvas clicks open, and closes with the Game.init outside listener', () => {
    open();
    document.getElementById('alphgpt-input').click();
    expect(game.worldState.ui.isPanelOpen).toBe(true);
    const canvas = document.createElement('canvas');
    document.body.appendChild(canvas);
    canvas.click();
    expect(game.worldState.ui.isPanelOpen).toBe(true);
    document.getElementById('hud').click();
    closed();
  });
  it('routes Escape through InputSystem when no dialog is active', () => {
    const close = vi.spyOn(game, 'closePanels');
    document.activeElement?.blur();
    key('Escape', 'Escape');
    expect(close).toHaveBeenCalledOnce();
  });
  it('routes real E through InputSystem and a nested actionable mesh into terminal zoom', async () => {
    const root = new THREE.Group();
    const nested = new THREE.Group();
    nested.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial()));
    root.add(nested);
    root.position.set(0, 0, -2);
    root.updateMatrixWorld(true);
    game.camera.position.set(0, 0, 0);
    game.camera.lookAt(0, 0, -2);
    game.camera.updateMatrixWorld(true);
    game.worldState.room.interactables.push({ mesh: root, type: 'macBook', name: 'MACBOOK', panelId: 'panel-alphgpt' });
    game.interaction.updatePrompt();
    expect(document.getElementById('prompt').textContent).toBe('[E] MACBOOK');
    const now = vi.spyOn(performance, 'now').mockReturnValue(0);
    key('KeyE', 'e');
    await vi.advanceTimersByTimeAsync(1000);
    now.mockReturnValue(1000);
    game.interaction.update(performance.now());
    expect(isTerminalMode()).toBe(true);
    expect(document.getElementById('panel-alphgpt').classList.contains('terminal-mode')).toBe(true);
    expect(document.activeElement.id).toBe('alphgpt-input');
    expect(game.camera.position.toArray()).not.toEqual([0, 0, 0]);
    key('Escape', 'Escape');
    closed();
    expect(isTerminalMode()).toBe(false);
  });
  it('does not prompt or open any panel for unmapped geometry through the real E listener', async () => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    mesh.position.set(0, 0, -2);
    mesh.updateMatrixWorld(true);
    game.camera.position.set(0, 0, 0);
    game.camera.lookAt(0, 0, -2);
    game.camera.updateMatrixWorld(true);
    game.worldState.room.interactables.push({ mesh, type: 'bed', name: 'BED' });
    game.interaction.updatePrompt();
    expect(document.getElementById('prompt').classList.contains('active')).toBe(false);
    key('KeyE', 'e');
    await vi.advanceTimersByTimeAsync(1000);
    closed();
    expect(isTerminalMode()).toBe(false);
  });
});
