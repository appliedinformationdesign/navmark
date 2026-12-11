// utils/dragScroller.js
export function createDragAutoScroller({
  edgePx = 140,
  maxSpeed = 28,
  minSpeed = 4,
  scrollEl = null, // null => window
} = {}) {
  let rafId = null;
  let active = false;
  let clientY = 0;

  function doScroll(deltaY) {
    if (!deltaY) return;
    if (scrollEl) scrollEl.scrollTop += deltaY;
    else window.scrollBy(0, deltaY);
  }
 
  function computeDelta() {
    const vh = window.innerHeight;
    const distTop = clientY;
    const distBottom = vh - clientY;

    if (distTop < edgePx) {
      const t = (edgePx - distTop) / edgePx; // 0..1
      return -(minSpeed + Math.ceil((maxSpeed - minSpeed) * t));
    }
    if (distBottom < edgePx) {
      const t = (edgePx - distBottom) / edgePx;
      return +(minSpeed + Math.ceil((maxSpeed - minSpeed) * t));
    }
    return 0;
  }

  function loop() {
    if (!active) return;

    const delta = computeDelta();
    doScroll(delta);

    rafId = requestAnimationFrame(loop); // keep running while active
  }

  return {
    start() {
      if (active) return;
      active = true;
      // initialize to middle-ish so we don't instantly scroll
      clientY = clientY || Math.round(window.innerHeight / 2);
      rafId = requestAnimationFrame(loop);
    },
    updatePointer(e) {
      clientY = e.clientY;
    },
    stop() {
      active = false;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = null;
    },
  };
}
