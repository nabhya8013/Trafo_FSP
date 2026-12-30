/* ── Back-to-top button (v5 UX) ──────────────────────────────────────── */
(function initBackToTop() {
  const mc = document.getElementById('main-content');
  if (!mc) return;
  const btn = document.createElement('button');
  btn.id = 'back-to-top';
  btn.title = 'Back to top';
  btn.setAttribute('aria-label', 'Scroll back to top');
  btn.innerHTML = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"/></svg>';
  btn.addEventListener('click', () => mc.scrollTo({ top: 0, behavior: 'smooth' }));
  document.body.appendChild(btn);
  mc.addEventListener('scroll', () => {
    btn.classList.toggle('visible', mc.scrollTop > 400);
  }, { passive: true });
})();

/* ── Button ripple effect (event delegation) ─────────────────────────── */
document.addEventListener('click', e => {
  const btn = e.target.closest('.btn');
  if (!btn || btn.disabled) return;
  const rect = btn.getBoundingClientRect();
  const size = Math.max(rect.width, rect.height) * 1.5;
  const ripple = document.createElement('span');
  ripple.className = 'btn-ripple';
  ripple.style.cssText = `width:${size}px;height:${size}px;left:${e.clientX - rect.left - size / 2}px;top:${e.clientY - rect.top - size / 2}px`;
  btn.appendChild(ripple);
  ripple.addEventListener('animationend', () => ripple.remove());
});

