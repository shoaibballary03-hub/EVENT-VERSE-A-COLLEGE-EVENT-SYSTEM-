/* ==========================================================================
   admin-create-event.js — Create/Edit Event, Poster & Paid QR Upload Preview
   ========================================================================== */
(function () {
  'use strict';

  function compressImageToDataUrl(file, maxWidth = 900, asPng = false) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Failed to read image file.'));
      reader.onload = () => {
        if (file.type === 'image/svg+xml' && !asPng) {
          resolve({ dataUrl: reader.result, dHash: '' });
          return;
        }
        const img = new Image();
        img.onerror = () => reject(new Error('Invalid image file.'));
        img.onload = () => {
          const scale = Math.min(1, maxWidth / Math.max(img.width, img.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const dataUrl = asPng ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.82);
          const dHash = CES.common.computeImageDHash(img);
          resolve({ dataUrl, dHash });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const session = CES.common.requireAuth(['admin', 'organizer']);
    if (!session) return;

    CES.common.renderNavbar('create-event');
    CES.common.renderFooter();

    const editEventId = CES.common.getQueryParam('eventId');
    let existingEvent = null;
    if (editEventId) {
      existingEvent = await CES.api.getEventById(editEventId);
    }

    const form = document.getElementById('event-form');
    const titleEl = document.getElementById('evt-title');
    const categoryEl = document.getElementById('evt-category');
    const organizerEl = document.getElementById('evt-organizer');
    const descEl = document.getElementById('evt-description');
    const dateEl = document.getElementById('evt-date');
    const timeEl = document.getElementById('evt-time');
    const deadlineEl = document.getElementById('evt-deadline');
    const venueEl = document.getElementById('evt-venue');
    const capacityEl = document.getElementById('evt-capacity');
    const rulesEl = document.getElementById('evt-rules');

    const toggleGroup = document.getElementById('toggle-group');
    const groupFields = document.getElementById('group-size-fields');
    const minTeamEl = document.getElementById('evt-min-team');
    const maxTeamEl = document.getElementById('evt-max-team');

    const togglePaid = document.getElementById('toggle-paid');
    const paidFields = document.getElementById('paid-fee-fields');
    const feeEl = document.getElementById('evt-fee');
    const feeTypeGroup = document.getElementById('fee-type-group');
    const feeTypeEl = document.getElementById('evt-fee-type');
    const upiIdEl = document.getElementById('evt-upi-id');
    const toggleOpen = document.getElementById('toggle-open');

    const qrDropzone = document.getElementById('qr-dropzone');
    const qrInput = document.getElementById('evt-qr-input');
    const qrEmpty = document.getElementById('qr-dropzone-empty');
    const qrPreviewWrap = document.getElementById('qr-preview-wrap');
    const qrPreviewImg = document.getElementById('evt-qr-preview');
    const clearQrBtn = document.getElementById('clear-qr-btn');

    const posterDropzone = document.getElementById('poster-dropzone');
    const posterFileInput = document.getElementById('poster-file-input');
    const posterUrlInput = document.getElementById('evt-poster-url');
    const presetContainer = document.getElementById('preset-posters');
    const clearPosterBtn = document.getElementById('clear-poster-btn');
    const previewMount = document.getElementById('live-preview-mount');
    const saveBtn = document.getElementById('save-event-btn');

    const coordSearchInput = document.getElementById('coord-search-input');
    const coordPickerMount = document.getElementById('coord-picker-mount');
    const coordSelectedCount = document.getElementById('coord-selected-count');

    let currentPosterUrl = CES.seed.PRESET_POSTERS[0].url;
    let currentQrUrl = '';
    let currentQrHash = '';
    let currentQrDHash = '';
    let availableCoordinators = [];
    const selectedCoordIds = new Set(
      Array.isArray(existingEvent && existingEvent.coordinatorIds) ? existingEvent.coordinatorIds : []
    );

    // Default dates (upcoming)
    const defaultDate = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
    const defaultDeadline = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
    dateEl.value = defaultDate;
    deadlineEl.value = defaultDeadline;

    function syncQrPreview() {
      const hasQr = Boolean(currentQrUrl);
      qrEmpty.classList.toggle('hidden', hasQr);
      qrPreviewWrap.classList.toggle('hidden', !hasQr);
      clearQrBtn.classList.toggle('hidden', !hasQr);
      if (hasQr) {
        qrPreviewImg.src = currentQrUrl;
      } else {
        qrPreviewImg.removeAttribute('src');
      }
    }

    function renderPresets() {
      presetContainer.innerHTML = CES.seed.PRESET_POSTERS.map(
        (p) => `
        <button type="button" class="preset-poster-btn ${currentPosterUrl === p.url ? 'active' : ''}"
                data-preset-url="${CES.common.escapeHtml(p.url)}" title="${CES.common.escapeHtml(p.label)}">
          <img src="${CES.common.escapeHtml(p.url)}" alt="${CES.common.escapeHtml(p.label)}" />
        </button>
      `
      ).join('');

      presetContainer.querySelectorAll('.preset-poster-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          currentPosterUrl = btn.dataset.presetUrl;
          posterUrlInput.value = '';
          renderPresets();
          renderPreview();
        });
      });
    }

    function syncToggles() {
      const isGroup = toggleGroup.checked;
      const isPaid = togglePaid.checked;
      groupFields.classList.toggle('hidden', !isGroup);
      paidFields.classList.toggle('hidden', !isPaid);
      feeTypeGroup.classList.toggle('hidden', !isGroup);
      renderPreview();
    }

    function renderPreview() {
      const title = titleEl.value.trim() || 'Untitled Campus Event';
      const category = categoryEl.value || 'Technical';
      const desc =
        descEl.value.trim() || 'Event description will appear here as you type.';
      const dateStr = dateEl.value ? CES.common.formatDate(dateEl.value) : 'Date TBD';
      const timeStr = timeEl.value ? CES.common.formatTime(timeEl.value) : 'Time TBD';
      const venue = venueEl.value.trim() || 'Campus Venue';
      const capacity = Number(capacityEl.value) || 50;
      const isGroup = toggleGroup.checked;
      const minTeam = Number(minTeamEl.value) || 2;
      const maxTeam = Number(maxTeamEl.value) || 4;
      const isPaid = togglePaid.checked;
      const fee = Number(feeEl.value) || 0;
      const feeType = isGroup ? feeTypeEl.value : 'per_person';
      const isOpen = toggleOpen.checked;

      const poster = CES.common.getPosterUrl(currentPosterUrl);
      const fallback = CES.common.getFallbackPosterUrl();

      const modeBadge = isGroup ? `Team (${minTeam}–${maxTeam})` : 'Solo';
      const feeText = isPaid
        ? `${CES.common.formatCurrency(fee)} ${isGroup && feeType === 'per_team' ? '/ team' : '/ person'}`
        : 'Free';

      previewMount.innerHTML = `
        <article class="event-card" style="box-shadow:none;">
          <div class="event-card-media">
            <img src="${CES.common.escapeHtml(poster)}" alt="Poster Preview"
                 onerror="this.onerror=null;this.src='${fallback}'" />
            <div class="event-card-badges">
              <span class="badge badge-dark">${CES.common.escapeHtml(modeBadge)}</span>
              <span class="badge ${isOpen ? 'badge-dark' : 'badge-danger'}">${
                isOpen ? CES.common.escapeHtml(feeText) : 'Closed'
              }</span>
            </div>
          </div>
          <div class="event-card-body">
            <div class="event-card-category">${CES.common.escapeHtml(category)}</div>
            <h3 class="event-card-title">${CES.common.escapeHtml(title)}</h3>
            <p class="event-card-desc">${CES.common.escapeHtml(desc)}</p>
            <div class="event-meta-list">
              <div class="event-meta-item">${CES.common.icons.calendar}<span>${CES.common.escapeHtml(
        dateStr
      )} • ${CES.common.escapeHtml(timeStr)}</span></div>
              <div class="event-meta-item">${CES.common.icons.pin}<span>${CES.common.escapeHtml(venue)}</span></div>
            </div>
            <div class="capacity-wrap">
              <div class="capacity-label">
                <span>${existingEvent ? existingEvent.registeredCount : 0} / ${capacity} ${
        isGroup ? 'teams' : 'seats'
      }</span>
                <span>Preview</span>
              </div>
              <div class="progress-track"><div class="progress-fill" style="width:15%"></div></div>
            </div>
            <div class="event-card-footer">
              <span class="text-sm font-semibold ${isPaid ? 'text-primary-color' : 'text-success'}">${CES.common.escapeHtml(
        feeText
      )}</span>
              <span class="btn btn-primary btn-sm" style="pointer-events:none;">View Details</span>
            </div>
          </div>
        </article>
      `;
    }

    // Load Existing Event in Edit Mode
    if (existingEvent) {
      document.getElementById('crumb-mode').textContent = 'Edit Event';
      document.getElementById('form-page-title').textContent = `Edit: ${existingEvent.title}`;
      saveBtn.textContent = 'Save Changes';

      titleEl.value = existingEvent.title;
      categoryEl.value = existingEvent.category;
      organizerEl.value = existingEvent.organizer;
      descEl.value = existingEvent.description;
      dateEl.value = existingEvent.date;
      timeEl.value = existingEvent.time;
      deadlineEl.value = existingEvent.deadline;
      venueEl.value = existingEvent.venue;
      capacityEl.value = existingEvent.capacity;
      rulesEl.value = (existingEvent.rules || []).join('\n');

      toggleGroup.checked = existingEvent.participationType === 'group';
      minTeamEl.value = existingEvent.minTeamSize || 2;
      maxTeamEl.value = existingEvent.maxTeamSize || 4;

      togglePaid.checked = Boolean(existingEvent.isPaid);
      feeEl.value = existingEvent.fee || 200;
      feeTypeEl.value = existingEvent.feeType || 'per_team';
      upiIdEl.value = existingEvent.upiId || '';
      currentQrUrl = existingEvent.paymentQrUrl || '';
      currentQrHash = existingEvent.paymentQrHash || '';
      currentQrDHash = existingEvent.paymentQrDHash || '';
      toggleOpen.checked = existingEvent.status === 'open';

      currentPosterUrl = existingEvent.posterUrl || '';
      if (currentPosterUrl && !currentPosterUrl.startsWith('data:')) {
        posterUrlInput.value = currentPosterUrl;
      }
    }

    // QR Screenshot Upload Interactions
    async function handleQrFile(file) {
      if (!file.type.startsWith('image/')) {
        CES.common.showToast('Please upload a valid QR image (PNG, JPG, WebP).', 'error');
        return;
      }
      try {
        const { dataUrl, dHash } = await compressImageToDataUrl(file, 600, true);
        currentQrUrl = dataUrl;
        currentQrHash = CES.common.sha256Hex(dataUrl);
        currentQrDHash = dHash;
        syncQrPreview();
        CES.common.showToast('Payment QR screenshot uploaded ✦', 'success');
      } catch (err) {
        CES.common.showToast(err.message || 'Could not process QR image.', 'error');
      }
    }

    qrDropzone.addEventListener('click', () => qrInput.click());
    qrDropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      qrDropzone.classList.add('dragover');
    });
    qrDropzone.addEventListener('dragleave', () => qrDropzone.classList.remove('dragover'));
    qrDropzone.addEventListener('drop', async (e) => {
      e.preventDefault();
      qrDropzone.classList.remove('dragover');
      const file = e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) await handleQrFile(file);
    });
    qrInput.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) await handleQrFile(file);
    });
    clearQrBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      currentQrUrl = '';
      currentQrHash = '';
      currentQrDHash = '';
      qrInput.value = '';
      syncQrPreview();
    });

    // Poster Upload Interactions
    posterDropzone.addEventListener('click', () => posterFileInput.click());
    posterDropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      posterDropzone.classList.add('dragover');
    });
    posterDropzone.addEventListener('dragleave', () => posterDropzone.classList.remove('dragover'));
    posterDropzone.addEventListener('drop', async (e) => {
      e.preventDefault();
      posterDropzone.classList.remove('dragover');
      const file = e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) await handlePosterFile(file);
    });
    posterFileInput.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) await handlePosterFile(file);
    });

    async function handlePosterFile(file) {
      if (!file.type.startsWith('image/')) {
        CES.common.showToast('Please upload an image file (PNG, JPG, or SVG).', 'error');
        return;
      }
      try {
        const { dataUrl } = await compressImageToDataUrl(file, 900, false);
        currentPosterUrl = dataUrl;
        posterUrlInput.value = '';
        renderPresets();
        renderPreview();
        CES.common.showToast(`Poster "${file.name}" loaded into preview.`, 'success');
      } catch (err) {
        CES.common.showToast(err.message || 'Could not process poster image.', 'error');
      }
    }

    posterUrlInput.addEventListener('input', () => {
      currentPosterUrl = posterUrlInput.value.trim();
      renderPresets();
      renderPreview();
    });

    clearPosterBtn.addEventListener('click', () => {
      currentPosterUrl = '';
      posterUrlInput.value = '';
      posterFileInput.value = '';
      renderPresets();
      renderPreview();
    });

    toggleGroup.addEventListener('change', syncToggles);
    togglePaid.addEventListener('change', syncToggles);
    toggleOpen.addEventListener('change', renderPreview);

    [titleEl, categoryEl, organizerEl, descEl, dateEl, timeEl, venueEl, capacityEl, minTeamEl, maxTeamEl, feeEl, feeTypeEl].forEach(
      (el) => el.addEventListener('input', renderPreview)
    );

    function renderCoordinatorPicker() {
      if (!coordPickerMount) return;
      coordSelectedCount.textContent = `${selectedCoordIds.size} assigned`;
      const q = (coordSearchInput ? coordSearchInput.value : '').trim().toLowerCase();

      if (!availableCoordinators.length) {
        coordPickerMount.innerHTML = `
          <div class="alert alert-info">
            <div>
              <strong><span class="star-glyph" aria-hidden="true">✦</span> No Coordinator accounts registered yet.</strong>
              <div class="text-xs text-secondary mt-1">
                You can publish this event now and assign coordinators later after creating or promoting a user with the <strong>Coordinator</strong> role${
                  session.role === 'admin'
                    ? ' in <a href="users.html" style="color:var(--accent-magenta); text-decoration:underline;">Users Management</a>.'
                    : '.'
                }
              </div>
            </div>
          </div>
        `;
        return;
      }

      const filtered = availableCoordinators.filter(
        (c) =>
          !q ||
          (c.name || '').toLowerCase().includes(q) ||
          (c.email || '').toLowerCase().includes(q) ||
          (c.department || '').toLowerCase().includes(q)
      );

      if (!filtered.length) {
        coordPickerMount.innerHTML = `
          <div class="text-sm text-muted" style="padding:12px 0;">
            No coordinators match "${CES.common.escapeHtml(q)}".
          </div>
        `;
        return;
      }

      coordPickerMount.innerHTML = `
        <div class="coord-picker-grid">
          ${filtered
            .map((c) => {
              const checked = selectedCoordIds.has(c.id);
              return `
                <label class="coord-option ${checked ? 'selected' : ''}">
                  <input type="checkbox" class="coord-checkbox" value="${CES.common.escapeHtml(c.id)}" ${
                checked ? 'checked' : ''
              } />
                  <div style="min-width:0;">
                    <div class="font-semibold text-sm">${CES.common.escapeHtml(c.name)}</div>
                    <div class="text-xs text-muted" style="overflow:hidden; text-overflow:ellipsis;">${CES.common.escapeHtml(
                      c.email
                    )}</div>
                    <div class="text-xs" style="color:var(--accent-violet); margin-top:2px;">
                      ${CES.common.escapeHtml(c.department || 'Campus')}${
                c.designation ? ` • ${CES.common.escapeHtml(c.designation)}` : ''
              }
                    </div>
                  </div>
                </label>
              `;
            })
            .join('')}
        </div>
      `;

      coordPickerMount.querySelectorAll('.coord-checkbox').forEach((cb) => {
        cb.addEventListener('change', () => {
          if (cb.checked) selectedCoordIds.add(cb.value);
          else selectedCoordIds.delete(cb.value);
          cb.closest('.coord-option').classList.toggle('selected', cb.checked);
          coordSelectedCount.textContent = `${selectedCoordIds.size} assigned`;
        });
      });
    }

    try {
      availableCoordinators = await CES.api.getCoordinators();
    } catch {
      availableCoordinators = [];
    }
    if (coordSearchInput) {
      coordSearchInput.addEventListener('input', renderCoordinatorPicker);
    }

    renderPresets();
    renderCoordinatorPicker();
    syncQrPreview();
    syncToggles();

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      form.querySelectorAll('.is-invalid').forEach((el) => el.classList.remove('is-invalid'));

      const titleVal = titleEl.value.trim();
      const orgVal = organizerEl.value.trim();
      const descVal = descEl.value.trim();
      const venueVal = venueEl.value.trim();
      const dateVal = dateEl.value;
      const deadlineVal = deadlineEl.value || dateVal;

      if (titleVal.length < 3 || orgVal.length < 2 || descVal.length < 10 || venueVal.length < 2 || !dateVal) {
        if (titleVal.length < 3) titleEl.classList.add('is-invalid');
        if (orgVal.length < 2) organizerEl.classList.add('is-invalid');
        if (descVal.length < 10) descEl.classList.add('is-invalid');
        if (venueVal.length < 2) venueEl.classList.add('is-invalid');
        if (!dateVal) dateEl.classList.add('is-invalid');
        CES.common.showToast('Please enter valid event title (3+ chars), organizer, description (10+ chars), venue, and date.', 'error');
        return;
      }

      if (deadlineVal > dateVal) {
        deadlineEl.classList.add('is-invalid');
        CES.common.showToast('Registration deadline cannot be later than the event date.', 'error');
        deadlineEl.focus();
        return;
      }

      const capVal = Number(capacityEl.value);
      if (!Number.isInteger(capVal) || capVal < 1 || capVal > 50000) {
        capacityEl.classList.add('is-invalid');
        CES.common.showToast('Capacity must be a whole number between 1 and 50,000.', 'error');
        capacityEl.focus();
        return;
      }

      if (posterUrlInput.value.trim() && !CES.common.isSafeUrl(posterUrlInput.value.trim())) {
        posterUrlInput.classList.add('is-invalid');
        CES.common.showToast('Poster URL must be a valid http(s):// or asset path.', 'error');
        posterUrlInput.focus();
        return;
      }

      if (toggleGroup.checked) {
        const minT = Number(minTeamEl.value);
        const maxT = Number(maxTeamEl.value);
        if (!Number.isInteger(minT) || !Number.isInteger(maxT) || minT < 2 || maxT < minT || maxT > 20) {
          minTeamEl.classList.add('is-invalid');
          maxTeamEl.classList.add('is-invalid');
          CES.common.showToast('Team size must be whole numbers with 2 ≤ min ≤ max ≤ 20.', 'error');
          return;
        }
      }

      const upiVal = upiIdEl.value.trim();
      if (togglePaid.checked) {
        const feeNum = Number(feeEl.value);
        if (!Number.isFinite(feeNum) || feeNum <= 0 || feeNum > 100000) {
          feeEl.classList.add('is-invalid');
          CES.common.showToast('Please enter a valid fee between ₹1 and ₹1,00,000.', 'error');
          return;
        }
        if (upiVal && !/^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,32}$/.test(upiVal)) {
          upiIdEl.classList.add('is-invalid');
          CES.common.showToast('Invalid UPI ID format (expected e.g., club@upi).', 'error');
          upiIdEl.focus();
          return;
        }
        if (!currentQrUrl) {
          CES.common.showToast('Please upload a Payment QR Code screenshot for paid events.', 'error');
          qrDropzone.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
      }

      const assignedIds = [...selectedCoordIds];
      const assignedObjects = availableCoordinators.filter((c) => selectedCoordIds.has(c.id));

      const payload = {
        title: titleVal,
        category: categoryEl.value,
        organizer: orgVal,
        description: descVal,
        date: dateVal,
        time: timeEl.value,
        deadline: deadlineVal,
        venue: venueVal,
        capacity: capVal,
        rules: rulesEl.value
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        participationType: toggleGroup.checked ? 'group' : 'solo',
        minTeamSize: Number(minTeamEl.value) || 2,
        maxTeamSize: Number(maxTeamEl.value) || 4,
        isPaid: togglePaid.checked,
        fee: Number(feeEl.value) || 0,
        feeType: toggleGroup.checked ? feeTypeEl.value : 'per_person',
        upiId: togglePaid.checked ? upiVal : '',
        paymentQrUrl: togglePaid.checked ? currentQrUrl : '',
        paymentQrHash: togglePaid.checked ? currentQrHash : '',
        paymentQrDHash: togglePaid.checked ? currentQrDHash : '',
        coordinatorIds: assignedIds,
        assignedCoordinators: assignedObjects,
        status: toggleOpen.checked ? 'open' : 'closed',
        posterUrl: currentPosterUrl
      };

      try {
        if (existingEvent) {
          await CES.api.updateEvent(existingEvent.id, payload);
          CES.common.showToast('Event updated successfully!', 'success');
        } else {
          await CES.api.createEvent(payload);
          CES.common.showToast('New event published!', 'success');
        }
        setTimeout(() => {
          window.location.href = 'dashboard.html';
        }, 450);
      } catch (err) {
        CES.common.showToast(err.message || 'Failed to save event.', 'error');
      }
    });
  });
})();
