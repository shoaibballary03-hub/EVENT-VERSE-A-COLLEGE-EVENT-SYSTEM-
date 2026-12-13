/* ==========================================================================
   admin-dashboard.js — KPI Stats + Events Management Table Actions
   ========================================================================== */
(function () {
  'use strict';

  document.addEventListener('DOMContentLoaded', async () => {
    const session = CES.common.requireAuth(['admin', 'organizer']);
    if (!session) return;

    CES.common.renderNavbar('admin-dashboard');
    CES.common.renderFooter();

    const usersLink = document.getElementById('sidebar-users-link');
    if (usersLink && session.role !== 'admin') {
      usersLink.classList.add('hidden');
    }

    const statsGrid = document.getElementById('admin-stats-grid');
    const tableWrap = document.getElementById('admin-events-table-wrap');
    const searchInput = document.getElementById('admin-search');
    const statusFilter = document.getElementById('admin-status-filter');

    async function renderStats() {
      statsGrid.innerHTML = Array.from({ length: 4 })
        .map(
          () => `
          <div class="stat-card" aria-hidden="true">
            <div style="flex:1;">
              <div class="skeleton skeleton-line short" style="margin:0 0 10px;"></div>
              <div class="skeleton skeleton-line med" style="margin:0; height:22px;"></div>
            </div>
          </div>
        `
        )
        .join('');
      const s = await CES.api.getDashboardStats();
      statsGrid.innerHTML = `
        <div class="stat-card">
          <div>
            <div class="stat-label">Total Events</div>
            <div class="stat-value">${s.totalEvents}</div>
            <div class="stat-sub">${s.openEvents} currently open</div>
          </div>
          <div class="stat-icon magenta">✦</div>
        </div>
        <div class="stat-card">
          <div>
            <div class="stat-label">Open Registrations</div>
            <div class="stat-value">${s.openEvents}</div>
            <div class="stat-sub">${s.totalEvents - s.openEvents} closed</div>
          </div>
          <div class="stat-icon violet">🎟️</div>
        </div>
        <div class="stat-card">
          <div>
            <div class="stat-label">Registrations</div>
            <div class="stat-value">${s.totalRegistrations}</div>
            <div class="stat-sub">${s.totalParticipants} total participants</div>
          </div>
          <div class="stat-icon lime">👥</div>
        </div>
        <div class="stat-card">
          <div>
            <div class="stat-label">Revenue Collected</div>
            <div class="stat-value">${CES.common.formatCurrency(s.totalRevenue)}</div>
            <div class="stat-sub">${
              s.pendingRevenue > 0 ? `${CES.common.formatCurrency(s.pendingRevenue)} pending` : 'All settled'
            }</div>
          </div>
          <div class="stat-icon amber">₹</div>
        </div>
      `;
    }

    async function renderTable() {
      tableWrap.innerHTML = `
        <div style="padding:24px; display:flex; flex-direction:column; gap:12px;">
          <div class="skeleton skeleton-line long" style="margin:0; height:18px;"></div>
          <div class="skeleton skeleton-line med" style="margin:0; height:18px;"></div>
          <div class="skeleton skeleton-line long" style="margin:0; height:18px;"></div>
        </div>
      `;
      let events = [];
      try {
        events = await CES.api.getEvents({
          search: searchInput.value,
          status: statusFilter.value,
          sort: 'date_asc'
        });
      } catch (err) {
        tableWrap.innerHTML = `
          <div class="empty-state" style="border:none;">
            <h3>Unable to load events <span class="star-glyph">✦</span></h3>
            <p>${CES.common.escapeHtml(err.message || 'Please try again.')}</p>
            <button type="button" class="btn btn-primary btn-sm" id="admin-retry-btn">Retry</button>
          </div>
        `;
        const retryBtn = document.getElementById('admin-retry-btn');
        if (retryBtn) retryBtn.addEventListener('click', renderTable);
        return;
      }

      if (!events.length) {
        tableWrap.innerHTML = `
          <div style="padding:2.5rem; text-align:center;">
            <p class="text-muted"><span class="star-glyph">✦</span> No events yet — create your first event.</p>
            <a href="create-event.html" class="btn btn-primary btn-sm mt-2">+ Create Event ✦</a>
          </div>
        `;
        return;
      }

      const fallback = CES.common.getFallbackPosterUrl();
      tableWrap.innerHTML = `
        <table class="table">
          <thead>
            <tr>
              <th>Event</th>
              <th>Type &amp; Fee</th>
              <th>Schedule &amp; Venue</th>
              <th>Capacity</th>
              <th>Status</th>
              <th style="text-align:right;">Actions</th>
            </tr>
          </thead>
          <tbody>
            ${events
              .map((evt) => {
                const pct = Math.min(100, Math.round((evt.registeredCount / evt.capacity) * 100));
                const poster = CES.common.getPosterUrl(evt.posterUrl);
                const modeText =
                  evt.participationType === 'group'
                    ? `Group (${evt.minTeamSize}–${evt.maxTeamSize})`
                    : 'Solo';
                const feeText = evt.isPaid ? CES.common.formatCurrency(evt.fee) : 'Free';
                const coords = Array.isArray(evt.assignedCoordinators) ? evt.assignedCoordinators : [];
                const coordHtml = coords.length
                  ? `<div style="display:flex; flex-wrap:wrap; gap:4px; margin-top:4px;">${coords
                      .map((c) => `<span class="coord-chip">✦ ${CES.common.escapeHtml(c.name)}</span>`)
                      .join('')}</div>`
                  : '<div class="text-xs text-muted" style="margin-top:2px;">Coordinator: Unassigned</div>';

                return `
                  <tr>
                    <td>
                      <div style="display:flex; align-items:center; gap:0.75rem; min-width:220px;">
                        <img src="${CES.common.escapeHtml(poster)}" alt=""
                             style="width:56px; height:36px; object-fit:cover; border-radius:8px; border:1px solid var(--glass-border); flex-shrink:0;"
                             onerror="this.onerror=null;this.src='${fallback}'" />
                        <div>
                          <div class="font-semibold">${CES.common.escapeHtml(evt.title)}</div>
                          <div class="text-xs text-muted">${CES.common.escapeHtml(evt.category)} • ${CES.common.escapeHtml(
                  evt.organizer
                )}</div>
                          ${coordHtml}
                        </div>
                      </div>
                    </td>
                    <td>
                      <div class="text-sm font-semibold">${CES.common.escapeHtml(modeText)}</div>
                      <div class="text-xs ${evt.isPaid ? 'text-primary-color' : 'text-success'}">${CES.common.escapeHtml(
                  feeText
                )}</div>
                    </td>
                    <td>
                      <div class="text-sm">${CES.common.escapeHtml(CES.common.formatDate(evt.date))} • ${CES.common.escapeHtml(
                  CES.common.formatTime(evt.time)
                )}</div>
                      <div class="text-xs text-muted">${CES.common.escapeHtml(evt.venue)}</div>
                    </td>
                    <td style="min-width:140px;">
                      <div class="text-xs font-semibold mb-1">${evt.registeredCount} / ${evt.capacity} (${pct}%)</div>
                      <div class="progress-track">
                        <div class="progress-fill ${pct >= 100 ? 'full' : pct >= 80 ? 'near' : ''}" style="width:${pct}%"></div>
                      </div>
                    </td>
                    <td>
                      <span class="badge ${evt.status === 'open' ? 'badge-success' : 'badge-danger'}">
                        ${evt.status === 'open' ? 'Open' : 'Closed'}
                      </span>
                    </td>
                    <td>
                      <div style="display:flex; gap:0.4rem; justify-content:flex-end; flex-wrap:wrap;">
                        <a href="create-event.html?eventId=${encodeURIComponent(
                          evt.id
                        )}" class="btn btn-secondary btn-sm">Edit</a>
                        <button type="button" class="btn btn-secondary btn-sm" data-action="toggle" data-id="${CES.common.escapeHtml(
                          evt.id
                        )}">
                          ${evt.status === 'open' ? 'Close' : 'Reopen'}
                        </button>
                        <button type="button" class="btn btn-ghost btn-sm" data-action="duplicate" data-id="${CES.common.escapeHtml(
                          evt.id
                        )}">Duplicate</button>
                        <button type="button" class="btn btn-danger-outline btn-sm" data-action="delete" data-id="${CES.common.escapeHtml(
                          evt.id
                        )}" data-title="${CES.common.escapeHtml(evt.title)}">Delete</button>
                      </div>
                    </td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      `;

      tableWrap.querySelectorAll('[data-action]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const action = btn.dataset.action;
          const id = btn.dataset.id;

          if (action === 'toggle') {
            const updated = await CES.api.toggleEventStatus(id);
            CES.common.showToast(
              `Event "${updated.title}" is now ${updated.status.toUpperCase()}.`,
              'info'
            );
            await renderStats();
            await renderTable();
          } else if (action === 'duplicate') {
            const copy = await CES.api.duplicateEvent(id);
            CES.common.showToast(`Duplicated as "${copy.title}".`, 'success');
            await renderStats();
            await renderTable();
          } else if (action === 'delete') {
            const confirmed = await CES.common.showConfirmModal({
              title: 'Delete Event?',
              message: `Are you sure you want to delete "${btn.dataset.title}"? Associated registrations for this event will also be removed.`,
              confirmText: 'Delete Event',
              confirmVariant: 'btn-danger'
            });
            if (confirmed) {
              await CES.api.deleteEvent(id);
              CES.common.showToast('Event deleted.', 'success');
              await renderStats();
              await renderTable();
            }
          }
        });
      });
    }

    searchInput.addEventListener('input', renderTable);
    statusFilter.addEventListener('change', renderTable);

    await renderStats();
    await renderTable();
  });
})();
