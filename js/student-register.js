/* ==========================================================================
   student-register.js — Solo / Group Registration + QR Scanner & Proof Validation
   ========================================================================== */
(function () {
  'use strict';

  function processPaymentScreenshot(file) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type || !file.type.startsWith('image/')) {
        reject(new Error('Please upload a valid image screenshot (PNG, JPG, WebP).'));
        return;
      }
      if (file.size < 1024) {
        reject(new Error('Uploaded file is too small to be a valid payment screenshot.'));
        return;
      }

      const rawReader = new FileReader();
      rawReader.onerror = () => reject(new Error('Unable to read uploaded screenshot.'));
      rawReader.onload = () => {
        const rawDataUrl = rawReader.result;
        const rawProofHash = CES.common.sha256Hex(rawDataUrl);

        const img = new Image();
        img.onerror = () => reject(new Error('The selected file is not a valid readable image.'));
        img.onload = () => {
          if (img.width < 80 || img.height < 80) {
            reject(new Error('Image resolution is too small (minimum 80×80px) for a payment receipt.'));
            return;
          }
          const scale = Math.min(1, 900 / Math.max(img.width, img.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

          const compressedUrl = canvas.toDataURL('image/jpeg', 0.82);
          const paymentProofHash = CES.common.sha256Hex(compressedUrl);
          const perceptualHash = CES.common.computeImageDHash(img);

          resolve({
            paymentProofUrl: compressedUrl,
            paymentProofHash,
            rawProofHash,
            perceptualHash
          });
        };
        img.src = rawDataUrl;
      };
      rawReader.readAsDataURL(file);
    });
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const session = CES.common.requireAuth(['student']);
    if (!session) return;

    CES.common.renderNavbar('events');
    CES.common.renderFooter();

    const rootEl = document.getElementById('register-root');
    const crumbEventLink = document.getElementById('crumb-event-link');
    const pageTitle = document.getElementById('reg-page-title');
    const pageSubtitle = document.getElementById('reg-page-subtitle');

    const eventId = CES.common.getQueryParam('eventId');
    const evt = eventId ? await CES.api.getEventById(eventId) : null;

    if (!evt) {
      rootEl.innerHTML = `
        <div class="empty-state">
          <img src="../../assets/images/empty-state.svg" alt="Event not found" />
          <h3>Event not found <span class="star-glyph" aria-hidden="true">✦</span></h3>
          <p>Please choose a valid event before registering.</p>
          <a href="events.html" class="btn btn-primary">Browse Events</a>
        </div>
      `;
      return;
    }

    crumbEventLink.textContent = evt.title;
    crumbEventLink.href = `event-detail.html?eventId=${encodeURIComponent(evt.id)}`;
    pageTitle.textContent = `Register: ${evt.title}`;
    pageSubtitle.textContent =
      evt.participationType === 'group'
        ? `Team registration (${evt.minTeamSize}–${evt.maxTeamSize} members) • ${CES.common.formatDate(evt.date)}`
        : `Solo registration • ${CES.common.formatDate(evt.date)}`;

    const existingRegs = await CES.api.getStudentRegistrations(session.email, session.rollNo);
    const duplicate = existingRegs.find((r) => r.eventId === evt.id);

    if (duplicate) {
      rootEl.innerHTML = `
        <div class="alert alert-info">
          <div>
            <strong>Already Registered!</strong> You have an active pass (${CES.common.escapeHtml(
              duplicate.regId
            )}) for this event.
            <div class="mt-3">
              <a href="confirmation.html?regId=${encodeURIComponent(duplicate.regId)}" class="btn btn-primary btn-sm">
                View Registration Pass →
              </a>
            </div>
          </div>
        </div>
      `;
      return;
    }

    if (evt.status !== 'open' || evt.registeredCount >= evt.capacity) {
      rootEl.innerHTML = `
        <div class="alert alert-danger">
          <div>
            <strong>Registration Closed:</strong> This event is currently not accepting new registrations.
            <div class="mt-3">
              <a href="event-detail.html?eventId=${encodeURIComponent(evt.id)}" class="btn btn-secondary btn-sm">
                Back to Event Details
              </a>
            </div>
          </div>
        </div>
      `;
      return;
    }

    const isGroup = evt.participationType === 'group';
    const initialMemberCount = isGroup ? evt.minTeamSize : 1;

    const members = [];
    for (let i = 0; i < initialMemberCount; i++) {
      if (i === 0) {
        members.push({
          name: session.name || '',
          rollNo: session.rollNo || '',
          email: session.email || '',
          phone: session.phone || '',
          department: session.department || 'CSE'
        });
      } else {
        members.push({
          name: '',
          rollNo: '',
          email: '',
          phone: '',
          department: session.department || 'CSE'
        });
      }
    }

    let paymentProofState = {
      paymentProofUrl: '',
      paymentProofHash: '',
      rawProofHash: '',
      perceptualHash: '',
      validated: false,
      error: ''
    };

    function getCurrentTotal() {
      if (!evt.isPaid) return 0;
      return isGroup && evt.feeType === 'per_person' ? evt.fee * members.length : evt.fee;
    }

    rootEl.innerHTML = `
      <form id="registration-form" class="split-layout" novalidate>
        <!-- Left Form Sections -->
        <div>
          ${
            isGroup
              ? `
            <div class="card mb-4">
              <div class="card-header">
                <h3 class="card-title">Team Identity</h3>
                <span class="badge badge-primary">${evt.minTeamSize}–${evt.maxTeamSize} Members</span>
              </div>
              <div class="card-body">
                <div class="form-row">
                  <div class="form-group">
                    <label class="form-label" for="team-name">Team Name <span class="required">*</span></label>
                    <input type="text" id="team-name" class="form-control" placeholder="e.g., CodeCrafters" required />
                  </div>
                  <div class="form-group">
                    <label class="form-label" for="leader-year">Leader Academic Year</label>
                    <select id="leader-year" class="form-control">
                      <option value="1st Year" ${session.year === '1st Year' ? 'selected' : ''}>1st Year</option>
                      <option value="2nd Year" ${session.year === '2nd Year' ? 'selected' : ''}>2nd Year</option>
                      <option value="3rd Year" ${session.year === '3rd Year' ? 'selected' : ''}>3rd Year</option>
                      <option value="4th Year" ${session.year === '4th Year' ? 'selected' : ''}>4th Year</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>
          `
              : ''
          }

          <div class="card mb-4">
            <div class="card-header">
              <div>
                <h3 class="card-title">${isGroup ? 'Team Members' : 'Participant Details'}</h3>
                <span class="text-xs text-muted" id="member-count-label"></span>
              </div>
              ${
                isGroup
                  ? `<button type="button" class="btn btn-secondary btn-sm" id="add-member-btn">+ Add Member</button>`
                  : ''
              }
            </div>
            <div class="card-body">
              <div id="members-container"></div>

              ${
                !isGroup
                  ? `
                <div class="form-group mt-2">
                  <label class="form-label" for="leader-year">Academic Year</label>
                  <select id="leader-year" class="form-control">
                    <option value="1st Year" ${session.year === '1st Year' ? 'selected' : ''}>1st Year</option>
                    <option value="2nd Year" ${session.year === '2nd Year' ? 'selected' : ''}>2nd Year</option>
                    <option value="3rd Year" ${session.year === '3rd Year' ? 'selected' : ''}>3rd Year</option>
                    <option value="4th Year" ${session.year === '4th Year' ? 'selected' : ''}>4th Year</option>
                  </select>
                </div>
              `
                  : ''
              }

              <div class="form-group" style="margin-bottom:0;">
                <label class="form-label" for="reg-notes">Special Notes / Requirements (Optional)</label>
                <input type="text" id="reg-notes" class="form-control" placeholder="Any requirements for organizers..." />
              </div>
            </div>
          </div>

          ${
            evt.isPaid
              ? `
            <div class="card mb-4">
              <div class="card-header">
                <h3 class="card-title">Scan &amp; Pay + Upload Payment Proof</h3>
                <span class="badge badge-warning">Verified QR Checkout</span>
              </div>
              <div class="card-body">
                ${
                  evt.paymentQrUrl
                    ? `
                  <div style="display:flex; flex-wrap:wrap; gap:20px; align-items:center; padding:16px; border-radius:var(--radius-md); background:rgba(14,10,20,0.65); border:1px solid var(--glass-border); margin-bottom:20px;">
                    <div style="background:#F4EEFF; padding:12px; border-radius:16px; flex-shrink:0;">
                      <img src="${CES.common.escapeHtml(evt.paymentQrUrl)}" alt="Event Payment QR Code"
                           style="width:190px; height:190px; object-fit:contain;" />
                    </div>
                    <div style="flex:1; min-width:210px;">
                      <span class="badge badge-primary mb-2">Step 1 · Scan QR to Pay</span>
                      <h4 style="margin-bottom:6px;">Pay <span id="qr-amount-badge">${CES.common.formatCurrency(
                        getCurrentTotal()
                      )}</span> using any UPI / Banking App</h4>
                      <p class="text-sm text-secondary mb-2">
                        Scan the QR code from your phone. After completing the payment, upload your payment confirmation screenshot below.
                      </p>
                      ${
                        evt.upiId
                          ? `<div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-top:8px;">
                              <code id="evt-upi-copy-val">${CES.common.escapeHtml(evt.upiId)}</code>
                              <button type="button" class="btn btn-secondary btn-sm" id="copy-upi-btn">Copy UPI ID</button>
                            </div>`
                          : ''
                      }
                      <div class="mt-2">
                        <a href="${CES.common.escapeHtml(evt.paymentQrUrl)}" download="${CES.common.escapeHtml(
                        evt.id
                      )}-payment-qr.png" class="btn btn-ghost btn-sm" style="padding-left:0;">
                          ⬇ Save QR Image (if paying on this phone)
                        </a>
                      </div>
                    </div>
                  </div>
                `
                    : `
                  <div class="alert alert-warning mb-4">
                    <span>No QR image was attached to this event. ${
                      evt.upiId ? `Pay to UPI ID <code>${CES.common.escapeHtml(evt.upiId)}</code> and upload your payment screenshot below.` : 'Please contact the organizer for payment QR details and upload your receipt below.'
                    }</span>
                  </div>
                `
                }

                <div class="form-group">
                  <label class="form-label" for="payment-utr-input">
                    Step 2 · Transaction / UTR Reference ID <span class="required">*</span>
                  </label>
                  <input type="text" id="payment-utr-input" class="form-control font-mono"
                         placeholder="Enter 12-digit UPI Ref / UTR / Transaction ID" autocomplete="off" required />
                  <div class="form-hint" id="utr-status-hint">Must be a unique, unused transaction ID from your receipt.</div>
                </div>

                <div class="form-group" style="margin-bottom:0;">
                  <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
                    <label class="form-label" style="margin:0;">
                      Step 3 · Upload Payment Screenshot <span class="required">*</span>
                    </label>
                    <button type="button" class="btn btn-ghost btn-sm hidden" id="clear-proof-btn">Remove Screenshot</button>
                  </div>
                  <div class="poster-dropzone" id="proof-dropzone">
                    <input type="file" id="payment-proof-input" accept="image/*" class="hidden" />
                    <div id="proof-empty">
                      <div class="font-semibold">Click or drop payment screenshot (PC or Mobile)</div>
                      <div class="text-xs text-muted mt-1">Validated automatically — duplicate or reused screenshots are rejected</div>
                    </div>
                    <div id="proof-preview-wrap" class="hidden" style="display:flex; flex-direction:column; align-items:center; gap:10px;">
                      <img id="proof-preview-img" alt="Payment Proof Preview"
                           style="max-height:220px; border-radius:12px; border:1px solid var(--glass-border);" />
                      <div id="proof-status-badge"></div>
                    </div>
                  </div>
                  <div id="proof-error-text" class="form-error" role="alert" aria-live="polite"></div>
                </div>
              </div>
            </div>
          `
              : ''
          }
        </div>

        <!-- Right Order Summary -->
        <aside class="sticky-preview">
          <div class="card">
            <div class="card-header">
              <h3 class="card-title">Registration Summary</h3>
            </div>
            <div class="card-body">
              <div style="margin-bottom:1rem; padding-bottom:0.85rem; border-bottom:1px solid var(--glass-border);">
                <div class="text-xs text-muted">${CES.common.escapeHtml(evt.category)}</div>
                <div style="font-weight:700; font-size:1.05rem;">${CES.common.escapeHtml(evt.title)}</div>
                <div class="text-sm text-secondary mt-1">
                  ${CES.common.escapeHtml(CES.common.formatDate(evt.date))} • ${CES.common.escapeHtml(evt.venue)}
                </div>
              </div>

              <div class="summary-row">
                <span>Participation Mode</span>
                <strong>${isGroup ? 'Team / Group' : 'Solo'}</strong>
              </div>
              <div class="summary-row">
                <span>Participants</span>
                <strong id="summary-participants">1</strong>
              </div>
              <div class="summary-row">
                <span>Fee Structure</span>
                <span>${
                  evt.isPaid
                    ? `${CES.common.formatCurrency(evt.fee)} (${
                        isGroup && evt.feeType === 'per_team' ? 'Flat per team' : 'Per person'
                      })`
                    : 'Free'
                }</span>
              </div>
              <div class="summary-row total">
                <span>Total Payable</span>
                <span id="summary-total">${evt.isPaid ? CES.common.formatCurrency(evt.fee) : 'Free'}</span>
              </div>

              <div class="form-group mt-4">
                <label style="display:flex; gap:0.55rem; align-items:flex-start; font-size:0.84rem; cursor:pointer;">
                  <input type="checkbox" id="agree-rules" style="margin-top:3px;" />
                  <span>I confirm all participant details and payment receipt are genuine and agree to the event rules.</span>
                </label>
              </div>

              <button type="submit" class="btn btn-primary btn-lg btn-block" id="submit-reg-btn">
                ${evt.isPaid ? 'Verify Proof & Register ✦' : 'Confirm Registration ✦'}
              </button>
              <a href="event-detail.html?eventId=${encodeURIComponent(
                evt.id
              )}" class="btn btn-ghost btn-block mt-2">Cancel</a>
            </div>
          </div>
        </aside>
      </form>
    `;

    const membersContainer = document.getElementById('members-container');
    const addMemberBtn = document.getElementById('add-member-btn');
    const memberCountLabel = document.getElementById('member-count-label');
    const summaryParticipants = document.getElementById('summary-participants');
    const summaryTotal = document.getElementById('summary-total');
    const qrAmountBadge = document.getElementById('qr-amount-badge');
    const form = document.getElementById('registration-form');
    const submitBtn = document.getElementById('submit-reg-btn');

    function syncInputsToState() {
      const cards = membersContainer.querySelectorAll('.member-card');
      cards.forEach((card, idx) => {
        if (!members[idx]) return;
        members[idx].name = card.querySelector('[data-field="name"]').value;
        members[idx].rollNo = card.querySelector('[data-field="rollNo"]').value;
        members[idx].email = card.querySelector('[data-field="email"]').value;
        members[idx].phone = card.querySelector('[data-field="phone"]').value;
        members[idx].department = card.querySelector('[data-field="department"]').value;
      });
    }

    function updateSummary() {
      const count = members.length;
      if (memberCountLabel) {
        memberCountLabel.textContent = isGroup
          ? `${count} of ${evt.maxTeamSize} members (min ${evt.minTeamSize} required)`
          : '1 participant';
      }
      if (addMemberBtn) {
        addMemberBtn.disabled = count >= evt.maxTeamSize;
      }
      summaryParticipants.textContent = String(count);

      if (!evt.isPaid) {
        summaryTotal.textContent = 'Free';
      } else {
        const total = getCurrentTotal();
        const formatted = CES.common.formatCurrency(total);
        summaryTotal.textContent = formatted;
        if (qrAmountBadge) qrAmountBadge.textContent = formatted;
      }
    }

    function renderMembers() {
      const depts = ['CSE', 'IT', 'ECE', 'EEE', 'ME', 'BBA', 'Design'];
      membersContainer.innerHTML = members
        .map((m, idx) => {
          const isLeader = idx === 0;
          const canRemove = isGroup && members.length > evt.minTeamSize && !isLeader;
          return `
            <div class="member-card" data-index="${idx}">
              <div class="member-card-header">
                <strong class="text-sm">${
                  isGroup ? (isLeader ? 'Member 1 (Team Leader)' : `Member ${idx + 1}`) : 'Student Info'
                }</strong>
                ${
                  canRemove
                    ? `<button type="button" class="btn btn-danger-outline btn-sm remove-member-btn" data-index="${idx}">Remove</button>`
                    : ''
                }
              </div>
              <div class="form-row">
                <div class="form-group">
                  <label class="form-label">Full Name <span class="required">*</span></label>
                  <input type="text" class="form-control" data-field="name" value="${CES.common.escapeHtml(
                    m.name
                  )}" placeholder="Full name" required />
                </div>
                <div class="form-group">
                  <label class="form-label">Roll No / Student ID <span class="required">*</span></label>
                  <input type="text" class="form-control" data-field="rollNo" value="${CES.common.escapeHtml(
                    m.rollNo
                  )}" placeholder="e.g., 24CS042" required />
                </div>
              </div>
              <div class="form-row-3">
                <div class="form-group" style="margin-bottom:0;">
                  <label class="form-label">Email <span class="required">*</span></label>
                  <input type="email" class="form-control" data-field="email" value="${CES.common.escapeHtml(
                    m.email
                  )}" placeholder="Email address" required />
                </div>
                <div class="form-group" style="margin-bottom:0;">
                  <label class="form-label">Phone (10 digits) <span class="required">*</span></label>
                  <input type="tel" class="form-control" data-field="phone" value="${CES.common.escapeHtml(
                    m.phone
                  )}" placeholder="10-digit phone" required />
                </div>
                <div class="form-group" style="margin-bottom:0;">
                  <label class="form-label">Department</label>
                  <select class="form-control" data-field="department">
                    ${depts
                      .map(
                        (d) =>
                          `<option value="${d}" ${m.department === d ? 'selected' : ''}>${d}</option>`
                      )
                      .join('')}
                  </select>
                </div>
              </div>
            </div>
          `;
        })
        .join('');

      membersContainer.querySelectorAll('.remove-member-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          syncInputsToState();
          const idx = Number(btn.dataset.index);
          members.splice(idx, 1);
          renderMembers();
          updateSummary();
        });
      });

      updateSummary();
    }

    if (addMemberBtn) {
      addMemberBtn.addEventListener('click', () => {
        syncInputsToState();
        if (members.length >= evt.maxTeamSize) return;
        members.push({
          name: '',
          rollNo: '',
          email: '',
          phone: '',
          department: session.department || 'CSE'
        });
        renderMembers();
      });
    }

    // Paid Event: Copy UPI, Upload Screenshot & Live Duplicate Validation
    let utrInput = null;
    if (evt.isPaid) {
      const copyUpiBtn = document.getElementById('copy-upi-btn');
      if (copyUpiBtn) {
        copyUpiBtn.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(evt.upiId);
            CES.common.showToast(`Copied UPI ID: ${evt.upiId}`, 'success');
          } catch {
            CES.common.showToast(`UPI ID: ${evt.upiId}`, 'info');
          }
        });
      }

      utrInput = document.getElementById('payment-utr-input');
      const utrHint = document.getElementById('utr-status-hint');
      const proofDropzone = document.getElementById('proof-dropzone');
      const proofInput = document.getElementById('payment-proof-input');
      const proofEmpty = document.getElementById('proof-empty');
      const proofPreviewWrap = document.getElementById('proof-preview-wrap');
      const proofPreviewImg = document.getElementById('proof-preview-img');
      const proofStatusBadge = document.getElementById('proof-status-badge');
      const proofErrorText = document.getElementById('proof-error-text');
      const clearProofBtn = document.getElementById('clear-proof-btn');

      function syncProofUI() {
        const hasProof = Boolean(paymentProofState.paymentProofUrl);
        proofEmpty.classList.toggle('hidden', hasProof);
        proofPreviewWrap.classList.toggle('hidden', !hasProof);
        clearProofBtn.classList.toggle('hidden', !hasProof);
        proofErrorText.textContent = paymentProofState.error || '';
        if (hasProof) {
          proofPreviewImg.src = paymentProofState.paymentProofUrl;
          proofStatusBadge.innerHTML = paymentProofState.error
            ? '<span class="badge badge-danger">✕ Invalid / Repeated Screenshot</span>'
            : paymentProofState.validated
            ? '<span class="badge badge-success">✓ Unique Payment Receipt Verified</span>'
            : '<span class="badge badge-info">Checking receipt...</span>';
        } else {
          proofPreviewImg.removeAttribute('src');
          proofStatusBadge.innerHTML = '';
        }
      }

      async function handleProofFile(file) {
        paymentProofState.error = '';
        paymentProofState.validated = false;
        try {
          const processed = await processPaymentScreenshot(file);
          paymentProofState = { ...processed, validated: false, error: '' };
          syncProofUI();

          // Check if student uploaded the Event's own QR code!
          if (
            evt.paymentQrHash &&
            (processed.paymentProofHash === evt.paymentQrHash ||
              processed.rawProofHash === evt.paymentQrHash ||
              (evt.paymentQrDHash &&
                CES.common.hammingDistanceHex(processed.perceptualHash, evt.paymentQrDHash) <= 4))
          ) {
            paymentProofState.error =
              'You uploaded the event payment QR code instead of your payment confirmation screenshot.';
            syncProofUI();
            CES.common.showToast(paymentProofState.error, 'error');
            return;
          }

          // Live check against existing registrations (no repeat allowed)
          const check = await CES.api.validatePaymentProof({
            eventId: evt.id,
            paymentProofHash: processed.paymentProofHash,
            rawProofHash: processed.rawProofHash,
            perceptualHash: processed.perceptualHash,
            transactionRef: utrInput.value.trim()
          });

          if (!check.valid) {
            paymentProofState.error = check.error;
            syncProofUI();
            CES.common.showToast(check.error, 'error');
            return;
          }

          paymentProofState.validated = true;
          syncProofUI();
          CES.common.showToast('Payment screenshot verified as unique ✦', 'success');
        } catch (err) {
          paymentProofState = {
            paymentProofUrl: '',
            paymentProofHash: '',
            rawProofHash: '',
            perceptualHash: '',
            validated: false,
            error: err.message || 'Invalid payment screenshot.'
          };
          syncProofUI();
          CES.common.showToast(paymentProofState.error, 'error');
        }
      }

      proofDropzone.addEventListener('click', () => proofInput.click());
      proofDropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        proofDropzone.classList.add('dragover');
      });
      proofDropzone.addEventListener('dragleave', () => proofDropzone.classList.remove('dragover'));
      proofDropzone.addEventListener('drop', async (e) => {
        e.preventDefault();
        proofDropzone.classList.remove('dragover');
        const file = e.dataTransfer.files && e.dataTransfer.files[0];
        if (file) await handleProofFile(file);
      });
      proofInput.addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        if (file) await handleProofFile(file);
      });

      clearProofBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        proofInput.value = '';
        paymentProofState = {
          paymentProofUrl: '',
          paymentProofHash: '',
          rawProofHash: '',
          perceptualHash: '',
          validated: false,
          error: ''
        };
        syncProofUI();
      });

      let utrTimer = null;
      utrInput.addEventListener('input', () => {
        utrInput.classList.remove('is-invalid');
        clearTimeout(utrTimer);
        const val = utrInput.value.trim();
        if (val.length < 6) {
          utrHint.textContent = 'Enter at least 6 alphanumeric characters from your payment receipt.';
          utrHint.style.color = '';
          return;
        }
        utrTimer = setTimeout(async () => {
          try {
            const check = await CES.api.validatePaymentProof({
              eventId: evt.id,
              transactionRef: val
            });
            if (!check.valid) {
              utrInput.classList.add('is-invalid');
              utrHint.textContent = check.error;
              utrHint.style.color = 'var(--accent-coral)';
            } else {
              utrHint.textContent = '✓ Transaction / UTR ID is unique.';
              utrHint.style.color = 'var(--accent-lime)';
            }
          } catch {
            /* validated again on submit */
          }
        }, 300);
      });
    }

    renderMembers();

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      syncInputsToState();

      form.querySelectorAll('.is-invalid').forEach((el) => el.classList.remove('is-invalid'));

      let teamName = '';
      if (isGroup) {
        const teamInput = document.getElementById('team-name');
        teamName = teamInput.value.trim();
        if (!teamName) {
          teamInput.classList.add('is-invalid');
          CES.common.showToast('Please enter a Team Name.', 'error');
          teamInput.focus();
          return;
        }
      }

      const seenRolls = new Set();
      const cards = membersContainer.querySelectorAll('.member-card');

      for (let i = 0; i < members.length; i++) {
        const m = members[i];
        const card = cards[i];
        const nameEl = card.querySelector('[data-field="name"]');
        const rollEl = card.querySelector('[data-field="rollNo"]');
        const emailEl = card.querySelector('[data-field="email"]');
        const phoneEl = card.querySelector('[data-field="phone"]');

        if (!m.name.trim()) {
          nameEl.classList.add('is-invalid');
          CES.common.showToast(`Please enter full name for Member ${i + 1}.`, 'error');
          nameEl.focus();
          return;
        }
        const rollNorm = m.rollNo.trim().toUpperCase();
        if (!rollNorm) {
          rollEl.classList.add('is-invalid');
          CES.common.showToast(`Please enter Roll No for Member ${i + 1}.`, 'error');
          rollEl.focus();
          return;
        }
        if (seenRolls.has(rollNorm)) {
          rollEl.classList.add('is-invalid');
          CES.common.showToast(`Duplicate Roll No "${rollNorm}" inside the team.`, 'error');
          rollEl.focus();
          return;
        }
        seenRolls.add(rollNorm);

        if (!m.email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m.email.trim())) {
          emailEl.classList.add('is-invalid');
          CES.common.showToast(`Enter a valid email for Member ${i + 1}.`, 'error');
          emailEl.focus();
          return;
        }
        const digits = m.phone.replace(/\D/g, '');
        if (digits.length < 10) {
          phoneEl.classList.add('is-invalid');
          CES.common.showToast(`Enter a valid 10-digit phone number for Member ${i + 1}.`, 'error');
          phoneEl.focus();
          return;
        }
        m.rollNo = rollNorm;
        m.email = m.email.trim().toLowerCase();
        m.phone = digits;
        m.name = m.name.trim();
      }

      let transactionRef = '';
      if (evt.isPaid) {
        transactionRef = utrInput ? utrInput.value.trim().toUpperCase() : '';
        if (!transactionRef || !/^[A-Z0-9_-]{6,40}$/i.test(transactionRef)) {
          if (utrInput) {
            utrInput.classList.add('is-invalid');
            utrInput.focus();
          }
          CES.common.showToast('Please enter a valid Transaction / UTR ID (at least 6 alphanumeric characters).', 'error');
          return;
        }

        if (!paymentProofState.paymentProofUrl || paymentProofState.error) {
          CES.common.showToast(
            paymentProofState.error || 'Please upload a valid, non-repeated payment screenshot.',
            'error'
          );
          return;
        }
      }

      const agreeEl = document.getElementById('agree-rules');
      if (!agreeEl.checked) {
        CES.common.showToast('Please agree to the event rules before submitting.', 'warning');
        return;
      }

      submitBtn.disabled = true;
      submitBtn.textContent = evt.isPaid ? 'Verifying Payment Proof...' : 'Submitting Registration...';

      try {
        const leader = members[0];
        const leaderYear = document.getElementById('leader-year').value;
        const notes = document.getElementById('reg-notes').value;

        const record = await CES.api.createRegistration({
          eventId: evt.id,
          teamName,
          leaderName: leader.name,
          leaderEmail: leader.email,
          leaderRollNo: leader.rollNo,
          leaderPhone: leader.phone,
          department: leader.department,
          year: leaderYear,
          members,
          paymentMethod: evt.isPaid ? 'QR Scanner' : 'Free Entry',
          transactionRef,
          paymentProofUrl: evt.isPaid ? paymentProofState.paymentProofUrl : '',
          paymentProofHash: evt.isPaid ? paymentProofState.paymentProofHash : '',
          rawProofHash: evt.isPaid ? paymentProofState.rawProofHash : '',
          perceptualHash: evt.isPaid ? paymentProofState.perceptualHash : '',
          notes
        });

        window.location.href = `confirmation.html?regId=${encodeURIComponent(record.regId)}`;
      } catch (err) {
        CES.common.showToast(err.message || 'Registration failed.', 'error');
        submitBtn.disabled = false;
        submitBtn.textContent = evt.isPaid ? 'Verify Proof & Register ✦' : 'Confirm Registration ✦';
      }
    });
  });
})();
