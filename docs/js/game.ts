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
import { FrameLoop } from './systems/frame-loop.js';
import type { TouchControls } from './systems/touch-controls.js';

interface GameConfig {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: ControlsLike;
  worldState: WorldState;
  touchControls: TouchControls | null;
  clock?: () => number;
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
  private frameLoop: FrameLoop;
  private readonly clock: () => number;
  private ambientStarted = false;
  private alphgptContext: AlphGPTContextProvider;
  private lastRenderStart: number | null = null;
  private estimatedFrameMs = 0;
  private renderCycleMs = 0;
  private bootBudgetActive = true;
  private initialReflectionCapturePending = false;

  constructor({ renderer, scene, camera, controls, worldState, touchControls, clock = () => performance.now() }: GameConfig) {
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
    this.clock = clock;
    this.prevTime = clock();
    this.frameLoop = new FrameLoop((current, time) => this.animate(current, time), undefined, undefined, clock);

    this.input = new InputSystem({ game: this });
    this.interaction = new InteractionSystem({ camera, worldState, controls, clock });
    this.animation = new AnimationSystem({ scene, worldState, camera });
    this.loading = new LoadingSystem({ controls });
    this.audio = new AudioSystem();
    this.reflections = new ScreenReflections(scene, renderer);
    this.alphgptContext = new AlphGPTContextProvider(worldState);
    this.composer = isLowEndDevice() ? null : buildComposer(renderer, scene, camera);
  }

  init(): Promise<void> {
    const buildPromise = buildLevel(this.scene, this.worldState);
    this.loading.start([buildPromise]);
    const ready = buildPromise.then(() => {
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
      this.initialReflectionCapturePending = true;
    });
    try {
      this.input.bind();
    } catch (error) {
      // Readiness cannot reach the caller after synchronous input failure.
      void ready.catch(() => {});
      throw error;
    }
    return ready;
  }

  onResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.composer?.setSize(window.innerWidth, window.innerHeight);
  }

  start() {
    if (!this.frameLoop.start()) return;
    try {
      if (!this.ambientStarted) {
        this.audio.startAmbient();
        this.ambientStarted = true;
      }
      this.prevTime = this.clock();
    } catch (error) {
      try { this.frameLoop.stop(); } finally { throw error; }
    }
  }

  stop() { this.frameLoop.stop(); }

  dispose() { this.frameLoop.dispose(); this.loading.cleanup(); }

  animate(isCurrent: () => boolean = () => true, time = this.clock()) {
    const delta = (time - this.prevTime) / 1000;
    const previousTickTime = this.prevTime;
    this.prevTime = time;

    const canMove = this.controls.isLocked || (this.touchControls?.isActive ?? false);
    if (canMove) {
      this.bootBudgetActive = false;
      this._updateMovement(delta);
      if (!isCurrent()) return;
    }

    this.touchControls?.update();
    if (!isCurrent()) return;
    this.animation.update(delta, time);
    if (!isCurrent()) return;
    this.audio.update(delta);
    if (!isCurrent()) return;
    this.interaction.update(time);
    if (!isCurrent()) return;
    this.interaction.updatePrompt(delta);
    if (!isCurrent()) return;
    this.alphgptContext.update(delta);
    if (!isCurrent()) return;
    this.renderCycleMs = estimateFrameMs(
      time, this.lastRenderStart === null ? null : previousTickTime, this.renderCycleMs,
    );
    // Decision: Extend budgeting through initial entry and terminal zoom only.
    // / Principle: Leave tasks room to progress before the panel exists.
    // / Trade-off: Slow devices render less often while waiting for first entry;
    // once exploration starts, later unlocks never reactivate the boot budget.
    const isEligible = this.bootBudgetActive || this.worldState.ui.isPanelOpen
      || this.interaction.isTerminalZoomActive;
    if (!shouldRender(
      time, this.lastRenderStart, Math.max(this.estimatedFrameMs, this.renderCycleMs), isEligible,
    )) return;
    // Keep the last completed cycle until the next render decision. Sampling
    // every tick also captures a commit wait that follows an early fast callback.
    this.estimatedFrameMs = this.renderCycleMs;
    this.renderCycleMs = 0;
    this.lastRenderStart = time;
    if (this.initialReflectionCapturePending) {
      // Prime only after this presentation's scene updates, including when
      // animation began before the asynchronous build completed.
      this.reflections.requestInitialCapture();
      this.initialReflectionCapturePending = false;
      for (let frame = 0; frame < this.reflections.frameInterval; frame++) {
        this.reflections.update();
      }
    } else {
      this.reflections.update();
    }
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
