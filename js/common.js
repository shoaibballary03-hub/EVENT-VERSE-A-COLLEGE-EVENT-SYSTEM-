/* ==========================================================================
   common.js — Event Verse ✦ Navbar/Footer, Auth Guard, Formatters, Toasts
   ========================================================================== */
(function (global) {
  'use strict';

  const CES = (global.CES = global.CES || {});

  function getRoot() {
    return (document.body && document.body.dataset.root) || '.';
  }

  function escapeHtml(val) {
    if (val === null || val === undefined) return '';
    return String(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDate(dateStr) {
    if (!dateStr) return 'TBD';
    const parts = dateStr.split('-');
    const date =
      parts.length === 3
        ? new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
        : new Date(dateStr);
    if (Number.isNaN(date.getTime())) return dateStr;
    return date.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  }

  function formatDateTime(isoStr) {
    if (!isoStr) return '—';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return isoStr;
    return d.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function formatTime(timeStr) {
    if (!timeStr) return 'TBD';
    const [hStr, mStr] = timeStr.split(':');
    const h = Number(hStr);
    const m = Number(mStr || 0);
    if (Number.isNaN(h)) return timeStr;
    const ampm = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 || 12;
    return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
  }

  function formatCurrency(amount) {
    const num = Number(amount) || 0;
    if (num <= 0) return 'Free';
    return '₹' + num.toLocaleString('en-IN');
  }

  function isSafeUrl(val) {
    const s = String(val || '').trim();
    if (!s) return true;
    if (/^(https?:\/\/[^\s"'<>]+|(\.\.?\/|\/)?assets\/[a-zA-Z0-9._/-]+)$/i.test(s)) return true;
    if (/^data:image\/(png|jpeg|jpg|webp|svg\+xml);/i.test(s)) return true;
    return false;
  }

  function getPosterUrl(url) {
    const root = getRoot();
    const cleaned = url && url.trim() && isSafeUrl(url) ? url.trim() : '';
    return cleaned || `${root}/assets/images/placeholder-poster.png`;
  }

  function getFallbackPosterUrl() {
    return `${getRoot()}/assets/images/placeholder-poster.png`;
  }

  function getRoleHome(role) {
    const root = getRoot();
    if (role === 'admin' || role === 'organizer') return `${root}/pages/admin/dashboard.html`;
    if (role === 'coordinator') return `${root}/pages/coordinator/dashboard.html`;
    return `${root}/pages/student/events.html`;
  }

  function requireAuth(allowedRoles) {
    const root = getRoot();
    const session = CES.api.getSessionSync();
    if (!session) {
      global.location.href = `${root}/index.html`;
      return null;
    }
    if (Array.isArray(allowedRoles) && allowedRoles.length && !allowedRoles.includes(session.role)) {
      global.location.href = getRoleHome(session.role);
      return null;
    }
    if (typeof CES.api.verifySession === 'function') {
      CES.api.verifySession().then((verified) => {
        if (!verified) {
          global.location.href = `${root}/index.html`;
        } else if (Array.isArray(allowedRoles) && allowedRoles.length && !allowedRoles.includes(verified.role)) {
          global.location.href = getRoleHome(verified.role);
        }
      });
    }
    return session;
  }

  function getInitials(name) {
    const parts = String(name || 'U').trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function renderNavbar(activeKey) {
    // Boot persistent 3D backdrop + motion physics across every internal page
    if (CES.motion && typeof CES.motion.initGlobalExperience === 'function') {
      CES.motion.initGlobalExperience();
    }

    const mount = document.getElementById('navbar-mount');
    if (!mount) return;
    const session = CES.api.getSessionSync();
    if (!session) return;

    const root = getRoot();
    let links = [];

    if (session.role === 'student') {
      links = [
        { key: 'events', label: 'Explore Events', href: `${root}/pages/student/events.html` },
        { key: 'profile', label: '✦ Profile', href: `${root}/pages/profile.html` }
      ];
    } else if (session.role === 'admin') {
      links = [
        { key: 'admin-dashboard', label: '✦ Events', href: `${root}/pages/admin/dashboard.html` },
        { key: 'admin-users', label: '✦ Users', href: `${root}/pages/admin/users.html` },
        { key: 'create-event', label: '+ Create Event', href: `${root}/pages/admin/create-event.html` },
        { key: 'profile', label: '✦ Profile', href: `${root}/pages/profile.html` }
      ];
    } else if (session.role === 'organizer') {
      links = [
        { key: 'admin-dashboard', label: '✦ Events', href: `${root}/pages/admin/dashboard.html` },
        { key: 'create-event', label: '+ Create Event', href: `${root}/pages/admin/create-event.html` },
        { key: 'profile', label: '✦ Profile', href: `${root}/pages/profile.html` }
      ];
    } else if (session.role === 'coordinator') {
      links = [
        {
          key: 'coordinator-dashboard',
          label: 'Participants & Check-in',
          href: `${root}/pages/coordinator/dashboard.html`
        },
        { key: 'profile', label: '✦ Profile', href: `${root}/pages/profile.html` }
      ];
    }

    const navHtml = links
      .map(
        (l) =>
          `<a href="${l.href}" class="nav-link ${activeKey === l.key ? 'active' : ''}">${escapeHtml(
            l.label
          )}</a>`
      )
      .join('');

    const avatarInner = session.profilePicture
      ? `<img src="${escapeHtml(session.profilePicture)}" alt="${escapeHtml(session.name)}" />`
      : escapeHtml(getInitials(session.name));

    const roleDisplay = session.designation
      ? `${session.designation}`
      : session.rollNo
      ? `${session.role} • ${session.rollNo}`
      : session.role;

    mount.innerHTML = `
      <header class="navbar">
        <div class="container navbar-inner">
          <a href="${getRoleHome(session.role)}" class="brand">
            <img src="${root}/assets/images/logo.svg" alt="Event Verse ✦" class="brand-logo" />
            <span class="brand-wordmark">
              <span>Event Verse</span>
              <span class="brand-star" aria-hidden="true">✦</span>
            </span>
            <span class="brand-tag">${escapeHtml(session.role)}</span>
          </a>

          <button type="button" class="nav-toggle" id="nav-toggle-btn" aria-label="Toggle navigation" aria-expanded="false">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
              <line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>
            </svg>
          </button>

          <div class="navbar-collapse" id="navbar-collapse">
            <nav class="nav-links" aria-label="Main navigation">${navHtml}</nav>
            <div class="nav-user">
              <a href="${root}/pages/profile.html" class="user-pill ${
      activeKey === 'profile' ? 'active' : ''
    }" title="View & edit your profile">
                <div class="user-avatar">${avatarInner}</div>
                <div class="user-meta">
                  <span class="user-name">${escapeHtml(session.name)}</span>
                  <span class="user-role">${escapeHtml(roleDisplay)}</span>
                </div>
              </a>
              <button type="button" class="btn btn-secondary btn-sm" id="logout-btn">Logout</button>
            </div>
          </div>
        </div>
      </header>
    `;

    const toggleBtn = document.getElementById('nav-toggle-btn');
    const collapse = document.getElementById('navbar-collapse');
    if (toggleBtn && collapse) {
      toggleBtn.addEventListener('click', () => {
        const isOpen = collapse.classList.toggle('open');
        toggleBtn.setAttribute('aria-expanded', String(isOpen));
      });
    }

    const logoutBtn = document.getElementById('logout-btn');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', logoutUser);
    }
  }

  async function logoutUser() {
    const root = getRoot();
    await CES.api.logout();
    global.location.href = `${root}/index.html`;
  }

  function renderFooter() {
    const mount = document.getElementById('footer-mount');
    if (!mount) return;
    mount.innerHTML = `
      <footer class="footer">
        <div class="container footer-inner">
          <div>
            <strong>Event Verse <span class="star-glyph">✦</span></strong>
            — Where events live in another dimension.
          </div>
          <div class="footer-links">
            <span>Event Verse Platform</span>
          </div>
        </div>
      </footer>
    `;
  }

  function ensureToastContainer() {
    let container = document.getElementById('toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toast-container';
      container.className = 'toast-container';
      container.setAttribute('aria-live', 'polite');
      document.body.appendChild(container);
    }
    return container;
  }

  function showToast(message, type = 'info', duration = 3400) {
    const container = ensureToastContainer();
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.innerHTML = `
      <span>${escapeHtml(message)}</span>
      <button type="button" class="toast-close" aria-label="Close">&times;</button>
    `;
    const closeBtn = toast.querySelector('.toast-close');
    const remove = () => {
      if (toast.parentNode) toast.parentNode.removeChild(toast);
    };
    closeBtn.addEventListener('click', remove);
    container.appendChild(toast);
    if (duration > 0) {
      setTimeout(remove, duration);
    }
  }

  function showConfirmModal({
    title = 'Confirm Action',
    message = 'Are you sure?',
    confirmText = 'Confirm',
    cancelText = 'Cancel',
    confirmVariant = 'btn-primary'
  }) {
    return new Promise((resolve) => {
      const backdrop = document.createElement('div');
      backdrop.className = 'modal-backdrop open';
      backdrop.innerHTML = `
        <div class="modal" role="dialog" aria-modal="true" aria-labelledby="confirm-modal-title">
          <div class="modal-header">
            <h3 id="confirm-modal-title">${escapeHtml(title)}</h3>
            <button type="button" class="btn btn-ghost btn-sm" data-modal-cancel>&times;</button>
          </div>
          <div class="modal-body">
            <p>${escapeHtml(message)}</p>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-modal-cancel>${escapeHtml(cancelText)}</button>
            <button type="button" class="btn ${escapeHtml(confirmVariant)}" data-modal-confirm>${escapeHtml(
              confirmText
            )}</button>
          </div>
        </div>
      `;

      const cleanup = (result) => {
        if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
        resolve(result);
      };

      backdrop.querySelectorAll('[data-modal-cancel]').forEach((btn) => {
        btn.addEventListener('click', () => cleanup(false));
      });
      backdrop.querySelector('[data-modal-confirm]').addEventListener('click', () => cleanup(true));
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) cleanup(false);
      });

      document.body.appendChild(backdrop);
    });
  }

  function showInfoModal({ title, bodyHtml }) {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop open';
    backdrop.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3>${escapeHtml(title)}</h3>
          <button type="button" class="btn btn-ghost btn-sm" data-modal-close>&times;</button>
        </div>
        <div class="modal-body">${bodyHtml}</div>
        <div class="modal-footer">
          <button type="button" class="btn btn-primary" data-modal-close>Close</button>
        </div>
      </div>
    `;
    const close = () => {
      if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    };
    backdrop.querySelectorAll('[data-modal-close]').forEach((b) => b.addEventListener('click', close));
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });
    document.body.appendChild(backdrop);
  }

  function getQueryParam(name) {
    return new URLSearchParams(global.location.search).get(name);
  }

  /* Pure-JS SHA-256 (works on http://, https://, and file://) */
  function sha256Hex(str) {
    const utf8 = unescape(encodeURIComponent(String(str)));
    const words = [];
    for (let i = 0; i < utf8.length; i++) {
      words[i >> 2] |= (utf8.charCodeAt(i) & 0xff) << (24 - (i % 4) * 8);
    }
    const bitLen = utf8.length * 8;
    words[bitLen >> 5] |= 0x80 << (24 - (bitLen % 32));
    words[(((bitLen + 64) >> 9) << 4) + 15] = bitLen;

    const K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];
    let H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const rotr = (n, x) => (x >>> n) | (x << (32 - n));

    for (let i = 0; i < words.length; i += 16) {
      const W = new Array(64);
      for (let t = 0; t < 16; t++) W[t] = words[i + t] | 0;
      for (let t = 16; t < 64; t++) {
        const s0 = rotr(7, W[t - 15]) ^ rotr(18, W[t - 15]) ^ (W[t - 15] >>> 3);
        const s1 = rotr(17, W[t - 2]) ^ rotr(19, W[t - 2]) ^ (W[t - 2] >>> 10);
        W[t] = (W[t - 16] + s0 + W[t - 7] + s1) | 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let t = 0; t < 64; t++) {
        const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
        const ch = (e & f) ^ (~e & g);
        const temp1 = (h + S1 + ch + K[t] + W[t]) | 0;
        const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + temp1) | 0;
        d = c; c = b; b = a; a = (temp1 + temp2) | 0;
      }
      H = [
        (H[0] + a) | 0, (H[1] + b) | 0, (H[2] + c) | 0, (H[3] + d) | 0,
        (H[4] + e) | 0, (H[5] + f) | 0, (H[6] + g) | 0, (H[7] + h) | 0
      ];
    }
    return H.map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('');
  }

  /* 64-bit Perceptual dHash from an HTMLImageElement (detects re-saved/resized duplicates) */
  function computeImageDHash(img) {
    const canvas = document.createElement('canvas');
    canvas.width = 9;
    canvas.height = 8;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, 9, 8);
    const data = ctx.getImageData(0, 0, 9, 8).data;
    const gray = [];
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 9; x++) {
        const idx = (y * 9 + x) * 4;
        gray.push(data[idx] * 0.299 + data[idx + 1] * 0.587 + data[idx + 2] * 0.114);
      }
    }
    let bits = '';
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        bits += gray[y * 9 + x] > gray[y * 9 + x + 1] ? '1' : '0';
      }
    }
    let hex = '';
    for (let i = 0; i < 64; i += 4) {
      hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
    }
    return hex;
  }

  function hammingDistanceHex(h1, h2) {
    if (!h1 || !h2 || h1.length !== h2.length) return 64;
    let dist = 0;
    for (let i = 0; i < h1.length; i++) {
      let x = parseInt(h1[i], 16) ^ parseInt(h2[i], 16);
      while (x) {
        dist += x & 1;
        x >>= 1;
      }
    }
    return dist;
  }

  const icons = {
    calendar:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>',
    pin:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>',
    users:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    clock:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>'
  };

  CES.common = {
    getRoot,
    escapeHtml,
    isSafeUrl,
    formatDate,
    formatDateTime,
    formatTime,
    formatCurrency,
    getPosterUrl,
    getFallbackPosterUrl,
    getRoleHome,
    requireAuth,
    renderNavbar,
    renderFooter,
    showToast,
    showConfirmModal,
    showInfoModal,
    getQueryParam,
    sha256Hex,
    computeImageDHash,
    hammingDistanceHex,
    logoutUser,
    icons
  };
})(window);
