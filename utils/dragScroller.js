// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2025-2027 Miles Hochstein
// Navmark by Applied Information Design · https://appliedinformationdesign.com

// utils/dragScroller.js — scrolls the page while you drag a card near the top or
// bottom edge of the window, faster the closer you get to the edge.
// index.js creates one and feeds it the pointer position during drags.

// Returns { start, updatePointer, stop } for one auto-scroller. edgePx is how close
// to the edge scrolling starts; minSpeed and maxSpeed are pixels per frame.
export function createDragAutoScroller({
  edgePx = 140,
  maxSpeed = 28,
  minSpeed = 4,
  scrollEl = null, // null => window
} = {}) {
  let rafId = null;
  let active = false;
  let clientY = 0;

  // Scrolls the page (or scrollEl) by deltaY pixels.
  function doScroll(deltaY) {
    if (!deltaY) return;
    if (scrollEl) scrollEl.scrollTop += deltaY;
    else window.scrollBy(0, deltaY);
  }
 
  // How far to scroll this frame: negative near the top edge, positive near the
  // bottom, 0 in the middle. Speed grows toward the edge.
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

  // Runs every animation frame while a drag is active.
  function loop() {
    if (!active) return;

    const delta = computeDelta();
    doScroll(delta);

    rafId = requestAnimationFrame(loop); // keep running while active
  }

  return {
    // Begins scrolling frames (call on dragstart).
    start() {
      if (active) return;
      active = true;
      // initialize to middle-ish so we don't instantly scroll
      clientY = clientY || Math.round(window.innerHeight / 2);
      rafId = requestAnimationFrame(loop);
    },
    // Records the pointer's height on screen (call on dragover).
    updatePointer(e) {
      clientY = e.clientY;
    },
    // Stops scrolling (call on dragend or drop).
    stop() {
      active = false;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = null;
    },
  };
}
