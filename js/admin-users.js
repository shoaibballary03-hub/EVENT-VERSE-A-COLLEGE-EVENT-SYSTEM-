/* ==========================================================================
   admin-users.js — Event Verse ✦ Admin User Management, Guardrails & Audit Drawer
   ========================================================================== */
(function () {
  'use strict';

  document.addEventListener('DOMContentLoaded', async () => {
    const session = CES.common.requireAuth(['admin']);
    if (!session) return;

    CES.common.renderNavbar('admin-users');
    CES.common.renderFooter();

    const state = {
      search: '',
      role: 'all',
      status: 'all',
      joinedAfter: '',
      sortBy: 'createdAt',
      sortDir: 'desc',
      page: 1,
      limit: 10
    };

    let currentUsers = [];
    const selectedIds = new Set();
    let activeDrawerUserId = null;
    let activeDrawerData = null;
    let activeDrawerTab = 'profile';

    const tableWrap = document.getElementById('users-table-wrap');
    const paginationEl = document.getElementById('users-pagination');
    const totalBadge = document.getElementById('users-total-badge');
    const searchInput = document.getElementById('users-search');
    const roleFilter = document.getElementById('users-role-filter');
    const statusFilter = document.getElementById('users-status-filter');
    const joinedAfterInput = document.getElementById('users-joined-after');

    const bulkBar = document.getElementById('bulk-action-bar');
    const bulkCount = document.getElementById('bulk-selected-count');

    const drawerBackdrop = document.getElementById('user-drawer-backdrop');
    const drawerTitle = document.getElementById('drawer-user-name');
    const drawerEmail = document.getElementById('drawer-user-email');
    const drawerBody = document.getElementById('drawer-body');
    const closeDrawerBtn = document.getElementById('close-drawer-btn');
    const drawerTabProfile = document.getElementById('drawer-tab-profile');
    const drawerTabHistory = document.getElementById('drawer-tab-history');

    function getInitials(name, email) {
      const src = (name || email || 'U').trim();
      const parts = src.split(/\s+/);
      if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
      return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }

    function roleBadge(role) {
      if (role === 'admin') return '<span class="badge badge-primary">Admin</span>';
      if (role === 'organizer') return '<span class="badge badge-info">Organizer</span>';
      if (role === 'coordinator') return '<span class="badge badge-warning">Coordinator</span>';
      return '<span class="badge badge-neutral">Student</span>';
    }

    function statusBadge(status) {
      if (status === 'suspended') return '<span class="badge badge-danger">Suspended</span>';
      if (status === 'pending') return '<span class="badge badge-warning">Pending</span>';
      return '<span class="badge badge-success">Active</span>';
    }

    function updateBulkBar() {
      const count = selectedIds.size;
      bulkCount.textContent = `${count} selected`;
      bulkBar.classList.toggle('open', count > 0);
    }

    function renderSkeleton() {
      tableWrap.innerHTML = `
        <div style="padding:24px; display:flex; flex-direction:column; gap:12px;">
          <div class="skeleton skeleton-line long" style="margin:0; height:20px;"></div>
          <div class="skeleton skeleton-line med" style="margin:0; height:20px;"></div>
          <div class="skeleton skeleton-line long" style="margin:0; height:20px;"></div>
          <div class="skeleton skeleton-line short" style="margin:0; height:20px;"></div>
        </div>
      `;
    }

    function sortHeader(key, label) {
      const isActive = state.sortBy === key;
      const arrow = isActive ? (state.sortDir === 'asc' ? '↑' : '↓') : '↕';
      return `
        <button type="button" class="sortable-th" data-sort="${key}">
          <span>${label}</span>
          <span style="opacity:${isActive ? '1' : '0.4'};">${arrow}</span>
        </button>
      `;
    }

    async function loadUsers() {
      renderSkeleton();
      let payload;
      try {
        payload = await CES.api.getAdminUsers(state);
      } catch (err) {
        tableWrap.innerHTML = `
          <div class="empty-state" style="border:none;">
            <h3>Unable to load users <span class="star-glyph" aria-hidden="true">✦</span></h3>
            <p>${CES.common.escapeHtml(err.message || 'Please check your permissions or connection.')}</p>
            <button type="button" class="btn btn-primary btn-sm" id="users-retry-btn">Retry</button>
          </div>
        `;
        paginationEl.innerHTML = '';
        const retryBtn = document.getElementById('users-retry-btn');
        if (retryBtn) retryBtn.addEventListener('click', loadUsers);
        return;
      }

      currentUsers = payload.users || [];
      totalBadge.textContent = `${payload.total} User${payload.total === 1 ? '' : 's'}`;

      if (!currentUsers.length) {
        tableWrap.innerHTML = `
          <div class="empty-state" style="border:none;">
            <img src="../../assets/images/empty-state.svg" alt="No users" />
            <h3>No users found <span class="star-glyph" aria-hidden="true">✦</span></h3>
            <p>No accounts match your current search or filter criteria.</p>
          </div>
        `;
        paginationEl.innerHTML = '';
        return;
      }

      const allVisibleSelected = currentUsers.every((u) => selectedIds.has(u.id));

      tableWrap.innerHTML = `
        <table class="table users-responsive-table">
          <thead>
            <tr>
              <th style="width:40px;">
                <input type="checkbox" id="select-all-users" ${allVisibleSelected ? 'checked' : ''} aria-label="Select all visible users" />
              </th>
              <th>${sortHeader('name', 'User')}</th>
              <th>${sortHeader('email', 'Email')}</th>
              <th>${sortHeader('role', 'Role')}</th>
              <th>${sortHeader('status', 'Status')}</th>
              <th>${sortHeader('eventsCreated', 'Events')}</th>
              <th>${sortHeader('createdAt', 'Joined')}</th>
              <th>${sortHeader('lastActiveAt', 'Last Active')}</th>
              <th style="text-align:right;">Actions</th>
            </tr>
          </thead>
          <tbody>
            ${currentUsers
              .map((u) => {
                const isSelf = u.id === session.id;
                const status = u.status || 'active';
                const checked = selectedIds.has(u.id) ? 'checked' : '';
                return `
                  <tr class="user-row" data-user-id="${CES.common.escapeHtml(u.id)}">
                    <td data-label="Select">
                      <input type="checkbox" class="row-user-check" data-id="${CES.common.escapeHtml(u.id)}" ${checked}
                             aria-label="Select ${CES.common.escapeHtml(u.name)}" />
                    </td>
                    <td data-label="User">
                      <div class="user-cell-identity">
                        <div class="user-row-avatar">${
                  u.profilePicture
                    ? `<img src="${CES.common.escapeHtml(u.profilePicture)}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:50%;" />`
                    : CES.common.escapeHtml(getInitials(u.name, u.email))
                }</div>
                        <div>
                          <div class="font-semibold">${CES.common.escapeHtml(u.name)}${
                  isSelf ? ' <span class="badge badge-primary">You</span>' : ''
                }</div>
                          <div class="text-xs text-muted">${CES.common.escapeHtml(
                  u.designation || u.authMethod || 'password'
                )}</div>
                        </div>
                      </div>
                    </td>
                    <td data-label="Email" class="text-sm">${CES.common.escapeHtml(u.email)}</td>
                    <td data-label="Role">${roleBadge(u.role)}</td>
                    <td data-label="Status">${statusBadge(status)}</td>
                    <td data-label="Events">${u.eventsCreated ?? 0}</td>
                    <td data-label="Joined" class="text-xs text-secondary">${CES.common.escapeHtml(
                      CES.common.formatDate((u.createdAt || '').slice(0, 10))
                    )}</td>
                    <td data-label="Last Active" class="text-xs text-secondary">${CES.common.escapeHtml(
                      CES.common.formatDateTime(u.lastActiveAt)
                    )}</td>
                    <td data-label="Actions">
                      <div class="row-actions-menu">
                        <button type="button" class="btn btn-secondary btn-sm" data-uact="view" data-id="${CES.common.escapeHtml(
                          u.id
                        )}">Profile</button>
                        <button type="button" class="btn btn-secondary btn-sm" data-uact="role" data-id="${CES.common.escapeHtml(
                          u.id
                        )}" ${isSelf ? 'disabled title="Cannot demote yourself"' : ''}>Role</button>
                        <button type="button" class="btn btn-secondary btn-sm" data-uact="suspend" data-id="${CES.common.escapeHtml(
                          u.id
                        )}" ${isSelf ? 'disabled title="Cannot suspend yourself"' : ''}>${
                  status === 'suspended' ? 'Reactivate' : 'Suspend'
                }</button>
                        ${
                          status === 'pending'
                            ? `<button type="button" class="btn btn-success btn-sm" data-uact="verify" data-id="${CES.common.escapeHtml(
                                u.id
                              )}">Verify</button>`
                            : `<button type="button" class="btn btn-ghost btn-sm" data-uact="unverify" data-id="${CES.common.escapeHtml(
                                u.id
                              )}" ${isSelf ? 'disabled' : ''}>Pending</button>`
                        }
                        <button type="button" class="btn btn-ghost btn-sm" data-uact="reset" data-id="${CES.common.escapeHtml(
                          u.id
                        )}">Reset PW</button>
                        <button type="button" class="btn btn-danger-outline btn-sm" data-uact="delete" data-id="${CES.common.escapeHtml(
                          u.id
                        )}" ${isSelf ? 'disabled title="Cannot delete yourself"' : ''}>Delete</button>
                      </div>
                    </td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      `;

      // Pagination controls
      paginationEl.innerHTML = `
        <div class="text-xs text-muted">
          Page <strong>${payload.page}</strong> of <strong>${payload.totalPages}</strong> (${payload.total} total)
        </div>
        <div style="display:flex; gap:8px;">
          <button type="button" class="btn btn-secondary btn-sm" id="prev-page-btn" ${
            payload.page <= 1 ? 'disabled' : ''
          }>← Prev</button>
          <button type="button" class="btn btn-secondary btn-sm" id="next-page-btn" ${
            payload.page >= payload.totalPages ? 'disabled' : ''
          }>Next →</button>
        </div>
      `;

      document.getElementById('prev-page-btn').addEventListener('click', () => {
        if (state.page > 1) {
          state.page--;
          loadUsers();
        }
      });
      document.getElementById('next-page-btn').addEventListener('click', () => {
        if (state.page < payload.totalPages) {
          state.page++;
          loadUsers();
        }
      });

      // Row spotlight
      tableWrap.querySelectorAll('.user-row').forEach((row) => {
        row.addEventListener('pointermove', (e) => {
          const rect = row.getBoundingClientRect();
          row.style.setProperty('--mx', `${e.clientX - rect.left}px`);
          row.style.setProperty('--my', `${e.clientY - rect.top}px`);
        });
      });

      // Sortable headers
      tableWrap.querySelectorAll('[data-sort]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const col = btn.dataset.sort;
          if (state.sortBy === col) {
            state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
          } else {
            state.sortBy = col;
            state.sortDir = 'asc';
          }
          state.page = 1;
          loadUsers();
        });
      });

      // Checkboxes
      const selectAllEl = document.getElementById('select-all-users');
      if (selectAllEl) {
        selectAllEl.addEventListener('change', () => {
          currentUsers.forEach((u) => {
            if (selectAllEl.checked) selectedIds.add(u.id);
            else selectedIds.delete(u.id);
          });
          tableWrap.querySelectorAll('.row-user-check').forEach((cb) => {
            cb.checked = selectAllEl.checked;
          });
          updateBulkBar();
        });
      }

      tableWrap.querySelectorAll('.row-user-check').forEach((cb) => {
        cb.addEventListener('change', () => {
          if (cb.checked) selectedIds.add(cb.dataset.id);
          else selectedIds.delete(cb.dataset.id);
          updateBulkBar();
        });
      });

      // Row action buttons
      tableWrap.querySelectorAll('[data-uact]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const act = btn.dataset.uact;
          const user = currentUsers.find((u) => u.id === btn.dataset.id);
          if (!user) return;
          handleRowAction(act, user);
        });
      });
    }

    async function handleRowAction(action, user) {
      if (action === 'view') {
        await openDrawer(user.id);
        return;
      }

      if (action === 'role') {
        openRoleModal(user);
        return;
      }

      if (action === 'suspend') {
        const isSuspended = (user.status || 'active') === 'suspended';
        const nextStatus = isSuspended ? 'active' : 'suspended';
        const ok = await CES.common.showConfirmModal({
          title: isSuspended ? 'Reactivate Account?' : 'Suspend Account?',
          message: isSuspended
            ? `Restore portal access for ${user.email}?`
            : `Suspending ${user.email} revokes active sessions and blocks sign-in until reactivated.`,
          confirmText: isSuspended ? 'Reactivate' : 'Suspend',
          confirmVariant: isSuspended ? 'btn-success' : 'btn-danger'
        });
        if (!ok) return;
        try {
          await CES.api.updateAdminUser(user.id, { status: nextStatus });
          CES.common.showToast(
            `${user.email} is now ${nextStatus}.`,
            isSuspended ? 'success' : 'warning'
          );
          await loadUsers();
        } catch (err) {
          CES.common.showToast(err.message, 'error');
        }
        return;
      }

      if (action === 'verify' || action === 'unverify') {
        const nextStatus = action === 'verify' ? 'active' : 'pending';
        const ok = await CES.common.showConfirmModal({
          title: action === 'verify' ? 'Verify User Account?' : 'Mark Account Pending?',
          message:
            action === 'verify'
              ? `Approve and activate ${user.email}?`
              : `Set ${user.email} status back to Pending verification?`,
          confirmText: action === 'verify' ? 'Verify & Activate' : 'Set Pending',
          confirmVariant: 'btn-primary'
        });
        if (!ok) return;
        try {
          await CES.api.updateAdminUser(user.id, { status: nextStatus });
          CES.common.showToast(`${user.email} status updated to ${nextStatus}.`, 'success');
          await loadUsers();
        } catch (err) {
          CES.common.showToast(err.message, 'error');
        }
        return;
      }

      if (action === 'reset') {
        const ok = await CES.common.showConfirmModal({
          title: 'Send Password Reset Email?',
          message: `Dispatch password reset instructions to ${user.email}?`,
          confirmText: 'Send Reset Email',
          confirmVariant: 'btn-primary'
        });
        if (!ok) return;
        try {
          const res = await CES.api.resetAdminUserPassword(user.id);
          CES.common.showToast(res.message, 'success');
        } catch (err) {
          CES.common.showToast(err.message, 'error');
        }
        return;
      }

      if (action === 'delete') {
        openDeleteEmailModal(user);
      }
    }

    function openRoleModal(user) {
      const backdrop = document.createElement('div');
      backdrop.className = 'modal-backdrop open';
      backdrop.innerHTML = `
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-header">
            <h3>Change Role · ${CES.common.escapeHtml(user.name)}</h3>
            <button type="button" class="btn btn-ghost btn-sm" data-close>&times;</button>
          </div>
          <div class="modal-body">
            <div class="alert alert-warning mb-4">
              <span>Changing a user's role updates their portal permissions immediately. Promoting to <strong>Admin</strong> grants full user &amp; event control.</span>
            </div>
            <label class="form-label" for="modal-role-select">Select New Role</label>
            <select id="modal-role-select" class="form-control">
              <option value="student" ${user.role === 'student' ? 'selected' : ''}>Student</option>
              <option value="organizer" ${user.role === 'organizer' ? 'selected' : ''}>Organizer</option>
              <option value="admin" ${user.role === 'admin' ? 'selected' : ''}>Admin</option>
            </select>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-close>Cancel</button>
            <button type="button" class="btn btn-primary" id="confirm-role-btn">Save Role ✦</button>
          </div>
        </div>
      `;
      const close = () => backdrop.remove();
      backdrop.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
      backdrop.querySelector('#confirm-role-btn').addEventListener('click', async () => {
        const nextRole = backdrop.querySelector('#modal-role-select').value;
        try {
          await CES.api.updateAdminUser(user.id, { role: nextRole });
          CES.common.showToast(`${user.email} role changed to ${nextRole}.`, 'success');
          close();
          await loadUsers();
        } catch (err) {
          CES.common.showToast(err.message, 'error');
        }
      });
      document.body.appendChild(backdrop);
    }

    function openDeleteEmailModal(user) {
      const backdrop = document.createElement('div');
      backdrop.className = 'modal-backdrop open';
      backdrop.innerHTML = `
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-header">
            <h3>Delete User Permanently</h3>
            <button type="button" class="btn btn-ghost btn-sm" data-close>&times;</button>
          </div>
          <div class="modal-body">
            <div class="alert alert-danger mb-4">
              <span>This action is irreversible. Type <strong>${CES.common.escapeHtml(
                user.email
              )}</strong> to confirm deletion.</span>
            </div>
            <label class="form-label" for="confirm-delete-email">Confirm User Email</label>
            <input type="text" id="confirm-delete-email" class="form-control" placeholder="${CES.common.escapeHtml(
              user.email
            )}" autocomplete="off" />
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-close>Cancel</button>
            <button type="button" class="btn btn-danger" id="confirm-delete-btn" disabled>Delete User</button>
          </div>
        </div>
      `;
      const close = () => backdrop.remove();
      const input = backdrop.querySelector('#confirm-delete-email');
      const delBtn = backdrop.querySelector('#confirm-delete-btn');
      backdrop.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
      input.addEventListener('input', () => {
        delBtn.disabled = input.value.trim().toLowerCase() !== user.email.toLowerCase();
      });
      delBtn.addEventListener('click', async () => {
        try {
          await CES.api.deleteAdminUser(user.id);
          selectedIds.delete(user.id);
          updateBulkBar();
          CES.common.showToast(`Deleted user ${user.email}.`, 'success');
          close();
          await loadUsers();
        } catch (err) {
          CES.common.showToast(err.message, 'error');
        }
      });
      document.body.appendChild(backdrop);
      input.focus();
    }

    function renderDrawerContent() {
      if (!activeDrawerData) return;
      const { user, events, auditLogs } = activeDrawerData;
      drawerTitle.textContent = user.name;
      drawerEmail.textContent = user.email;

      drawerTabProfile.classList.toggle('active', activeDrawerTab === 'profile');
      drawerTabHistory.classList.toggle('active', activeDrawerTab === 'history');

      if (activeDrawerTab === 'profile') {
        drawerBody.innerHTML = `
          ${
            user.profilePicture
              ? `<div style="display:flex; align-items:center; gap:14px; margin-bottom:16px;">
                  <img src="${CES.common.escapeHtml(user.profilePicture)}" alt="${CES.common.escapeHtml(user.name)}"
                       style="width:64px; height:64px; border-radius:50%; object-fit:cover; border:2px solid var(--accent-magenta);" />
                  <div>
                    <div class="font-bold">${CES.common.escapeHtml(user.name)}</div>
                    <div class="text-xs text-primary-color font-semibold">${CES.common.escapeHtml(user.designation || user.role)}</div>
                  </div>
                </div>`
              : ''
          }
          <div class="info-grid" style="margin-top:0;">
            <div class="info-box">
              <div class="info-box-label">Role</div>
              <div class="info-box-value">${CES.common.escapeHtml(user.role)}</div>
            </div>
            <div class="info-box">
              <div class="info-box-label">Campus Designation</div>
              <div class="info-box-value">${CES.common.escapeHtml(user.designation || '—')}</div>
            </div>
            <div class="info-box">
              <div class="info-box-label">Mobile Number</div>
              <div class="info-box-value">${CES.common.escapeHtml(user.phone || '—')}</div>
            </div>
            <div class="info-box">
              <div class="info-box-label">Date of Birth</div>
              <div class="info-box-value">${CES.common.escapeHtml(user.dob ? CES.common.formatDate(user.dob) : '—')}</div>
            </div>
            <div class="info-box">
              <div class="info-box-label">Status</div>
              <div class="info-box-value">${CES.common.escapeHtml(user.status || 'active')}</div>
            </div>
            <div class="info-box">
              <div class="info-box-label">Department / ID</div>
              <div class="info-box-value">${CES.common.escapeHtml(user.department || '—')} ${
          user.rollNo ? `• ${CES.common.escapeHtml(user.rollNo)}` : ''
        }</div>
            </div>
            <div class="info-box">
              <div class="info-box-label">Joined</div>
              <div class="info-box-value">${CES.common.escapeHtml(CES.common.formatDateTime(user.createdAt))}</div>
            </div>
            <div class="info-box">
              <div class="info-box-label">Last Active</div>
              <div class="info-box-value">${CES.common.escapeHtml(CES.common.formatDateTime(user.lastActiveAt))}</div>
            </div>
          </div>

          <h4 class="mt-4 mb-2">Events Created (${(events || []).length})</h4>
          ${
            events && events.length
              ? events
                  .map(
                    (ev) => `
                  <div class="audit-item">
                    <div class="font-semibold">${CES.common.escapeHtml(ev.title)}</div>
                    <div class="text-xs text-muted">${CES.common.escapeHtml(
                      CES.common.formatDate(ev.date)
                    )} • ${ev.registeredCount}/${ev.capacity} filled</div>
                  </div>
                `
                  )
                  .join('')
              : '<p class="text-sm text-muted"><span class="star-glyph">✦</span> No events created by this user yet.</p>'
          }
        `;
      } else {
        drawerBody.innerHTML =
          auditLogs && auditLogs.length
            ? auditLogs
                .map(
                  (log) => `
                <div class="audit-item">
                  <div style="display:flex; justify-content:space-between; gap:8px;">
                    <span class="badge badge-primary">${CES.common.escapeHtml(log.action)}</span>
                    <span class="text-xs text-muted">${CES.common.escapeHtml(
                      CES.common.formatDateTime(log.timestamp)
                    )}</span>
                  </div>
                  <div class="text-sm mt-2">${CES.common.escapeHtml(log.details)}</div>
                  <div class="text-xs text-muted mt-1">Actor: ${CES.common.escapeHtml(
                    log.actorName
                  )} (${CES.common.escapeHtml(log.actorEmail)})</div>
                </div>
              `
                )
                .join('')
            : '<p class="text-sm text-muted"><span class="star-glyph">✦</span> No audit history recorded for this account yet.</p>';
      }
    }

    async function openDrawer(userId) {
      activeDrawerUserId = userId;
      activeDrawerTab = 'profile';
      drawerBackdrop.classList.add('open');
      drawerBackdrop.setAttribute('aria-hidden', 'false');
      drawerBody.innerHTML = '<div class="skeleton skeleton-line long"></div><div class="skeleton skeleton-line med"></div>';
      try {
        activeDrawerData = await CES.api.getAdminUserById(userId);
        renderDrawerContent();
      } catch (err) {
        drawerBody.innerHTML = `<p class="text-danger">${CES.common.escapeHtml(err.message)}</p>`;
      }
    }

    function closeDrawer() {
      activeDrawerUserId = null;
      drawerBackdrop.classList.remove('open');
      drawerBackdrop.setAttribute('aria-hidden', 'true');
    }

    closeDrawerBtn.addEventListener('click', closeDrawer);
    drawerBackdrop.addEventListener('click', (e) => {
      if (e.target === drawerBackdrop) closeDrawer();
    });
    drawerTabProfile.addEventListener('click', () => {
      activeDrawerTab = 'profile';
      renderDrawerContent();
    });
    drawerTabHistory.addEventListener('click', () => {
      activeDrawerTab = 'history';
      renderDrawerContent();
    });

    // Bulk Actions
    async function runBulk(action) {
      const ids = [...selectedIds];
      if (!ids.length) return;
      const ok = await CES.common.showConfirmModal({
        title: `Bulk ${action.charAt(0).toUpperCase() + action.slice(1)} (${ids.length} users)?`,
        message:
          action === 'delete'
            ? `Permanently delete ${ids.length} selected account(s)? This cannot be undone.`
            : `Apply "${action}" to ${ids.length} selected account(s)?`,
        confirmText: `Confirm ${action}`,
        confirmVariant: action === 'delete' || action === 'suspend' ? 'btn-danger' : 'btn-success'
      });
      if (!ok) return;

      try {
        const res = await CES.api.bulkAdminUsers(ids, action);
        selectedIds.clear();
        updateBulkBar();
        CES.common.showToast(`Updated ${res.updatedCount} user(s).`, 'success');
        await loadUsers();
      } catch (err) {
        CES.common.showToast(err.message, 'error');
      }
    }

    document.getElementById('bulk-suspend-btn').addEventListener('click', () => runBulk('suspend'));
    document.getElementById('bulk-reactivate-btn').addEventListener('click', () => runBulk('reactivate'));
    document.getElementById('bulk-delete-btn').addEventListener('click', () => runBulk('delete'));
    document.getElementById('bulk-clear-btn').addEventListener('click', () => {
      selectedIds.clear();
      tableWrap.querySelectorAll('.row-user-check, #select-all-users').forEach((cb) => {
        cb.checked = false;
      });
      updateBulkBar();
    });

    // Debounced Search + Filters
    let searchTimer = null;
    searchInput.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.search = searchInput.value;
        state.page = 1;
        loadUsers();
      }, 250);
    });
    roleFilter.addEventListener('change', () => {
      state.role = roleFilter.value;
      state.page = 1;
      loadUsers();
    });
    statusFilter.addEventListener('change', () => {
      state.status = statusFilter.value;
      state.page = 1;
      loadUsers();
    });
    joinedAfterInput.addEventListener('change', () => {
      state.joinedAfter = joinedAfterInput.value;
      state.page = 1;
      loadUsers();
    });

    await loadUsers();

    // Support /admin/users/:id deep link
    const pathMatch = window.location.pathname.match(/^\/admin\/users\/([^/]+)$/);
    const qUserId = CES.common.getQueryParam('userId') || (pathMatch && decodeURIComponent(pathMatch[1]));
    if (qUserId) {
      await openDrawer(qUserId);
    }
  });
})();
