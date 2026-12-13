/* ==========================================================================
   coordinator.js — Participant Table, Check-in Toggles & CSV Export
   ========================================================================== */
(function () {
  'use strict';

  function csvCell(val) {
    let str = String(val ?? '').replace(/\r?\n/g, ' ');
    // Prevent Excel formula / #NAME? errors on leading =, +, -, @ (keep pure negative numbers intact)
    if (/^[=+\t\r@]/.test(str) || (/^-/.test(str) && !/^-\d+(\.\d+)?$/.test(str))) {
      str = `'${str}`;
    }
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function downloadCsvFile(filename, csvText) {
    const csvWithBom = '\uFEFF' + csvText;
    const blob = new Blob([csvWithBom], { type: 'text/csv;charset=utf-8;' });

    if (window.navigator && typeof window.navigator.msSaveOrOpenBlob === 'function') {
      window.navigator.msSaveOrOpenBlob(blob, filename);
      return;
    }

    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', filename);
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      setTimeout(() => {
        if (link.parentNode) link.parentNode.removeChild(link);
      }, 150);
      // Defer revoking blob URL so Chrome/Edge/Safari finish reading it before cleanup
      setTimeout(() => {
        try {
          URL.revokeObjectURL(url);
        } catch {
          /* ignore */
        }
      }, 15000);
      return;
    }

    const fallbackLink = document.createElement('a');
    fallbackLink.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(csvWithBom);
    fallbackLink.setAttribute('download', filename);
    fallbackLink.style.display = 'none';
    document.body.appendChild(fallbackLink);
    fallbackLink.click();
    setTimeout(() => {
      if (fallbackLink.parentNode) fallbackLink.parentNode.removeChild(fallbackLink);
    }, 150);
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const session = CES.common.requireAuth(['coordinator', 'admin']);
    if (!session) return;

    CES.common.renderNavbar('coordinator-dashboard');
    CES.common.renderFooter();

    const statsGrid = document.getElementById('coord-stats-grid');
    const assignedBanner = document.getElementById('coord-assigned-banner');
    const eventFilter = document.getElementById('coord-event-filter');
    const searchInput = document.getElementById('coord-search');
    const paymentFilter = document.getElementById('coord-payment-filter');
    const checkinFilter = document.getElementById('coord-checkin-filter');
    const tableWrap = document.getElementById('coord-table-wrap');
    const exportBtn = document.getElementById('export-csv-btn');

    let currentRows = [];

    function handleCsvExport() {
      if (!currentRows.length) {
        CES.common.showToast('No participant registrations available to export.', 'warning');
        return;
      }

      const headers = [
        'Registration ID',
        'Event Title',
        'Mode',
        'Team Name',
        'Leader Name',
        'Leader Roll No',
        'Department',
        'Leader Email',
        'Leader Phone',
        'Member Count',
        'All Members',
        'Amount (INR)',
        'Payment Status',
        'Payment Method',
        'Transaction / UTR ID',
        'Checked In',
        'Registered At'
      ];

      const lines = [headers.map(csvCell).join(',')];

      currentRows.forEach((r) => {
        const memberSummary = (r.members || [])
          .map((m) => `${m.name || ''} (${m.rollNo || ''})`)
          .join('; ');
        const row = [
          r.regId || '',
          r.eventTitle || '',
          r.participationType || 'solo',
          r.teamName || 'N/A',
          r.leaderName || '',
          r.leaderRollNo || '',
          r.department || '',
          r.leaderEmail || '',
          r.leaderPhone || '',
          (r.members || []).length,
          memberSummary,
          r.amountPaid || 0,
          r.paymentStatus || '',
          r.paymentMethod || '',
          r.transactionRef || '',
          r.checkedIn ? 'Yes' : 'No',
          r.registeredAt || ''
        ];
        lines.push(row.map(csvCell).join(','));
      });

      const filename = `eventverse-participants-${new Date().toISOString().slice(0, 10)}.csv`;
      downloadCsvFile(filename, lines.join('\r\n'));
      CES.common.showToast(`Exported ${currentRows.length} registrations to CSV.`, 'success');
    }

    if (exportBtn) {
      exportBtn.addEventListener('click', handleCsvExport);
    }

    // Populate event dropdown scoped to coordinator's assigned events (admins see all)
    const allEvents = await CES.api.getEvents();
    const visibleEvents =
      session.role === 'admin'
        ? allEvents
        : allEvents.filter(
            (evt) =>
              (Array.isArray(evt.coordinatorIds) && evt.coordinatorIds.includes(session.id)) ||
              (session.assignedEventId && session.assignedEventId !== 'all' && session.assignedEventId === evt.id)
          );

    if (session.role === 'coordinator') {
      if (assignedBanner) {
        assignedBanner.classList.remove('hidden');
        if (visibleEvents.length) {
          assignedBanner.innerHTML = `
            <div>
              <strong><span class="star-glyph" aria-hidden="true">✦</span> Assigned Events (${visibleEvents.length}):</strong>
              <span class="text-secondary">${visibleEvents.map((e) => CES.common.escapeHtml(e.title)).join(' · ')}</span>
            </div>
          `;
        } else {
          assignedBanner.className = 'alert alert-warning mb-4';
          assignedBanner.innerHTML = `
            <div>
              <strong><span class="star-glyph" aria-hidden="true">✦</span> No events assigned to you yet.</strong>
              <span class="text-secondary">Ask an Administrator to assign you as a Coordinator while creating or editing an event.</span>
            </div>
          `;
        }
      }
      if (visibleEvents.length === 1) {
        eventFilter.innerHTML = '';
      } else {
        eventFilter.innerHTML = '<option value="all">All My Assigned Events</option>';
      }
    }

    visibleEvents.forEach((evt) => {
      const opt = document.createElement('option');
      opt.value = evt.id;
      opt.textContent = evt.title;
      eventFilter.appendChild(opt);
    });

    if (session.role === 'coordinator' && visibleEvents.length === 0) {
      renderStats([]);
      tableWrap.innerHTML = `
        <div class="empty-state" style="border:none;">
          <h3>No Assigned Events Yet <span class="star-glyph" aria-hidden="true">✦</span></h3>
          <p>You can only view participants, verify payment receipts, and check in students for events assigned to you by an Admin.</p>
        </div>
      `;
      return;
    }

    function renderStats(regs) {
      const entries = regs.length;
      const headcount = regs.reduce((sum, r) => sum + (r.members ? r.members.length : 1), 0);
      const checkedInCount = regs.filter((r) => r.checkedIn).length;
      const pendingCount = regs.filter((r) => r.paymentStatus === 'pending').length;

      statsGrid.innerHTML = `
        <div class="stat-card">
          <div>
            <div class="stat-label">Matching Entries</div>
            <div class="stat-value">${entries}</div>
            <div class="stat-sub">Solo + Team registrations</div>
          </div>
          <div class="stat-icon magenta">✦</div>
        </div>
        <div class="stat-card">
          <div>
            <div class="stat-label">Total Participants</div>
            <div class="stat-value">${headcount}</div>
            <div class="stat-sub">Including team members</div>
          </div>
          <div class="stat-icon violet">👥</div>
        </div>
        <div class="stat-card">
          <div>
            <div class="stat-label">Checked In</div>
            <div class="stat-value">${checkedInCount}</div>
            <div class="stat-sub">${entries ? Math.round((checkedInCount / entries) * 100) : 0}% attendance</div>
          </div>
          <div class="stat-icon lime">✓</div>
        </div>
        <div class="stat-card">
          <div>
            <div class="stat-label">Pending Payments</div>
            <div class="stat-value">${pendingCount}</div>
            <div class="stat-sub">Pay at venue desk</div>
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
      try {
        currentRows = await CES.api.getRegistrations({
          eventId: eventFilter.value,
          search: searchInput.value,
          paymentStatus: paymentFilter.value,
          checkedIn: checkinFilter.value
        });
      } catch (err) {
        tableWrap.innerHTML = `
          <div style="padding:2.5rem; text-align:center;">
            <p class="text-danger">${CES.common.escapeHtml(err.message || 'Failed to load registrations.')}</p>
            <button type="button" class="btn btn-primary btn-sm mt-2" id="coord-retry-btn">Retry</button>
          </div>
        `;
        const retryBtn = document.getElementById('coord-retry-btn');
        if (retryBtn) retryBtn.addEventListener('click', renderTable);
        return;
      }

      renderStats(currentRows);

      if (!currentRows.length) {
        tableWrap.innerHTML = `
          <div style="padding:2.5rem; text-align:center;">
            <p class="text-muted"><span class="star-glyph">✦</span> No participant registrations found.</p>
          </div>
        `;
        return;
      }

      tableWrap.innerHTML = `
        <table class="table">
          <thead>
            <tr>
              <th>Reg ID</th>
              <th>Event</th>
              <th>Team / Participant</th>
              <th>Contact</th>
              <th>Payment</th>
              <th>Check-in</th>
              <th style="text-align:right;">Actions</th>
            </tr>
          </thead>
          <tbody>
            ${currentRows
              .map((reg) => {
                const memberCount = (reg.members || []).length;
                const payBadge =
                  reg.paymentStatus === 'paid'
                    ? `<span class="badge badge-success">Paid (${CES.common.formatCurrency(reg.amountPaid)})</span>`
                    : reg.paymentStatus === 'free'
                    ? '<span class="badge badge-info">Free</span>'
                    : `<span class="badge badge-warning">Pending (${CES.common.formatCurrency(reg.amountPaid)})</span>`;

                return `
                  <tr>
                    <td>
                      <span class="font-mono font-semibold">${CES.common.escapeHtml(reg.regId)}</span>
                      <div class="text-xs text-muted">${CES.common.escapeHtml(
                        CES.common.formatDate(reg.registeredAt.slice(0, 10))
                      )}</div>
                    </td>
                    <td>
                      <div class="font-semibold text-sm">${CES.common.escapeHtml(reg.eventTitle)}</div>
                      <span class="badge badge-neutral">${
                        reg.participationType === 'group' ? `Team (${memberCount})` : 'Solo'
                      }</span>
                    </td>
                    <td>
                      <div class="font-semibold">${
                        reg.participationType === 'group'
                          ? CES.common.escapeHtml(reg.teamName)
                          : CES.common.escapeHtml(reg.leaderName)
                      }</div>
                      <div class="text-xs text-muted">
                        ${
                          reg.participationType === 'group'
                            ? `Leader: ${CES.common.escapeHtml(reg.leaderName)} • `
                            : ''
                        }${CES.common.escapeHtml(reg.leaderRollNo)} (${CES.common.escapeHtml(reg.department)})
                      </div>
                    </td>
                    <td>
                      <div class="text-sm">${CES.common.escapeHtml(reg.leaderEmail)}</div>
                      <div class="text-xs text-muted">${CES.common.escapeHtml(reg.leaderPhone)}</div>
                    </td>
                    <td>
                      ${payBadge}
                      ${
                        reg.paymentStatus === 'pending'
                          ? `<div class="mt-1"><button type="button" class="btn btn-ghost btn-sm" data-mark-paid="${CES.common.escapeHtml(
                              reg.regId
                            )}" style="padding:2px 6px; font-size:0.74rem; color:var(--primary);">Mark Paid</button></div>`
                          : ''
                      }
                    </td>
                    <td>
                      <button type="button"
                              class="btn btn-sm ${reg.checkedIn ? 'btn-success' : 'btn-secondary'}"
                              data-toggle-checkin="${CES.common.escapeHtml(reg.regId)}">
                        ${reg.checkedIn ? 'Checked In ✓' : 'Check In'}
                      </button>
                    </td>
                    <td style="text-align:right;">
                      <div style="display:flex; gap:6px; justify-content:flex-end; flex-wrap:wrap;">
                        ${
                          reg.paymentProofUrl
                            ? `<button type="button" class="btn btn-secondary btn-sm" data-view-receipt="${CES.common.escapeHtml(
                                reg.regId
                              )}">Receipt</button>`
                            : ''
                        }
                        <button type="button" class="btn btn-ghost btn-sm" data-view-members="${CES.common.escapeHtml(
                          reg.regId
                        )}">
                          Roster (${memberCount})
                        </button>
                      </div>
                    </td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      `;

      tableWrap.querySelectorAll('[data-toggle-checkin]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const updated = await CES.api.toggleCheckIn(btn.dataset.toggleCheckin);
          CES.common.showToast(
            `${updated.regId} ${updated.checkedIn ? 'checked in' : 'check-in reverted'}.`,
            updated.checkedIn ? 'success' : 'info'
          );
          await renderTable();
        });
      });

      tableWrap.querySelectorAll('[data-mark-paid]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const updated = await CES.api.markPaymentPaid(btn.dataset.markPaid);
          CES.common.showToast(`Payment confirmed for ${updated.regId}.`, 'success');
          await renderTable();
        });
      });

      tableWrap.querySelectorAll('[data-view-receipt]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const reg = currentRows.find((r) => r.regId === btn.dataset.viewReceipt);
          if (!reg || !reg.paymentProofUrl) return;
          CES.common.showInfoModal({
            title: `Payment Receipt · ${reg.regId}`,
            bodyHtml: `
              <p class="text-sm text-secondary mb-3">
                <strong>Participant:</strong> ${CES.common.escapeHtml(reg.leaderName)} (${CES.common.escapeHtml(reg.leaderRollNo)})<br/>
                <strong>Transaction / UTR ID:</strong> <span class="font-mono">${CES.common.escapeHtml(reg.transactionRef)}</span><br/>
                <strong>Amount Paid:</strong> ${CES.common.formatCurrency(reg.amountPaid)}
              </p>
              <img src="${CES.common.escapeHtml(reg.paymentProofUrl)}" alt="Payment Proof Screenshot"
                   style="width:100%; max-height:420px; object-fit:contain; border-radius:12px; border:1px solid var(--glass-border);" />
            `
          });
        });
      });

      tableWrap.querySelectorAll('[data-view-members]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const reg = currentRows.find((r) => r.regId === btn.dataset.viewMembers);
          if (!reg) return;
          const rowsHtml = (reg.members || [])
            .map(
              (m, i) => `
              <tr>
                <td>${i + 1}</td>
                <td><strong>${CES.common.escapeHtml(m.name)}</strong></td>
                <td class="font-mono">${CES.common.escapeHtml(m.rollNo)}</td>
                <td>${CES.common.escapeHtml(m.department)}</td>
                <td>${CES.common.escapeHtml(m.phone)}</td>
              </tr>
            `
            )
            .join('');

          CES.common.showInfoModal({
            title: `${reg.regId} — ${reg.teamName ? `Team ${reg.teamName}` : reg.leaderName}`,
            bodyHtml: `
              <p class="text-sm text-muted mb-4">${CES.common.escapeHtml(reg.eventTitle)}</p>
              <div class="table-wrap">
                <table class="table">
                  <thead><tr><th>#</th><th>Name</th><th>Roll No</th><th>Dept</th><th>Phone</th></tr></thead>
                  <tbody>${rowsHtml}</tbody>
                </table>
              </div>
            `
          });
        });
      });
    }

    eventFilter.addEventListener('change', renderTable);
    searchInput.addEventListener('input', renderTable);
    paymentFilter.addEventListener('change', renderTable);
    checkinFilter.addEventListener('change', renderTable);

    await renderTable();
  });
})();
