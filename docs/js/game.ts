/**
 * @fileoverview Game orchestrator — wires systems together. No implementation logic.
 */

import type { ControlsLike } from './core.js';
import * as THREE from 'three';
import { buildLevel } from './level/index.js';
import { InputSystem } from './systems/input.js';
import { InteractionSystem } from './systems/interaction.js';
import { AnimationSystem } from './systems/animation/index.js';
import { LoadingSystem } from './systems/loading.js';
import { AudioSystem } from './systems/audio.js';
import { ScreenReflections } from './systems/screen-reflections.js';
import { buildComposer, isLowEndDevice, type GradedComposer } from './renderer/composer.js';
import { AlphGPTContextProvider } from './systems/alphgpt-context.js';
import { updatePlayerMovement } from './application/player-movement.js';
import { extractCameraForwardXZ, syncPlayerToCamera } from './infrastructure/player-renderer.js';
import type { WorldState, Interactable } from './domain/world-state.js';
import { shouldRender, estimateFrameMs } from './domain/render-budget.js';
import type { TouchControls } from './systems/touch-controls.js';

interface GameConfig {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: ControlsLike;
  worldState: WorldState;
  touchControls: TouchControls | null;
}

function isMesh(obj: THREE.Object3D): obj is THREE.Mesh {
  return (obj as THREE.Mesh).isMesh === true;
}

export class Game {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: ControlsLike;
  worldState: WorldState;
  touchControls: TouchControls | null;
  input: InputSystem;
  interaction: InteractionSystem;
  animation: AnimationSystem;
  loading: LoadingSystem;
  audio: AudioSystem;
  reflections: ScreenReflections;
  composer: GradedComposer | null;
  prevTime: number;
  private _boundAnimate: () => void;
  private alphgptContext: AlphGPTContextProvider;
  private lastRenderStart: number | null = null;
  private estimatedFrameMs = 0;
  private previousTickRendered = false;

  constructor({ renderer, scene, camera, controls, worldState, touchControls }: GameConfig) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.controls = controls;
    this.worldState = worldState;
    this.touchControls = touchControls;
    // Composed default view: tighter FOV and a slight turn toward the window wall
    // so the spawn frame holds desk + window + pet together.
    camera.fov = 68;
    camera.updateProjectionMatrix();
    camera.rotation.order = 'YXZ';
    camera.rotation.set(-0.10, 0.24, 0);
    this.prevTime = performance.now();
    this._boundAnimate = this.animate.bind(this);

    this.input = new InputSystem({ game: this });
    this.interaction = new InteractionSystem({ camera, worldState, controls });
    this.animation = new AnimationSystem({ scene, worldState, camera });
    this.loading = new LoadingSystem({ controls });
    this.audio = new AudioSystem();
    this.reflections = new ScreenReflections(scene, renderer);
    this.alphgptContext = new AlphGPTContextProvider(worldState);
    this.composer = isLowEndDevice() ? null : buildComposer(renderer, scene, camera);
  }

  init() {
    const buildPromise = buildLevel(this.scene, this.worldState);
    this.loading.start([buildPromise]);
    buildPromise.then(() => {
      this.worldState.room.interactables.forEach((i: Interactable) => {
        (i.mesh as THREE.Object3D).traverse((c) => { if (isMesh(c)) c.userData = { label: i.label }; });
      });
      window.addEventListener('resize', () => this.onResize());
      document.querySelectorAll('.panel-close').forEach((btn) => {
        btn.addEventListener('click', () => this.closePanels());
      });
      document.querySelectorAll<HTMLElement>('[data-recruiter-panel]').forEach((trigger) => {
        trigger.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopImmediatePropagation();
          const panelId = trigger.dataset.recruiterPanel;
          if (panelId) this.interaction.openPanel(panelId, trigger);
        }, true);
      });
      document.addEventListener('click', (e) => {
        if (!this.worldState.ui.isPanelOpen) return;
        const target = e.target as HTMLElement | null;
        if (!target) return;
        if (target.closest('.info-panel')) return;
        if (target.tagName === 'CANVAS') return;
        this.closePanels();
      });

      this.reflections.init();
    });
    this.input.bind();
  }

  onResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.composer?.setSize(window.innerWidth, window.innerHeight);
  }

  start() {
    this.audio.startAmbient();
    requestAnimationFrame(this._boundAnimate);
  }

  animate() {
    requestAnimationFrame(this._boundAnimate);
    const time = performance.now();
    const delta = (time - this.prevTime) / 1000;
    this.prevTime = time;

    const canMove = this.controls.isLocked || (this.touchControls?.isActive ?? false);
    if (canMove) {
      this._updateMovement(delta);
    }

    this.touchControls?.update();

    this.animation.update(delta, time);
    this.audio.update(delta);
    this.interaction.updatePrompt(delta);
    this.alphgptContext.update(delta);
    this.estimatedFrameMs = estimateFrameMs(
      time, this.lastRenderStart, this.estimatedFrameMs, this.previousTickRendered,
    );
    this.previousTickRendered = shouldRender(
      time, this.lastRenderStart, this.estimatedFrameMs, this.worldState.ui.isPanelOpen,
    );
    if (!this.previousTickRendered) return;
    this.lastRenderStart = time;
    this.reflections.update();
    if (this.composer) {
      this.composer.gradePass.uniforms.time.value = time / 1000;
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  _updateMovement(delta: number) {
    const { player, input, room } = this.worldState;
    const cameraForward = extractCameraForwardXZ(this.camera);
    updatePlayerMovement(player, input, cameraForward, room.walls, delta);
    syncPlayerToCamera(player, this.camera);
    this.audio.setMoving(player.isMoving);
  }

  interact() {
    this.interaction.interact();
  }

  closePanels() {
    this.interaction.closePanels();
  }
}
