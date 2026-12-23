import * as THREE from 'three';

export function makeRenderer(view: HTMLCanvasElement): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({ canvas: view, antialias: true, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.92;
  return renderer;
}

/** Fill the window, sharp but with no more than this many million pixels. */
export function fitRenderer(renderer: THREE.WebGLRenderer, megapixels: number): { w: number; h: number } {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2, Math.sqrt((megapixels * 1e6) / (w * h))));
  renderer.setSize(w, h, false);
  return { w, h };
}
