/* ==========================================================================
   student-detail.js — Single Event Detail & Eligibility Checks
   ========================================================================== */
(function () {
  'use strict';

  document.addEventListener('DOMContentLoaded', async () => {
    const session = CES.common.requireAuth(['student']);
    if (!session) return;

    CES.common.renderNavbar('events');
    CES.common.renderFooter();

    const rootEl = document.getElementById('detail-root');
    const crumbTitle = document.getElementById('crumb-title');
    const eventId = CES.common.getQueryParam('eventId');

    if (!eventId) {
      rootEl.innerHTML = `
        <div class="empty-state">
          <img src="../../assets/images/empty-state.svg" alt="Missing event" />
          <h3>No event selected</h3>
          <p>Select an event from the catalog to inspect details and register.</p>
          <a href="events.html" class="btn btn-primary">Back to Events</a>
        </div>
      `;
      return;
    }

    async function loadDetail() {
      rootEl.innerHTML = `
        <div class="split-layout" aria-hidden="true">
          <div class="skeleton-card">
            <div class="skeleton skeleton-media"></div>
            <div class="skeleton skeleton-line short"></div>
            <div class="skeleton skeleton-line long"></div>
            <div class="skeleton skeleton-line med"></div>
          </div>
          <div class="skeleton-card" style="padding:20px;">
            <div class="skeleton skeleton-line med" style="margin:0 0 14px;"></div>
            <div class="skeleton skeleton-line long" style="margin:0 0 12px;"></div>
            <div class="skeleton skeleton-line short" style="margin:0;"></div>
          </div>
        </div>
      `;

      let evt = null;
      let studentRegs = [];
      try {
        [evt, studentRegs] = await Promise.all([
          CES.api.getEventById(eventId),
          CES.api.getStudentRegistrations(session.email, session.rollNo)
        ]);
      } catch (err) {
        rootEl.innerHTML = `
          <div class="empty-state">
            <h3>Unable to load event <span class="star-glyph" aria-hidden="true">✦</span></h3>
            <p>${CES.common.escapeHtml(err.message || 'Please check your connection and try again.')}</p>
            <button type="button" class="btn btn-primary" id="retry-detail-btn">Retry</button>
          </div>
        `;
        const retryBtn = document.getElementById('retry-detail-btn');
        if (retryBtn) retryBtn.addEventListener('click', loadDetail);
        return;
      }

      if (!evt) {
        rootEl.innerHTML = `
          <div class="empty-state">
            <img src="../../assets/images/empty-state.svg" alt="Event not found" />
            <h3>Event not found</h3>
            <p>This event may have been removed by an administrator.</p>
            <a href="events.html" class="btn btn-primary">Back to Events</a>
          </div>
        `;
        return;
      }

      crumbTitle.textContent = evt.title;
      document.title = `Event Verse ✦ — ${evt.title}`;
      const existingReg = studentRegs.find((r) => r.eventId === evt.id);

    // Eligibility Checks
    const seatsLeft = Math.max(0, evt.capacity - evt.registeredCount);
    const isStatusOpen = evt.status === 'open';
    const hasCapacity = seatsLeft > 0;

    const todayStr = new Date().toISOString().slice(0, 10);
    const beforeDeadline = !evt.deadline || evt.deadline >= todayStr;

    const depts = evt.eligibleDepartments || ['All Departments'];
    const deptEligible =
      depts.includes('All Departments') || depts.includes(session.department);

    const notAlreadyRegistered = !existingReg;

    const canRegister =
      isStatusOpen && hasCapacity && beforeDeadline && deptEligible && notAlreadyRegistered;

    const poster = CES.common.getPosterUrl(evt.posterUrl);
    const fallback = CES.common.getFallbackPosterUrl();

    const feeDisplay = !evt.isPaid
      ? 'Free Entry'
      : `${CES.common.formatCurrency(evt.fee)} (${
          evt.participationType === 'group' && evt.feeType === 'per_team' ? 'Per Team' : 'Per Participant'
        })`;

    const checks = [
      {
        pass: isStatusOpen,
        text: isStatusOpen ? 'Registration window is Open' : 'Registration is Closed by Admin'
      },
      {
        pass: hasCapacity,
        text: hasCapacity
          ? `${seatsLeft} ${evt.participationType === 'group' ? 'team slots' : 'seats'} remaining`
          : 'All seats/slots are full'
      },
      {
        pass: beforeDeadline,
        text: beforeDeadline
          ? `Deadline: ${CES.common.formatDate(evt.deadline)}`
          : `Deadline passed on ${CES.common.formatDate(evt.deadline)}`
      },
      {
        pass: deptEligible,
        text: deptEligible
          ? `Open to your department (${session.department})`
          : `Restricted to: ${depts.join(', ')}`
      },
      {
        pass: notAlreadyRegistered,
        text: notAlreadyRegistered
          ? 'No duplicate registration found'
          : `Already registered (ID: ${existingReg.regId})`
      }
    ];

    let ctaHtml = '';
    if (existingReg) {
      ctaHtml = `
        <a href="confirmation.html?regId=${encodeURIComponent(
          existingReg.regId
        )}" class="btn btn-success btn-lg btn-block">
          View Your Registration Pass →
        </a>
      `;
    } else if (canRegister) {
      ctaHtml = `
        <a href="register.html?eventId=${encodeURIComponent(
          evt.id
        )}" class="btn btn-primary btn-lg btn-block">
          Register Now →
        </a>
      `;
    } else {
      ctaHtml = `
        <button type="button" class="btn btn-secondary btn-lg btn-block" disabled>
          Registration Unavailable
        </button>
      `;
    }

    rootEl.innerHTML = `
      <div class="split-layout">
        <!-- Left Main Column -->
        <div>
          <div class="detail-hero-poster">
            <img src="${CES.common.escapeHtml(poster)}" alt="${CES.common.escapeHtml(evt.title)}"
                 onerror="this.onerror=null;this.src='${fallback}'" />
          </div>

          <div class="card">
            <div class="card-body">
              <div style="display:flex; flex-wrap:wrap; gap:0.5rem; margin-bottom:0.85rem;">
                <span class="badge badge-primary">${CES.common.escapeHtml(evt.category)}</span>
                <span class="badge badge-info">${
                  evt.participationType === 'group'
                    ? `Team (${evt.minTeamSize}–${evt.maxTeamSize} members)`
                    : 'Solo Participation'
                }</span>
                <span class="badge ${evt.isPaid ? 'badge-warning' : 'badge-success'}">
                  ${CES.common.escapeHtml(feeDisplay)}
                </span>
                <span class="badge ${isStatusOpen ? 'badge-success' : 'badge-danger'}">
                  ${isStatusOpen ? 'Open' : 'Closed'}
                </span>
              </div>

              <h1>${CES.common.escapeHtml(evt.title)}</h1>
              <p class="text-sm text-muted mb-4">Organized by <strong>${CES.common.escapeHtml(
                evt.organizer
              )}</strong></p>

              <p style="font-size:0.98rem; line-height:1.7;">${CES.common.escapeHtml(evt.description)}</p>

              <div class="info-grid">
                <div class="info-box">
                  <div class="info-box-label">Event Date &amp; Time</div>
                  <div class="info-box-value">${CES.common.escapeHtml(
                    CES.common.formatDate(evt.date)
                  )} at ${CES.common.escapeHtml(CES.common.formatTime(evt.time))}</div>
                </div>
                <div class="info-box">
                  <div class="info-box-label">Venue</div>
                  <div class="info-box-value">${CES.common.escapeHtml(evt.venue)}</div>
                </div>
                <div class="info-box">
                  <div class="info-box-label">Registration Deadline</div>
                  <div class="info-box-value">${CES.common.escapeHtml(
                    CES.common.formatDate(evt.deadline)
                  )}</div>
                </div>
                <div class="info-box">
                  <div class="info-box-label">Eligible Departments</div>
                  <div class="info-box-value">${CES.common.escapeHtml(depts.join(', '))}</div>
                </div>
                ${
                  Array.isArray(evt.assignedCoordinators) && evt.assignedCoordinators.length
                    ? `<div class="info-box" style="grid-column:1 / -1;">
                        <div class="info-box-label">Assigned Event Coordinator(s)</div>
                        <div class="info-box-value">${evt.assignedCoordinators
                          .map((c) => CES.common.escapeHtml(c.name + (c.department ? ` (${c.department})` : '')))
                          .join(' • ')}</div>
                      </div>`
                    : ''
                }
              </div>

              ${
                evt.rules && evt.rules.length
                  ? `
                    <h3 class="mt-4 mb-2">Rules &amp; Guidelines</h3>
                    <ul style="display:flex; flex-direction:column; gap:8px; color:var(--text-secondary);">
                      ${evt.rules
                        .map((rule) => `<li style="display:flex; gap:10px; align-items:flex-start;"><span class="star-glyph" style="font-size:0.85em;" aria-hidden="true">✦</span><span>${CES.common.escapeHtml(rule)}</span></li>`)
                        .join('')}
                    </ul>
                  `
                  : ''
              }
            </div>
          </div>
        </div>

        <!-- Right Eligibility & Register Sidebar -->
        <aside class="sticky-preview">
          <div class="card">
            <div class="card-header">
              <h3 class="card-title">Eligibility &amp; Spot Check</h3>
            </div>
            <div class="card-body">
              <div class="capacity-wrap mb-4">
                <div class="capacity-label">
                  <span>${evt.registeredCount} of ${evt.capacity} filled</span>
                  <span>${seatsLeft} left</span>
                </div>
                <div class="progress-track">
                  <div class="progress-fill ${!hasCapacity ? 'full' : ''}"
                       style="width:${Math.min(100, Math.round((evt.registeredCount / evt.capacity) * 100))}%"></div>
                </div>
              </div>

              <div class="eligibility-list mb-6">
                ${checks
                  .map(
                    (c) => `
                  <div class="eligibility-item">
                    <span class="eligibility-dot ${c.pass ? 'pass' : 'fail'}">${c.pass ? '✓' : '✕'}</span>
                    <span>${CES.common.escapeHtml(c.text)}</span>
                  </div>
                `
                  )
                  .join('')}
              </div>

              <div style="border-top:1px solid var(--glass-border); padding-top:1rem; margin-bottom:1rem;">
                <div class="text-xs text-muted" style="text-transform:uppercase; font-weight:700;">Registration Fee</div>
                <div style="font-size:1.45rem; font-weight:800; font-family:var(--font-display); color:var(--text-primary);">
                  ${CES.common.escapeHtml(feeDisplay)}
                </div>
              </div>

              ${ctaHtml}

              <a href="events.html" class="btn btn-ghost btn-block mt-2">← Back to All Events</a>
            </div>
          </div>
        </aside>
      </div>
      `;
    }

    await loadDetail();
  });
})();
