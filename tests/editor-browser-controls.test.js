import { afterEach, expect, it } from 'vitest';
import { EditorCameraSystem } from '../docs/js/editor-modules/camera-system.js';

let system;
afterEach(() => { system?.controls?.dispose(); document.body.innerHTML = ''; });
it('binds real OrbitControls wheel zoom in and out to the editor camera', () => {
  const container = document.createElement('div');
  const canvas = document.createElement('canvas');
  container.appendChild(canvas);
  document.body.appendChild(container);
  for (const element of [container, canvas]) {
    Object.defineProperties(element, { clientWidth: { value: 800 }, clientHeight: { value: 600 } });
    element.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 });
  }
  system = new EditorCameraSystem(container, { viewSize: 4, cameraY: 10 }, { domElement: canvas });
  system.initializeTop();
  if (process.env.CHAT_UI_NEGATIVE_FIXTURE === 'zoom') system.controls.dispose();
  const wheel = deltaY => canvas.dispatchEvent(new WheelEvent('wheel', { deltaY, clientX: 400, clientY: 300, bubbles: true, cancelable: true }));
  const initial = system.camera.zoom;
  wheel(-500);
  const closer = system.camera.zoom;
  expect(closer).toBeGreaterThan(initial);
  wheel(500);
  expect(system.camera.zoom).toBeLessThan(closer);
  expect(system.camera.zoom).toBeCloseTo(initial);
  expect(system.camera.projectionMatrix.elements.every(Number.isFinite)).toBe(true);
});
