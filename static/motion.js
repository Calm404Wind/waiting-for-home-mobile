// A disappearing view must never hold up navigation, focus or a data request.
const preference = matchMedia('(prefers-reduced-motion: reduce)');
const running = new Set();
export const motionEnabled = () => !preference.matches && !document.hidden && !!Element.prototype.animate;

export function play(node, frames, options = {}) {
  if (!node?.isConnected || !motionEnabled()) return null;
  const animation = node.animate(frames, {
    duration: 180, easing: 'cubic-bezier(.2,.8,.25,1)', fill: 'backwards', ...options,
  });
  running.add(animation);
  const forget = () => running.delete(animation);
  animation.finished.then(forget, forget);
  return animation;
}

export function stopMotion(root) {
  for (const animation of running) {
    if (!root || root.contains(animation.effect?.target)) animation.cancel();
  }
}
preference.addEventListener?.('change', () => { if (preference.matches) stopMotion(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) stopMotion(); });

export function dismissSheet(dialog) {
  if (!dialog.open || dialog.hasAttribute('data-leaving')) return;
  if (!motionEnabled()) return dialog.close();
  dialog.inert = true;
  dialog.dataset.leaving = '';
  const bottom = dialog.classList.contains('pet-action-sheet');
  const exit = play(dialog, [{opacity: 0, transform: bottom ? 'translateY(42px)' : 'translateY(12px) scale(.985)'}],
    {duration: 180, easing: 'ease-in', fill: 'forwards'});
  const close = () => { if (dialog.open) dialog.close(); };
  exit.finished.then(close, close);
}

function positionPill(nav) {
  const icon = nav.querySelector('[aria-current="page"] .nav-icon');
  if (!icon) return;
  const {left, top} = nav.getBoundingClientRect();
  const box = icon.getBoundingClientRect();
  nav.style.setProperty('--pill-x', (box.left - left + (box.width - icon.offsetWidth) / 2) + 'px');
  nav.style.setProperty('--pill-y', (box.top - top - nav.clientTop + (box.height - icon.offsetHeight) / 2) + 'px');
  nav.dataset.pill = '';
}

const order = ['home', 'discover', 'insights', 'account', 'saved', 'privacy-policy'];
export function changeScreen(previous, next, firstHome) {
  const nav = document.querySelector('.app-tabs');
  if (!previous && 'ResizeObserver' in window) {
    new ResizeObserver(() => positionPill(nav)).observe(nav);
  }
  positionPill(nav);
  const page = document.getElementById(next);
  if (firstHome) {
    const intro = [
      ['.hero-brand-badge', 65, 'translateY(4px) scale(.95)'],
      ['#home-heading', 135, 'translateY(10px)'],
      ['.hero-photo.is-cat', 195, 'translate(-12px,7px) rotate(-13deg) scale(.92)'],
      ['.hero-photo.is-dog', 265, 'translate(12px,7px) rotate(13deg) scale(.92)'],
      ['.explore-button', 340, 'translateY(9px)'],
      ['.home-stats-col', 410, 'translateY(10px)'],
    ];
    for (const [selector, delay, transform] of intro) {
      const part = page.querySelector(selector);
      play(part, [{opacity: 0, transform}, {opacity: 1, transform: getComputedStyle(part).transform}],
        {duration: 360, delay});
    }
  } else if (previous) {
    const x = order.indexOf(next) > order.indexOf(previous) ? 18 : -18;
    play(page, [{transform: 'translateX(' + x + 'px)', opacity: .36}, {transform:'none', opacity:1}], {duration:240});
  }
}

export function leaveTracks(button) {
  if (!motionEnabled()) return;
  const app = button.closest('.mobile-app');
  const stamp = button.querySelector('.explore-arrow svg');
  const rect = stamp.getBoundingClientRect();
  const base = app.getBoundingClientRect();
  for (let i = 0; i < 2; i++) {
    const paw = stamp.cloneNode(true);
    paw.classList.add('motion-track-print');
    paw.setAttribute('aria-hidden','true');
    paw.style.left = rect.left - base.left + i * 14 + 'px';
    paw.style.top = rect.top - base.top - i * 13 + 'px';
    app.append(paw);
    const mark = play(paw, [
      {opacity: 0, transform: 'translate(-5px,6px) scale(.6)'},
      {opacity: .9, transform: 'rotate(18deg)', offset: .35},
      {opacity: 0, transform: 'translate(4px,-10px) rotate(18deg) scale(.92)'},
    ], {duration: 300, delay: i * 85});
    const remove = () => paw.remove();
    mark.finished.then(remove, remove);
  }
}

// Keep real values in the DOM throughout. Only the painted counters change.
export function revealTotals(root, entries, format) {
  if (!motionEnabled() || root.closest('[hidden]') || !entries.every(([, n]) => Number.isFinite(n))) return;
  const bar = root.querySelector('.overview-ratio-bar');
  const start = () => {
    if (!motionEnabled() || root.closest('[hidden]')) return;
    const delay = root.closest('.home-stats-col')?.getAnimations?.()[0];
    const offset = delay ? Math.max(0, 480 - delay.currentTime) : 0;
    const grow = play(bar, [{transform:'scaleX(0)'}, {transform:'scaleX(1)'}],
      {duration:600, delay:offset, easing:'cubic-bezier(.33,1,.68,1)'});
    for (const [node] of entries) {
      const label = document.createElement('span');
      label.textContent = node.textContent;
      node.replaceChildren(label);
      node.dataset.rolling = '0';
    }
    let frame;
    function tick() {
      const t = Math.max(0, Math.min(1, (grow.currentTime - offset) / 600));
      const eased = 1 - (1 - t) ** 3;
      for (const [node, value] of entries) node.dataset.rolling = format(Math.round(eased * value));
      if (t < 1) frame = requestAnimationFrame(tick);
    }
    function finish() {
      cancelAnimationFrame(frame);
      for (const [node, value] of entries) {
        delete node.dataset.rolling;
        node.textContent = format(value);
      }
    }
    frame = requestAnimationFrame(tick);
    grow.finished.then(finish, finish);
  };
  if (!('IntersectionObserver' in window)) return start();
  const observer = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting && !root.closest('[hidden]')) return;
    observer.disconnect();
    start();
  }, {threshold:.15});
  observer.observe(root.querySelector('.overview-animals'));
}
