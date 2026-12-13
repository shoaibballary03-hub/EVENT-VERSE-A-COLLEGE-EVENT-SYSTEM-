/* ==========================================================================
   confirmation.js — Confirmation Pass & Deterministic Visual QR Code
   ========================================================================== */
(function () {
  'use strict';

  function buildQrSvg(seedText) {
    // Deterministic 9x9 visual pass pattern with finder corners
    const size = 9;
    let hash = 2166136261;
    for (let i = 0; i < seedText.length; i++) {
      hash ^= seedText.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }

    let rects = '';
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const isCorner =
          (x < 3 && y < 3) || (x >= size - 3 && y < 3) || (x < 3 && y >= size - 3);
        let filled = false;
        if (isCorner) {
          const cx = x >= size - 3 ? x - (size - 3) : x;
          const cy = y >= size - 3 ? y - (size - 3) : y;
          filled = cx === 0 || cx === 2 || cy === 0 || cy === 2 || (cx === 1 && cy === 1);
        } else {
          hash ^= x * 31 + y * 17;
          hash = Math.imul(hash, 16777619);
          filled = (hash >>> 0) % 2 === 0;
        }
        if (filled) {
          rects += `<rect x="${x * 10 + 5}" y="${y * 10 + 5}" width="8" height="8" rx="1.5" fill="#F4EEFF"/>`;
        }
      }
    }
    return `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-label="Entry Pass QR">${rects}</svg>`;
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const session = CES.common.requireAuth(['student', 'admin', 'coordinator']);
    if (!session) return;

    CES.common.renderNavbar('events');
    CES.common.renderFooter();

    const rootEl = document.getElementById('confirmation-root');
    const regId = CES.common.getQueryParam('regId');
    const reg = regId ? await CES.api.getRegistrationById(regId) : null;

    if (!reg) {
      rootEl.innerHTML = `
        <div class="empty-state">
          <img src="../../assets/images/empty-state.svg" alt="Registration not found" />
          <h3>Registration Pass Not Found</h3>
          <p>We could not find a registration matching ID "${CES.common.escapeHtml(regId || 'N/A')}".</p>
          <a href="${CES.common.getRoleHome(session.role)}" class="btn btn-primary">Return to Portal</a>
        </div>
      `;
      return;
    }

    const evt = await CES.api.getEventById(reg.eventId);

    const paymentBadge =
      reg.paymentStatus === 'paid'
        ? '<span class="badge badge-success">Payment Confirmed</span>'
        : reg.paymentStatus === 'free'
        ? '<span class="badge badge-info">Free Event Pass</span>'
        : '<span class="badge badge-warning">Pending — Pay at Venue</span>';

    const membersRows = (reg.members || [])
      .map(
        (m, idx) => `
        <tr>
          <td>${idx + 1}</td>
          <td><strong>${CES.common.escapeHtml(m.name)}</strong>${
            idx === 0 && reg.participationType === 'group' ? ' <span class="badge badge-primary">Leader</span>' : ''
          }</td>
          <td class="font-mono">${CES.common.escapeHtml(m.rollNo)}</td>
          <td>${CES.common.escapeHtml(m.department)}</td>
          <td>${CES.common.escapeHtml(m.email)}</td>
        </tr>
      `
      )
      .join('');

    rootEl.innerHTML = `
      <div class="pass-card">
        <div class="pass-banner">
          <div>
            <div class="badge badge-dark" style="margin-bottom:8px;">
              ✦ Registration Confirmed
            </div>
            <h1>${CES.common.escapeHtml(reg.eventTitle)}</h1>
            <p>${
              evt
                ? `${CES.common.formatDate(evt.date)} • ${CES.common.formatTime(evt.time)} • ${CES.common.escapeHtml(
                    evt.venue
                  )}`
                : 'Event Verse ✦ Official Event Pass'
            }</p>
          </div>
          <div class="pass-id-box">
            <div class="pass-id-label">Registration ID</div>
            <div class="pass-id-code">${CES.common.escapeHtml(reg.regId)}</div>
          </div>
        </div>

        <div class="pass-body">
          <div class="pass-qr-row">
            <div class="qr-box">${buildQrSvg(reg.regId)}</div>
            <div style="flex:1; min-width:220px;">
              <div style="display:flex; flex-wrap:wrap; gap:0.5rem; align-items:center; margin-bottom:0.55rem;">
                ${paymentBadge}
                <span class="badge badge-neutral">${
                  reg.participationType === 'group'
                    ? `Team: ${CES.common.escapeHtml(reg.teamName)}`
                    : 'Solo Entry'
                }</span>
              </div>
              <div class="text-sm text-secondary">
                <div><strong>Registered By:</strong> ${CES.common.escapeHtml(reg.leaderName)} (${CES.common.escapeHtml(
      reg.leaderRollNo
    )})</div>
                <div><strong>Amount:</strong> ${
                  reg.amountPaid > 0 ? CES.common.formatCurrency(reg.amountPaid) : 'Free'
                } • <strong>Method:</strong> ${CES.common.escapeHtml(reg.paymentMethod)}</div>
                <div><strong>Reference:</strong> <span class="font-mono">${CES.common.escapeHtml(
                  reg.transactionRef
                )}</span></div>
                <div><strong>Issued On:</strong> ${CES.common.escapeHtml(
                  CES.common.formatDateTime(reg.registeredAt)
                )}</div>
                ${
                  reg.paymentProofUrl
                    ? `<div class="mt-2"><button type="button" class="btn btn-secondary btn-sm no-print" id="view-receipt-btn">View Payment Receipt Screenshot</button></div>`
                    : ''
                }
              </div>
            </div>
          </div>

          <h3 class="mb-2">Registered Participant${reg.members.length > 1 ? 's' : ''} (${reg.members.length})</h3>
          <div class="table-wrap mb-6">
            <table class="table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Name</th>
                  <th>Roll No</th>
                  <th>Dept</th>
                  <th>Email</th>
                </tr>
              </thead>
              <tbody>${membersRows}</tbody>
            </table>
          </div>

          <div class="no-print" style="display:flex; flex-wrap:wrap; justify-content:space-between; gap:0.75rem;">
            <a href="events.html" class="btn btn-secondary">← Browse More Events</a>
            <div style="display:flex; gap:0.65rem;">
              <button type="button" class="btn btn-secondary" id="copy-regid-btn">Copy Reg ID</button>
              <button type="button" class="btn btn-primary" id="print-pass-btn">Print / Save Pass</button>
            </div>
          </div>
        </div>
      </div>
    `;

    const viewReceiptBtn = document.getElementById('view-receipt-btn');
    if (viewReceiptBtn && reg.paymentProofUrl) {
      viewReceiptBtn.addEventListener('click', () => {
        CES.common.showInfoModal({
          title: `Payment Receipt · ${reg.regId}`,
          bodyHtml: `
            <p class="text-sm text-secondary mb-3">
              <strong>Transaction / UTR ID:</strong> <span class="font-mono">${CES.common.escapeHtml(reg.transactionRef)}</span><br/>
              <strong>Amount Paid:</strong> ${CES.common.formatCurrency(reg.amountPaid)}
            </p>
            <img src="${CES.common.escapeHtml(reg.paymentProofUrl)}" alt="Payment Receipt"
                 style="width:100%; max-height:420px; object-fit:contain; border-radius:12px; border:1px solid var(--glass-border);" />
          `
        });
      });
    }

    document.getElementById('print-pass-btn').addEventListener('click', () => window.print());
    document.getElementById('copy-regid-btn').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(reg.regId);
        CES.common.showToast(`Copied ${reg.regId} to clipboard.`, 'success');
      } catch {
        CES.common.showToast(`Registration ID: ${reg.regId}`, 'info');
      }
    });
  });
})();
