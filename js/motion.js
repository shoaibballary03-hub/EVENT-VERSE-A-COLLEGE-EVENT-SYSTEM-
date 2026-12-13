/* ==========================================================================
   motion.js — 3D Card Tilt, Cursor Spotlight (--mx/--my), Scroll Reveals & Transitions
   ========================================================================== */
(function (global) {
  'use strict';

  const EV = (global.CES = global.CES || {});

  function prefersReducedMotion() {
    return global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function initCardSpotlightAndTilt() {
    const reduced = prefersReducedMotion();

    document.addEventListener('pointermove', (e) => {
      const card = e.target.closest('.event-card, .tilt-card');
      if (!card) return;
      const rect = card.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      card.style.setProperty('--mx', `${x}px`);
      card.style.setProperty('--my', `${y}px`);

      if (!reduced) {
        const nx = (x / rect.width - 0.5) * 2;
        const ny = (y / rect.height - 0.5) * 2;
        const rotY = nx * 4.5;
        const rotX = -ny * 4.5;
        card.style.transform = `perspective(900px) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(
          2
        )}deg) translateY(-4px)`;
      }
    });

    document.addEventListener(
      'pointerout',
      (e) => {
        const card = e.target.closest('.event-card, .tilt-card');
        if (!card || card.contains(e.relatedTarget)) return;
        card.style.transform = '';
      },
      true
    );
  }

  function initMagneticLinks() {
    if (prefersReducedMotion()) return;
    document.addEventListener('pointermove', (e) => {
      const link = e.target.closest('.nav-link');
      if (!link) return;
      const rect = link.getBoundingClientRect();
      const dx = (e.clientX - (rect.left + rect.width / 2)) * 0.16;
      const dy = (e.clientY - (rect.top + rect.height / 2)) * 0.16;
      link.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
    });
    document.addEventListener(
      'pointerout',
      (e) => {
        const link = e.target.closest('.nav-link');
        if (!link) return;
        link.style.transform = '';
      },
      true
    );
  }

  function observeReveals(root = document) {
    const targets = root.querySelectorAll('.reveal-3d:not(.is-visible)');
    if (!targets.length) return;

    if (prefersReducedMotion() || !('IntersectionObserver' in global)) {
      targets.forEach((el) => el.classList.add('is-visible'));
      return;
    }

    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.08 }
    );

    targets.forEach((el) => io.observe(el));
  }

  function injectGlobalAtmosphere(canvasId = 'ev-global-canvas') {
    if (!document.querySelector('.ev-ambient-blobs')) {
      const blobs = document.createElement('div');
      blobs.className = 'ev-ambient-blobs';
      blobs.setAttribute('aria-hidden', 'true');
      blobs.innerHTML = `
        <div class="ev-blob ev-blob-magenta"></div>
        <div class="ev-blob ev-blob-violet"></div>
        <div class="ev-blob ev-blob-lime"></div>
      `;
      document.body.prepend(blobs);
    }

    if (!document.querySelector('.ev-grain-overlay')) {
      const grain = document.createElement('div');
      grain.className = 'ev-grain-overlay';
      grain.setAttribute('aria-hidden', 'true');
      document.body.prepend(grain);
    }

    if (canvasId && !document.getElementById(canvasId)) {
      const canvas = document.createElement('canvas');
      canvas.id = canvasId;
      canvas.setAttribute('aria-hidden', 'true');
      document.body.prepend(canvas);
    }
  }

  function saveScrollPosition() {
    try {
      global.sessionStorage.setItem('ev_scroll_' + global.location.pathname, String(global.scrollY || 0));
    } catch {
      /* ignore storage errors */
    }
  }

  function restoreScrollPosition() {
    try {
      const key = 'ev_scroll_' + global.location.pathname;
      const saved = global.sessionStorage.getItem(key);
      if (saved !== null) {
        const y = Number(saved);
        global.sessionStorage.removeItem(key);
        if (!Number.isNaN(y) && y > 0) {
          requestAnimationFrame(() => global.scrollTo(0, y));
        }
      }
    } catch {
      /* ignore storage errors */
    }
  }

  function navigateTo(url, options = {}) {
    if (options.saveScroll !== false) {
      saveScrollPosition();
    }
    if (prefersReducedMotion()) {
      global.location.href = url;
      return;
    }
    document.body.classList.add('ev-leaving');
    setTimeout(() => {
      global.location.href = url;
    }, 200);
  }

  function initPageTransitions() {
    document.body.classList.remove('ev-entering', 'ev-leaving');
    global.addEventListener('pageshow', () => {
      document.body.classList.remove('ev-entering', 'ev-leaving');
      restoreScrollPosition();
    });

    document.addEventListener('click', (e) => {
      const a = e.target.closest('a[href]');
      if (!a) return;
      const href = a.getAttribute('href');
      if (
        !href ||
        href.startsWith('#') ||
        href.startsWith('javascript:') ||
        a.target === '_blank' ||
        e.metaKey ||
        e.ctrlKey
      ) {
        return;
      }
      if (prefersReducedMotion()) {
        saveScrollPosition();
        return;
      }
      e.preventDefault();
      navigateTo(a.href, { saveScroll: true });
    });
  }

  function initGlobalExperience() {
    if (global._evGlobalMotionReady) {
      observeReveals();
      return;
    }
    global._evGlobalMotionReady = true;
    injectGlobalAtmosphere('ev-global-canvas');
    initCardSpotlightAndTilt();
    initMagneticLinks();
    observeReveals();
    initPageTransitions();
    if (EV.scene3d) {
      EV.scene3d.mountScene('ev-global-canvas', 'backdrop');
    }
  }

  EV.motion = {
    prefersReducedMotion,
    observeReveals,
    injectGlobalAtmosphere,
    initGlobalExperience,
    navigateTo,
    saveScrollPosition,
    restoreScrollPosition
  };
})(window);
