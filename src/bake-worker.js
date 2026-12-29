// Bake surfaces off the main thread. Use as a module worker:
//   const w = new Worker(new URL('./bake-worker.js', import.meta.url), { type: 'module' });
//   w.postMessage({ id: 1, type: 'meadow', options: { season: 'fall', size: 512 } });
//   w.onmessage = (e) => { const bake = e.data.bake; /* createSurfaceBlend({ layers: [{ type, bake }] }) */ };
// Or call bakeInWorker(worker, type, options) -> Promise<bake>.
import { bakeSurface } from './bake.js';

if (typeof self !== 'undefined' && typeof self.postMessage === 'function' && typeof window === 'undefined') {
  self.onmessage = (e) => {
    const { id, type, options } = e.data || {};
    try {
      const bake = bakeSurface(type, options || {});
      self.postMessage({ id, bake }, [bake.albedoHeight.buffer, bake.normalRough.buffer]);
    } catch (err) {
      self.postMessage({ id, error: String(err && err.message || err) });
    }
  };
}

let seq = 0;
/** Promise wrapper: bake one surface in `worker` (a module Worker running this file). */
export function bakeInWorker(worker, type, options = {}) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const on = (e) => {
      if (!e.data || e.data.id !== id) return;
      worker.removeEventListener('message', on);
      if (e.data.error) reject(new Error(e.data.error)); else resolve(e.data.bake);
    };
    worker.addEventListener('message', on);
    worker.postMessage({ id, type, options });
  });
}
