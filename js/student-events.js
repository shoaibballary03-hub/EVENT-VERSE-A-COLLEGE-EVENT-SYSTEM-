/* ==========================================================================
   student-events.js — Event Listing, Whole-Card Click, Nested Actions & Passes
   ========================================================================== */
(function () {
  'use strict';

  const SAVED_KEY = 'ev_saved_events_v2';

  function getSavedIds() {
    try {
      const raw = window.localStorage.getItem(SAVED_KEY);
      return new Set(raw ? JSON.parse(raw) : []);
    } catch {
      return new Set();
    }
  }

  function setSavedIds(set) {
    try {
      window.localStorage.setItem(SAVED_KEY, JSON.stringify([...set]));
    } catch {
      /* ignore storage errors */
    }
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const session = CES.common.requireAuth(['student']);
    if (!session) return;

    CES.common.renderNavbar('events');
    CES.common.renderFooter();

    const state = {
      search: '',
      category: 'all',
      payment: 'all',
      mode: 'all',
      sort: 'date_asc',
      view: 'explore'
    };

    const gridEl = document.getElementById('events-grid');
    const myRegsListEl = document.getElementById('myregs-list');
    const myRegsCountEl = document.getElementById('my-regs-count');
    const exploreView = document.getElementById('explore-view');
    const myRegsView = document.getElementById('myregs-view');

    const searchInput = document.getElementById('search-input');
    const paymentSelect = document.getElementById('filter-payment');
    const modeSelect = document.getElementById('filter-mode');
    const sortSelect = document.getElementById('sort-events');
    const categoryPills = document.querySelectorAll('#category-pills .pill-btn');
    const tabExploreBtn = document.getElementById('tab-explore-btn');
    const tabMyRegsBtn = document.getElementById('tab-myregs-btn');

    let studentRegs = [];
    const savedSet = getSavedIds();

    async function loadMyRegistrations() {
      studentRegs = await CES.api.getStudentRegistrations(session.email, session.rollNo);
      myRegsCountEl.textContent = String(studentRegs.length);
    }

    function getFeeLabel(evt) {
      if (!evt.isPaid) return 'Free';
      const unit = evt.participationType === 'group' && evt.feeType === 'per_team' ? '/ team' : '/ person';
      return `${CES.common.formatCurrency(evt.fee)} ${unit}`;
    }

    function openDetail(url) {
      if (CES.motion && typeof CES.motion.navigateTo === 'function') {
        CES.motion.navigateTo(url, { saveScroll: true });
      } else {
        window.location.href = url;
      }
    }

    function bindClickableCards(container) {
      container.querySelectorAll('.event-card.is-clickable[data-detail-url]').forEach((card) => {
        const detailUrl = card.dataset.detailUrl;

        card.addEventListener('click', (e) => {
          // Do not navigate if click originated on any nested interactive control
          if (e.target.closest('button, a, input, select, [data-stop-nav]')) return;
          openDetail(detailUrl);
        });

        card.addEventListener('keydown', (e) => {
          // Only activate when focus is on the card container itself
          if (e.target !== card) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openDetail(detailUrl);
          }
        });
      });

      // Prevent nested buttons/links from bubbling click or keyboard events to the card
      container.querySelectorAll('[data-stop-nav]').forEach((ctrl) => {
        ctrl.addEventListener('click', (e) => e.stopPropagation());
        ctrl.addEventListener('keydown', (e) => e.stopPropagation());
      });

      // Bookmark toggle
      container.querySelectorAll('[data-bookmark-id]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const id = btn.dataset.bookmarkId;
          const isSaved = savedSet.has(id);
          if (isSaved) {
            savedSet.delete(id);
            btn.classList.remove('is-saved');
            btn.setAttribute('aria-pressed', 'false');
            btn.setAttribute('title', 'Save event');
            CES.common.showToast('Removed from saved events.', 'info');
          } else {
            savedSet.add(id);
            btn.classList.add('is-saved');
            btn.setAttribute('aria-pressed', 'true');
            btn.setAttribute('title', 'Saved');
            CES.common.showToast('Event saved ✦', 'success');
          }
          setSavedIds(savedSet);
        });
      });

      // Share link
      container.querySelectorAll('[data-share-id]').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const id = btn.dataset.shareId;
          const title = btn.dataset.shareTitle || 'Event Verse ✦ Event';
          const shareUrl = new URL(`event-detail.html?eventId=${encodeURIComponent(id)}`, window.location.href).href;
          try {
            if (navigator.share) {
              await navigator.share({ title, url: shareUrl });
            } else {
              await navigator.clipboard.writeText(shareUrl);
              CES.common.showToast('Event link copied to clipboard ✦', 'success');
            }
          } catch {
            CES.common.showToast(`Share URL: ${shareUrl}`, 'info');
          }
        });
      });
    }

    function renderSkeletonGrid() {
      gridEl.className = 'grid grid-3';
      gridEl.innerHTML = Array.from({ length: 3 })
        .map(
          () => `
          <div class="skeleton-card" aria-hidden="true">
            <div class="skeleton skeleton-media"></div>
            <div class="skeleton skeleton-line short"></div>
            <div class="skeleton skeleton-line long"></div>
            <div class="skeleton skeleton-line med"></div>
          </div>
        `
        )
        .join('');
    }

    async function renderEvents() {
      renderSkeletonGrid();
      let events = [];
      try {
        events = await CES.api.getEvents({
          search: state.search,
          category: state.category,
          payment: state.payment,
          mode: state.mode,
          sort: state.sort
        });
      } catch (err) {
        gridEl.className = '';
        gridEl.innerHTML = `
          <div class="empty-state">
            <h3>Unable to load events <span class="star-glyph" aria-hidden="true">✦</span></h3>
            <p>${CES.common.escapeHtml(err.message || 'Please check your connection and try again.')}</p>
            <button type="button" class="btn btn-primary" id="retry-events-btn">Retry</button>
          </div>
        `;
        const retryBtn = document.getElementById('retry-events-btn');
        if (retryBtn) retryBtn.addEventListener('click', renderEvents);
        return;
      }

      const regByEvent = new Map(studentRegs.map((r) => [r.eventId, r]));

      if (!events.length) {
        const hasFilters =
          Boolean(state.search.trim()) ||
          state.category !== 'all' ||
          state.payment !== 'all' ||
          state.mode !== 'all';
        gridEl.className = '';
        gridEl.innerHTML = `
          <div class="empty-state">
            <img src="../../assets/images/empty-state.svg" alt="No events" />
            <h3>${hasFilters ? 'No matching events' : 'No events published yet'} <span class="star-glyph" aria-hidden="true">✦</span></h3>
            <p>${
              hasFilters
                ? 'Try clearing some filters or searching with a different keyword.'
                : 'New events created by organizers will appear here as soon as they go live.'
            }</p>
            ${
              hasFilters
                ? '<button type="button" class="btn btn-secondary" id="clear-filters-btn">Clear Filters</button>'
                : ''
            }
          </div>
        `;
        const clearBtn = document.getElementById('clear-filters-btn');
        if (clearBtn) {
          clearBtn.addEventListener('click', () => {
            state.search = '';
            state.category = 'all';
            state.payment = 'all';
            state.mode = 'all';
            searchInput.value = '';
            paymentSelect.value = 'all';
            modeSelect.value = 'all';
            categoryPills.forEach((p) => p.classList.toggle('active', p.dataset.category === 'all'));
            renderEvents();
          });
        }
        return;
      }

      gridEl.className = 'grid grid-3';
      gridEl.innerHTML = events
        .map((evt) => {
          const pct = Math.min(100, Math.round((evt.registeredCount / evt.capacity) * 100));
          const isFull = evt.registeredCount >= evt.capacity;
          const isClosed = evt.status !== 'open';
          const existingReg = regByEvent.get(evt.id);
          const poster = CES.common.getPosterUrl(evt.posterUrl);
          const fallback = CES.common.getFallbackPosterUrl();
          const detailUrl = `event-detail.html?eventId=${encodeURIComponent(evt.id)}`;
          const isSaved = savedSet.has(evt.id);

          const modeLabel =
            evt.participationType === 'group'
              ? `Team (${evt.minTeamSize}–${evt.maxTeamSize})`
              : 'Solo';

          let statusBadge = '';
          if (existingReg) {
            statusBadge = `<span class="badge badge-success">Registered ✓</span>`;
          } else if (isClosed || isFull) {
            statusBadge = `<span class="badge badge-danger">${isFull ? 'Full' : 'Closed'}</span>`;
          } else {
            statusBadge = `<span class="badge badge-dark">${CES.common.escapeHtml(getFeeLabel(evt))}</span>`;
          }

          return `
            <article class="event-card is-clickable reveal-3d"
                     role="link"
                     tabindex="0"
                     aria-label="View details for ${CES.common.escapeHtml(evt.title)}"
                     data-detail-url="${detailUrl}">
              <div class="event-card-media">
                <img src="${CES.common.escapeHtml(poster)}" alt="${CES.common.escapeHtml(evt.title)}"
                     onerror="this.onerror=null;this.src='${fallback}'" />
                <div class="event-card-badges">
                  <div style="display:flex; gap:6px; flex-wrap:wrap;">
                    <span class="badge badge-dark">${CES.common.escapeHtml(modeLabel)}</span>
                    ${statusBadge}
                  </div>
                  <div class="event-card-actions-overlay">
                    <button type="button"
                            class="card-icon-btn ${isSaved ? 'is-saved' : ''}"
                            data-stop-nav
                            data-bookmark-id="${CES.common.escapeHtml(evt.id)}"
                            aria-label="Save ${CES.common.escapeHtml(evt.title)}"
                            aria-pressed="${isSaved ? 'true' : 'false'}"
                            title="${isSaved ? 'Saved' : 'Save event'}">
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <path d="M12 2l2.1 6.9L21 11l-6.9 2.1L12 20l-2.1-6.9L3 11l6.9-2.1L12 2z"/>
                      </svg>
                    </button>
                    <button type="button"
                            class="card-icon-btn"
                            data-stop-nav
                            data-share-id="${CES.common.escapeHtml(evt.id)}"
                            data-share-title="${CES.common.escapeHtml(evt.title)}"
                            aria-label="Share ${CES.common.escapeHtml(evt.title)}"
                            title="Share event link">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/>
                        <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>
                      </svg>
                    </button>
                  </div>
                </div>
              </div>
              <div class="event-card-body">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                  <div class="event-card-category">${CES.common.escapeHtml(evt.category)}</div>
                  <span class="event-card-hover-hint" aria-hidden="true">✦ View details →</span>
                </div>
                <h3 class="event-card-title">${CES.common.escapeHtml(evt.title)}</h3>
                <p class="event-card-desc">${CES.common.escapeHtml(evt.description)}</p>

                <div class="event-meta-list">
                  <div class="event-meta-item">
                    ${CES.common.icons.calendar}
                    <span>${CES.common.escapeHtml(CES.common.formatDate(evt.date))} • ${CES.common.escapeHtml(
                      CES.common.formatTime(evt.time)
                    )}</span>
                  </div>
                  <div class="event-meta-item">
                    ${CES.common.icons.pin}
                    <span>${CES.common.escapeHtml(evt.venue)}</span>
                  </div>
                </div>

                <div class="capacity-wrap">
                  <div class="capacity-label">
                    <span>${evt.registeredCount} / ${evt.capacity} ${
                      evt.participationType === 'group' ? 'teams' : 'seats'
                    }</span>
                    <span>${pct}% filled</span>
                  </div>
                  <div class="progress-track">
                    <div class="progress-fill ${isFull ? 'full' : pct >= 80 ? 'near' : ''}" style="width:${pct}%"></div>
                  </div>
                </div>

                <div class="event-card-footer">
                  <span class="text-sm font-semibold ${evt.isPaid ? 'text-primary-color' : 'text-success'}">
                    ${CES.common.escapeHtml(getFeeLabel(evt))}
                  </span>
                  <div style="display:flex; gap:8px; align-items:center;">
                    ${
                      existingReg
                        ? `<a href="confirmation.html?regId=${encodeURIComponent(
                            existingReg.regId
                          )}" class="btn btn-secondary btn-sm" data-stop-nav>View Pass</a>`
                        : `<span class="btn btn-primary btn-sm event-card-cta-visual" aria-hidden="true">View Details</span>`
                    }
                  </div>
                </div>
              </div>
            </article>
          `;
        })
        .join('');

      bindClickableCards(gridEl);
      if (CES.motion) {
        CES.motion.observeReveals(gridEl);
        CES.motion.restoreScrollPosition();
      }
    }

    function renderMyRegistrations() {
      if (!studentRegs.length) {
        myRegsListEl.className = '';
        myRegsListEl.innerHTML = `
          <div class="empty-state">
            <img src="../../assets/images/empty-state.svg" alt="No registrations yet" />
            <h3>No passes yet <span class="star-glyph" aria-hidden="true">✦</span></h3>
            <p>Explore upcoming events and register solo or with your squad.</p>
            <button type="button" class="btn btn-primary" id="go-explore-btn">Explore Events</button>
          </div>
        `;
        const goBtn = document.getElementById('go-explore-btn');
        if (goBtn) goBtn.addEventListener('click', () => switchView('explore'));
        return;
      }

      myRegsListEl.className = 'grid grid-2';
      myRegsListEl.innerHTML = studentRegs
        .map((reg) => {
          const payBadge =
            reg.paymentStatus === 'paid'
              ? '<span class="badge badge-success">Paid</span>'
              : reg.paymentStatus === 'free'
              ? '<span class="badge badge-info">Free</span>'
              : '<span class="badge badge-warning">Pay at Venue</span>';

          const detailUrl = `event-detail.html?eventId=${encodeURIComponent(reg.eventId)}`;

          return `
            <article class="event-card is-clickable reveal-3d"
                     role="link"
                     tabindex="0"
                     aria-label="Open details for ${CES.common.escapeHtml(reg.eventTitle)}"
                     data-detail-url="${detailUrl}">
              <div class="card-body">
                <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px; margin-bottom:12px;">
                  <div>
                    <span class="text-xs font-mono text-muted">${CES.common.escapeHtml(reg.regId)}</span>
                    <h3 style="margin-top:4px;">${CES.common.escapeHtml(reg.eventTitle)}</h3>
                  </div>
                  ${payBadge}
                </div>
                <div class="text-sm text-secondary mb-4">
                  <div><strong>Mode:</strong> ${
                    reg.participationType === 'group'
                      ? `Team "${CES.common.escapeHtml(reg.teamName)}" (${reg.members.length} members)`
                      : 'Solo Entry'
                  }</div>
                  <div><strong>Registered:</strong> ${CES.common.escapeHtml(
                    CES.common.formatDateTime(reg.registeredAt)
                  )}</div>
                  <div><strong>Check-in:</strong> ${
                    reg.checkedIn ? '<span class="text-success font-semibold">Checked In ✓</span>' : 'Not yet checked in'
                  }</div>
                </div>
                <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                  <a href="confirmation.html?regId=${encodeURIComponent(
                    reg.regId
                  )}" class="btn btn-primary btn-sm" data-stop-nav>Open Event Pass</a>
                  <span class="event-card-hover-hint" aria-hidden="true">✦ View details →</span>
                </div>
              </div>
            </article>
          `;
        })
        .join('');

      bindClickableCards(myRegsListEl);
      if (CES.motion) CES.motion.observeReveals(myRegsListEl);
    }

    function switchView(view) {
      state.view = view;
      tabExploreBtn.classList.toggle('active', view === 'explore');
      tabMyRegsBtn.classList.toggle('active', view === 'myregs');
      exploreView.classList.toggle('hidden', view !== 'explore');
      myRegsView.classList.toggle('hidden', view !== 'myregs');
      if (view === 'myregs') renderMyRegistrations();
    }

    tabExploreBtn.addEventListener('click', () => switchView('explore'));
    tabMyRegsBtn.addEventListener('click', () => switchView('myregs'));

    searchInput.addEventListener('input', (e) => {
      state.search = e.target.value;
      renderEvents();
    });
    paymentSelect.addEventListener('change', (e) => {
      state.payment = e.target.value;
      renderEvents();
    });
    modeSelect.addEventListener('change', (e) => {
      state.mode = e.target.value;
      renderEvents();
    });
    sortSelect.addEventListener('change', (e) => {
      state.sort = e.target.value;
      renderEvents();
    });
    categoryPills.forEach((btn) => {
      btn.addEventListener('click', () => {
        state.category = btn.dataset.category;
        categoryPills.forEach((b) => b.classList.toggle('active', b === btn));
        renderEvents();
      });
    });

    await loadMyRegistrations();
    await renderEvents();
  });
})();
