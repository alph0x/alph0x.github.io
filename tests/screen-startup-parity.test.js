import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { ScreenReflections } from '../docs/js/systems/screen-reflections.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Screen reflection render destination ownership', () => {
  it.each(['default framebuffer', 'caller render target'])(
    'restores the %s after a failed capture and the next scheduled capture',
    (destination) => {
      vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false });
      vi.spyOn(navigator, 'maxTouchPoints', 'get').mockReturnValue(0);
      const initialTarget = destination === 'default framebuffer'
        ? null : new THREE.WebGLRenderTarget(64, 64);
      let boundTarget = initialTarget;
      const scene = new THREE.Scene();
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({
        map: new THREE.CanvasTexture(document.createElement('canvas')),
      }));
      scene.add(screen);
      const consumerScene = new THREE.Scene();
      const consumerCamera = new THREE.PerspectiveCamera();
      const renderError = new Error('Reflection capture failed');
      let failCapture = true;
      const draws = [];
      const renderer = {
        getRenderTarget: () => boundTarget,
        setRenderTarget: vi.fn((target) => { boundTarget = target; }),
        render: vi.fn((drawScene, camera) => {
          draws.push({ scene: drawScene, camera, target: boundTarget });
          if (drawScene === scene) {
            expect(boundTarget).toBeInstanceOf(THREE.WebGLRenderTarget);
            expect(boundTarget).not.toBe(initialTarget);
            expect(boundTarget.texture).toBe(screen.material.map);
            expect(camera).toBeInstanceOf(THREE.PerspectiveCamera);
            if (failCapture) throw renderError;
          }
        }),
      };
      const reflections = new ScreenReflections(scene, renderer);
      reflections.init();

      for (let frame = 0; frame < 5; frame++) reflections.update();
      expect(renderer.render).not.toHaveBeenCalled();
      expect(renderer.setRenderTarget).not.toHaveBeenCalled();
      expect(renderer.getRenderTarget()).toBe(initialTarget);

      let escapedError;
      try {
        reflections.update();
      } catch (error) {
        escapedError = error;
      }
      expect(escapedError).toBe(renderError);
      expect(renderer.render).toHaveBeenCalledTimes(1);
      expect(renderer.getRenderTarget()).toBe(initialTarget);

      failCapture = false;
      for (let frame = 0; frame < 5; frame++) reflections.update();
      expect(renderer.render).toHaveBeenCalledTimes(1);
      expect(renderer.getRenderTarget()).toBe(initialTarget);
      reflections.update();
      expect(renderer.render).toHaveBeenCalledTimes(2);
      expect(renderer.getRenderTarget()).toBe(initialTarget);

      renderer.render(consumerScene, consumerCamera);
      expect(draws).toHaveLength(3);
      expect(draws[2]).toEqual({
        scene: consumerScene, camera: consumerCamera, target: initialTarget,
      });
      expect(draws[2].target).toBe(initialTarget);
    },
  );
});
