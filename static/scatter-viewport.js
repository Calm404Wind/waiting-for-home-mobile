export const MIN_SCATTER_SCALE = 0.5;
export const MAX_SCATTER_SCALE = 2.5;
const DRAG_THRESHOLD = 6;

export function bindScatterViewport(viewport, {onScale, onViewChange, onTap}) {
  let scale = 1;
  let touch = null;
  let mouse = null;
  let suppressClick = false;
  let panFrame = 0;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  // The rail can guide the chart, but a user's pinch, pan or wheel always
  // owns the viewport. Keep both axes in sync with each intermediate frame.
  function stopPan() {
    cancelAnimationFrame(panFrame);
    panFrame = 0;
  }
  function reveal(x, y, margin, animate = true) {
    stopPan();
    const {clientWidth:w, clientHeight:h, scrollLeft:left, scrollTop:top} = viewport;
    if (!w || !h || touch || mouse) return;
    const target = (value, offset, size, max) =>
      value < offset + margin || value > offset + size - margin
        ? Math.min(max, Math.max(0, value - size / 2)) : offset;
    const dx = target(x * scale, left, w, viewport.scrollWidth - w) - left;
    const dy = target(y * scale, top, h, viewport.scrollHeight - h) - top;
    if (!dx && !dy) return;
    const start = performance.now();
    function step(time) {
      if (!viewport.isConnected || !viewport.clientWidth) return stopPan();
      const t = !animate || reduced.matches ? 1 : Math.max(0, Math.min(1, (time - start) / 230));
      const k = 1 - (1 - t) ** 3;
      viewport.scrollLeft = left + dx * k;
      viewport.scrollTop = top + dy * k;
      onViewChange();
      panFrame = t < 1 ? requestAnimationFrame(step) : 0;
    }
    step(start);
  }

  function localPoint(clientX, clientY) {
    const bounds = viewport.getBoundingClientRect();
    return {x: clientX - bounds.left - viewport.clientLeft, y: clientY - bounds.top - viewport.clientTop};
  }

  function chartPoint(point) {
    return {x: (viewport.scrollLeft + point.x) / scale, y: (viewport.scrollTop + point.y) / scale};
  }

  function applyScale(next, anchor, point) {
    stopPan();
    const clamped = Math.max(MIN_SCATTER_SCALE, Math.min(MAX_SCATTER_SCALE, next));
    if (clamped !== scale) {
      scale = clamped;
      onScale(scale);
    }
    viewport.scrollLeft = anchor.x * scale - point.x;
    viewport.scrollTop = anchor.y * scale - point.y;
    onViewChange();
  }

  function zoomTo(next, point = {x: viewport.clientWidth / 2, y: viewport.clientHeight / 2}) {
    applyScale(next, chartPoint(point), point);
  }

  // A pair may start on different SVG marks. targetTouches would report only
  // the fingers that started on the very same mark.
  function contacts(event) {
    return Array.from(event.touches).filter(finger => viewport.contains(finger.target));
  }

  function readPair(fingers) {
    const [a, b] = fingers;
    return {
      a: a.identifier, b: b.identifier,
      distance: Math.max(1, Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY)),
      midpoint: localPoint((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2),
    };
  }

  function startPair(pair) {
    touch.pinch = {...pair, anchor: chartPoint(pair.midpoint), scale};
    touch.moved = true;
    suppressClick = true;
  }

  viewport.addEventListener('touchstart', event => {
    stopPan();
    const fingers = contacts(event);
    if (!fingers.length) return;
    if (!touch) {
      touch = {x: fingers[0].clientX, y: fingers[0].clientY, moved: false, pinch: null};
    }
    if (event.touches.length !== fingers.length) touch.moved = true;
    if (fingers.length >= 2) {
      if (event.cancelable) event.preventDefault();
      startPair(readPair(fingers));
    }
  }, {passive: false});

  viewport.addEventListener('touchmove', event => {
    if (!touch) return;
    const fingers = contacts(event);
    if (fingers.length >= 2) {
      if (event.cancelable) event.preventDefault();
      const pair = readPair(fingers);
      if (touch.pinch?.a !== pair.a || touch.pinch.b !== pair.b) startPair(pair);
      const start = touch.pinch;
      applyScale(start.scale * pair.distance / start.distance, start.anchor, pair.midpoint);
    } else if (fingers.length) {
      const finger = fingers[0];
      if (Math.hypot(finger.clientX - touch.x, finger.clientY - touch.y) >= DRAG_THRESHOLD) touch.moved = true;
      // Let the browser handle one-finger scrolling, including page scrolling
      // when the chart has no more vertical space in that direction.
    }
  }, {passive: false});

  viewport.addEventListener('touchend', event => {
    if (!touch) return;
    const remaining = contacts(event);
    if (remaining.length) {
      touch.pinch = remaining.length >= 2 ? touch.pinch : null;
      return;
    }
    const last = event.changedTouches[0];
    const tap = !touch.moved && Math.hypot(last.clientX - touch.x, last.clientY - touch.y) < DRAG_THRESHOLD;
    touch = null;
    suppressClick = true;
    if (!tap) return;
    // Resolve the actual contact before mobile click target adjustment can
    // substitute a neighbouring SVG button. Deliver this tap exactly once.
    if (event.cancelable) event.preventDefault();
    const hit = viewport.ownerDocument.elementFromPoint(last.clientX, last.clientY);
    if (hit && viewport.contains(hit)) onTap(event, hit);
  }, {passive: false});

  viewport.addEventListener('touchcancel', () => { touch = null; suppressClick = true; }, {passive: true});

  viewport.addEventListener('pointerdown', event => {
    stopPan();
    if (event.pointerType === 'touch' || !event.isPrimary || event.button !== 0) return;
    suppressClick = false;
    mouse = {id: event.pointerId, x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop};
  });
  viewport.addEventListener('pointermove', event => {
    if (!mouse || mouse.id !== event.pointerId) return;
    if (!(event.buttons & 1)) { mouse = null; return; }
    const dx = event.clientX - mouse.x, dy = event.clientY - mouse.y;
    if (!suppressClick) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      suppressClick = true;
      viewport.setPointerCapture(event.pointerId);
      viewport.classList.add('is-dragging');
    }
    event.preventDefault();
    viewport.scrollLeft = mouse.left - dx;
    viewport.scrollTop = mouse.top - dy;
  });
  function releaseMouse(event) {
    if (mouse?.id !== event.pointerId) return;
    mouse = null;
    viewport.classList.remove('is-dragging');
  }
  viewport.addEventListener('pointerup', releaseMouse);
  viewport.addEventListener('pointercancel', releaseMouse);
  viewport.addEventListener('lostpointercapture', releaseMouse);
  viewport.addEventListener('click', event => {
    if (event.detail && suppressClick) return;
    onTap(event, event.target);
  });
  viewport.addEventListener('scroll', onViewChange, {passive: true});

  viewport.addEventListener('wheel', event => {
    stopPan();
    if (!event.ctrlKey || !event.cancelable) return;
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
    zoomTo(scale * Math.exp(-event.deltaY * unit / 200), localPoint(event.clientX, event.clientY));
  }, {passive: false});

  viewport.addEventListener('keydown', event => {
    stopPan();
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const target = {'+': scale * 1.25, '=': scale * 1.25, '-': scale / 1.25, '0': 1}[event.key];
    if (target === undefined) return;
    event.preventDefault();
    zoomTo(target);
  });
  return {zoomBy: factor => zoomTo(scale * factor), reset: () => zoomTo(1), reveal, stopPan, get scale() { return scale; }};
}
