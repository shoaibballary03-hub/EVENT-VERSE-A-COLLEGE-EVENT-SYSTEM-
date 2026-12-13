/* ==========================================================================
   api.js — Event Verse ✦ Client API Layer
   Automatically uses Node.js / Python+MySQL REST backend when available
   (/api/health returns JSON ok), and transparently falls back to full
   localStorage persistence on static servers (Live Server, http.server, file://)
   so 404/405 errors never occur.
   ========================================================================== */
(function (global) {
  'use strict';

  const CES = (global.CES = global.CES || {});

  const KEYS = {
    EVENTS: 'ev_events_store_v3',
    REGISTRATIONS: 'ev_registrations_store_v3',
    SESSION: 'ev_session_store_v3',
    USERS: 'ev_users_store_v3',
    AUDIT: 'ev_audit_logs_v3'
  };

  let backendDetected = null; // null = unknown, true = Node/Python API live, false = static/file

  function readStore(key, fallback) {
    try {
      const raw = global.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function writeStore(key, value) {
    try {
      global.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      throw new Error('Unable to save changes to browser storage.');
    }
  }

  async function hasLiveBackend() {
    if (!/^https?:$/i.test(global.location.protocol)) {
      backendDetected = false;
      return false;
    }
    if (backendDetected !== null) return backendDetected;

    try {
      const res = await fetch('/api/health', { headers: { Accept: 'application/json' } });
      if (!res.ok) {
        backendDetected = false;
        return false;
      }
      const ctype = (res.headers.get('content-type') || '').toLowerCase();
      if (!ctype.includes('application/json')) {
        backendDetected = false;
        return false;
      }
      const data = await res.json();
      backendDetected = Boolean(data && data.brand);
      return backendDetected;
    } catch {
      backendDetected = false;
      return false;
    }
  }

  async function apiFetch(url, options = {}) {
    const session = readStore(KEYS.SESSION, null);
    const token = session && session.token ? session.token : '';
    const authHeader = token ? { Authorization: `Bearer ${token}` } : {};
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...authHeader,
        ...(options.headers || {})
      },
      ...options
    });

    if (res.status === 405 || res.status === 501) {
      backendDetected = false;
      const err = new Error('Static server detected');
      err.isStaticFallback = true;
      throw err;
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      if (data.code) err.code = data.code;
      if (data.email) err.email = data.email;
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function appendLocalAudit(actor, target, action, details) {
    const logs = readStore(KEYS.AUDIT, []);
    logs.unshift({
      id: 'aud-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
      actorId: actor.id,
      actorName: actor.name,
      actorEmail: actor.email,
      targetUserId: target.id,
      targetEmail: target.email,
      action,
      details,
      timestamp: new Date().toISOString()
    });
    writeStore(KEYS.AUDIT, logs);
  }

  function generateRegId() {
    const year = new Date().getFullYear();
    const rand = Math.floor(1000 + Math.random() * 9000);
    const existing = readStore(KEYS.REGISTRATIONS, []);
    const candidate = `EV-${year}-${rand}`;
    return existing.some((r) => r.regId === candidate) ? generateRegId() : candidate;
  }

  function generateEventId(title) {
    const slug = String(title || 'event')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(0, 28);
    return `evt-${slug || 'item'}-${Math.floor(100 + Math.random() * 900)}`;
  }

  function filterAndSortEvents(events, filters = {}) {
    let list = [...events];
    if (filters.search) {
      const q = filters.search.trim().toLowerCase();
      list = list.filter(
        (e) =>
          e.title.toLowerCase().includes(q) ||
          e.description.toLowerCase().includes(q) ||
          e.venue.toLowerCase().includes(q) ||
          e.organizer.toLowerCase().includes(q)
      );
    }
    if (filters.category && filters.category !== 'all') {
      list = list.filter((e) => e.category.toLowerCase() === filters.category.toLowerCase());
    }
    if (filters.payment === 'free') list = list.filter((e) => !e.isPaid);
    else if (filters.payment === 'paid') list = list.filter((e) => e.isPaid);

    if (filters.mode && filters.mode !== 'all') {
      list = list.filter((e) => e.participationType === filters.mode);
    }
    if (filters.status && filters.status !== 'all') {
      list = list.filter((e) => e.status === filters.status);
    }

    const sort = filters.sort || 'date_asc';
    list.sort((a, b) => {
      if (sort === 'date_asc') return new Date(a.date) - new Date(b.date);
      if (sort === 'date_desc') return new Date(b.date) - new Date(a.date);
      if (sort === 'popular') return b.registeredCount - a.registeredCount;
      if (sort === 'fee_asc') return (a.isPaid ? a.fee : 0) - (b.isPaid ? b.fee : 0);
      return 0;
    });
    return list;
  }

  function filterRegistrations(regs, filters = {}) {
    let list = [...regs];
    if (filters.eventId && filters.eventId !== 'all') {
      list = list.filter((r) => r.eventId === filters.eventId);
    }
    if (filters.paymentStatus && filters.paymentStatus !== 'all') {
      list = list.filter((r) => r.paymentStatus === filters.paymentStatus);
    }
    if (filters.checkedIn === 'yes') list = list.filter((r) => r.checkedIn);
    else if (filters.checkedIn === 'no') list = list.filter((r) => !r.checkedIn);

    if (filters.search) {
      const q = filters.search.trim().toLowerCase();
      list = list.filter((r) => {
        const memberMatch = (r.members || []).some(
          (m) =>
            m.name.toLowerCase().includes(q) ||
            m.rollNo.toLowerCase().includes(q) ||
            m.email.toLowerCase().includes(q)
        );
        return (
          r.regId.toLowerCase().includes(q) ||
          (r.teamName || '').toLowerCase().includes(q) ||
          r.leaderName.toLowerCase().includes(q) ||
          r.leaderEmail.toLowerCase().includes(q) ||
          r.leaderRollNo.toLowerCase().includes(q) ||
          memberMatch
        );
      });
    }
    list.sort((a, b) => new Date(b.registeredAt) - new Date(a.registeredAt));
    return list;
  }

  const api = {
    /* -------------------- Auth / Session -------------------- */
    async registerWithPassword(payload) {
      if (await hasLiveBackend()) {
        try {
          const { user, token } = await apiFetch('/api/auth/register', {
            method: 'POST',
            body: JSON.stringify(payload)
          });
          const sessionObj = { ...user, token };
          writeStore(KEYS.SESSION, sessionObj);
          return sessionObj;
        } catch (err) {
          if (!err.isStaticFallback) throw err;
        }
      }

      const emailNorm = payload.email.trim().toLowerCase();
      const users = readStore(KEYS.USERS, []);
      if (users.some((u) => u.email === emailNorm)) {
        const err = new Error('An account with this email already exists. Please sign in.');
        err.code = 'auth/email-already-in-use';
        throw err;
      }
      const now = new Date().toISOString();
      const user = {
        id: 'usr-' + Date.now(),
        name: payload.name.trim(),
        email: emailNorm,
        role: payload.role || 'student',
        status: 'active',
        rollNo: (payload.rollNo || '').trim().toUpperCase(),
        department: payload.department || 'CSE',
        year: payload.year || '1st Year',
        phone: (payload.phone || '').trim(),
        dob: payload.dob || '',
        designation: payload.designation || (payload.role === 'student' ? 'Student' : ''),
        bio: '',
        profilePicture: '',
        assignedEventId: '',
        authMethod: 'password',
        password: payload.password,
        createdAt: now,
        lastActiveAt: now
      };
      users.push(user);
      writeStore(KEYS.USERS, users);
      const { password, ...safe } = user;
      const sessionObj = { ...safe, token: 'local-' + Date.now() };
      writeStore(KEYS.SESSION, sessionObj);
      return sessionObj;
    },

    async loginWithPassword(email, password) {
      if (await hasLiveBackend()) {
        try {
          const { user, token } = await apiFetch('/api/auth/login', {
            method: 'POST',
            body: JSON.stringify({ email, password })
          });
          const sessionObj = { ...user, token };
          writeStore(KEYS.SESSION, sessionObj);
          return sessionObj;
        } catch (err) {
          if (!err.isStaticFallback) throw err;
        }
      }

      const emailNorm = email.trim().toLowerCase();
      const users = readStore(KEYS.USERS, []);
      const idx = users.findIndex((u) => u.email === emailNorm);
      const user = idx >= 0 ? users[idx] : null;
      if (!user) {
        const err = new Error('No account found for this email. Create an account first.');
        err.code = 'auth/user-not-found';
        throw err;
      }
      if (user.status === 'suspended') {
        throw new Error('Your account has been suspended by an administrator.');
      }
      if (user.authMethod !== 'password') {
        const err = new Error(`This email is linked to ${user.authMethod}. Continue with ${user.authMethod}.`);
        err.code = 'auth/account-exists-with-different-credential';
        throw err;
      }
      if (user.password !== password) {
        const err = new Error('Incorrect email or password.');
        err.code = 'auth/wrong-password';
        throw err;
      }
      users[idx].lastActiveAt = new Date().toISOString();
      writeStore(KEYS.USERS, users);
      const { password: _pw, ...safe } = users[idx];
      const sessionObj = { ...safe, token: 'local-' + Date.now() };
      writeStore(KEYS.SESSION, sessionObj);
      return sessionObj;
    },

    async requestPasswordReset(email) {
      if (await hasLiveBackend()) {
        try {
          return await apiFetch('/api/auth/reset-password', {
            method: 'POST',
            body: JSON.stringify({ email })
          });
        } catch (err) {
          if (!err.isStaticFallback) throw err;
        }
      }
      return {
        ok: true,
        message: `If an account exists for ${email}, password reset instructions have been dispatched.`
      };
    },

    getSessionSync() {
      return readStore(KEYS.SESSION, null);
    },

    async verifySession() {
      const localSession = this.getSessionSync();
      if (!localSession) return null;
      if (await hasLiveBackend()) {
        try {
          const { user } = await apiFetch('/api/profile');
          const merged = { ...localSession, ...user };
          writeStore(KEYS.SESSION, merged);
          return merged;
        } catch (err) {
          if (err.status === 401 || err.status === 403) {
            global.localStorage.removeItem(KEYS.SESSION);
            return null;
          }
        }
      }
      return localSession;
    },

    async getSession() {
      return this.getSessionSync();
    },

    async logout() {
      if (await hasLiveBackend()) {
        await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => null);
      }
      global.localStorage.removeItem(KEYS.SESSION);
      return true;
    },

    /* -------------------- Profile -------------------- */
    async getProfile() {
      if (await hasLiveBackend()) {
        try {
          const { user } = await apiFetch('/api/profile');
          const current = readStore(KEYS.SESSION, {});
          const merged = { ...current, ...user };
          writeStore(KEYS.SESSION, merged);
          return merged;
        } catch (err) {
          if (!err.isStaticFallback) throw err;
        }
      }
      const session = this.getSessionSync();
      if (!session) throw new Error('Not signed in.');
      const users = readStore(KEYS.USERS, []);
      const found = users.find((u) => u.id === session.id || u.email === session.email);
      if (!found) return session;
      const { password, ...safe } = found;
      return { ...session, ...safe };
    },

    async updateProfile(updates) {
      if (await hasLiveBackend()) {
        try {
          const { user } = await apiFetch('/api/profile', {
            method: 'PATCH',
            body: JSON.stringify(updates)
          });
          const current = readStore(KEYS.SESSION, {});
          const merged = { ...current, ...user };
          writeStore(KEYS.SESSION, merged);
          return merged;
        } catch (err) {
          if (!err.isStaticFallback) throw err;
        }
      }
      const session = this.getSessionSync();
      if (!session) throw new Error('Authentication required.');
      const users = readStore(KEYS.USERS, []);
      const idx = users.findIndex((u) => u.id === session.id || u.email === session.email);
      const allowed = {
        name: updates.name !== undefined ? String(updates.name).trim() : session.name,
        phone: updates.phone !== undefined ? String(updates.phone).trim() : session.phone || '',
        dob: updates.dob !== undefined ? String(updates.dob) : session.dob || '',
        designation: updates.designation !== undefined ? String(updates.designation).trim() : session.designation || '',
        department: updates.department !== undefined ? String(updates.department) : session.department || 'CSE',
        rollNo: updates.rollNo !== undefined ? String(updates.rollNo).trim().toUpperCase() : session.rollNo || '',
        year: updates.year !== undefined ? String(updates.year) : session.year || '',
        bio: updates.bio !== undefined ? String(updates.bio).trim() : session.bio || '',
        profilePicture: updates.profilePicture !== undefined ? updates.profilePicture : session.profilePicture || ''
      };
      if (idx >= 0) {
        users[idx] = { ...users[idx], ...allowed, lastActiveAt: new Date().toISOString() };
        writeStore(KEYS.USERS, users);
      }
      const nextSession = { ...session, ...allowed };
      writeStore(KEYS.SESSION, nextSession);
      return nextSession;
    },

    /* -------------------- Admin: Users & Audit Logs -------------------- */
    async getAdminUsers(params = {}) {
      if (await hasLiveBackend()) {
        try {
          const qs = new URLSearchParams();
          Object.entries(params).forEach(([k, v]) => {
            if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
          });
          return await apiFetch(`/api/admin/users?${qs.toString()}`);
        } catch (err) {
          if (!err.isStaticFallback) throw err;
        }
      }

      const actor = this.getSessionSync();
      if (!actor || actor.role !== 'admin') {
        const err = new Error('Forbidden: Administrator privileges required.');
        err.status = actor ? 403 : 401;
        throw err;
      }

      const events = readStore(KEYS.EVENTS, []);
      let users = readStore(KEYS.USERS, []).map((u) => {
        const { password, ...safe } = u;
        return {
          ...safe,
          status: safe.status || 'active',
          eventsCreated: events.filter((e) => e.createdBy === u.id).length
        };
      });

      if (params.search) {
        const q = String(params.search).toLowerCase();
        users = users.filter(
          (u) =>
            (u.name || '').toLowerCase().includes(q) ||
            (u.email || '').toLowerCase().includes(q) ||
            (u.rollNo || '').toLowerCase().includes(q)
        );
      }
      if (params.role && params.role !== 'all') users = users.filter((u) => u.role === params.role);
      if (params.status && params.status !== 'all') users = users.filter((u) => u.status === params.status);
      if (params.joinedAfter) {
        users = users.filter((u) => (u.createdAt || '').slice(0, 10) >= params.joinedAfter);
      }

      const sortBy = params.sortBy || 'createdAt';
      const sortDir = params.sortDir === 'asc' ? 1 : -1;
      users.sort((a, b) => {
        const va = a[sortBy] ?? '';
        const vb = b[sortBy] ?? '';
        if (sortBy === 'eventsCreated') return (Number(va) - Number(vb)) * sortDir;
        if (sortBy === 'createdAt' || sortBy === 'lastActiveAt') {
          return (new Date(va).getTime() - new Date(vb).getTime()) * sortDir;
        }
        return String(va).localeCompare(String(vb)) * sortDir;
      });

      const total = users.length;
      const limit = Number(params.limit) || 10;
      const page = Number(params.page) || 1;
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const safePage = Math.min(page, totalPages);
      const slice = users.slice((safePage - 1) * limit, safePage * limit);
      return { users: slice, total, page: safePage, limit, totalPages };
    },

    async getAdminUserById(userId) {
      if (await hasLiveBackend()) {
        try {
          return await apiFetch(`/api/admin/users/${encodeURIComponent(userId)}`);
        } catch (err) {
          if (!err.isStaticFallback) throw err;
        }
      }
      const users = readStore(KEYS.USERS, []);
      const user = users.find((u) => u.id === userId);
      if (!user) throw new Error('User not found.');
      const events = readStore(KEYS.EVENTS, []).filter((e) => e.createdBy === userId);
      const auditLogs = readStore(KEYS.AUDIT, []).filter((l) => l.targetUserId === userId);
      const { password, ...safe } = user;
      return {
        user: { ...safe, status: safe.status || 'active', eventsCreated: events.length },
        events,
        auditLogs
      };
    },

    async updateAdminUser(userId, payload) {
      if (await hasLiveBackend()) {
        try {
          return await apiFetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
            method: 'PATCH',
            body: JSON.stringify(payload)
          });
        } catch (err) {
          if (!err.isStaticFallback) throw err;
        }
      }

      const actor = this.getSessionSync();
      if (!actor || actor.role !== 'admin') throw new Error('Forbidden');
      const users = readStore(KEYS.USERS, []);
      const idx = users.findIndex((u) => u.id === userId);
      if (idx === -1) throw new Error('User not found.');
      const target = users[idx];

      if (actor.id === userId) {
        if (payload.role && payload.role !== 'admin') {
          throw new Error('You cannot demote your own admin role.');
        }
        if (payload.status === 'suspended') {
          throw new Error('You cannot suspend your own admin account.');
        }
      }

      const nextRole = payload.role || target.role;
      const nextStatus = payload.status || target.status || 'active';
      if (target.role === 'admin' && (nextRole !== 'admin' || nextStatus === 'suspended')) {
        const others = users.filter(
          (u) => u.id !== userId && u.role === 'admin' && (u.status || 'active') !== 'suspended'
        );
        if (!others.length) throw new Error('Cannot demote or suspend the last remaining admin.');
      }

      users[idx] = { ...target, ...payload };
      writeStore(KEYS.USERS, users);
      appendLocalAudit(actor, users[idx], 'user_update', `role=${nextRole}, status=${nextStatus}`);
      const { password, ...safe } = users[idx];
      return { user: safe };
    },

    async deleteAdminUser(userId) {
      if (await hasLiveBackend()) {
        try {
          return await apiFetch(`/api/admin/users/${encodeURIComponent(userId)}`, { method: 'DELETE' });
        } catch (err) {
          if (!err.isStaticFallback) throw err;
        }
      }

      const actor = this.getSessionSync();
      if (!actor || actor.role !== 'admin') throw new Error('Forbidden');
      if (actor.id === userId) throw new Error('You cannot delete your own admin account.');
      const users = readStore(KEYS.USERS, []);
      const target = users.find((u) => u.id === userId);
      if (!target) throw new Error('User not found.');
      if (target.role === 'admin' && users.filter((u) => u.id !== userId && u.role === 'admin').length === 0) {
        throw new Error('Cannot delete the last remaining admin.');
      }
      appendLocalAudit(actor, target, 'delete_user', `Deleted user ${target.email}`);
      writeStore(KEYS.USERS, users.filter((u) => u.id !== userId));
      return { deleted: true };
    },

    async resetAdminUserPassword(userId) {
      if (await hasLiveBackend()) {
        try {
          return await apiFetch(`/api/admin/users/${encodeURIComponent(userId)}/reset-password`, { method: 'POST' });
        } catch (err) {
          if (!err.isStaticFallback) throw err;
        }
      }
      const actor = this.getSessionSync();
      const users = readStore(KEYS.USERS, []);
      const target = users.find((u) => u.id === userId);
      if (actor && target) {
        appendLocalAudit(actor, target, 'reset_password', `Password reset triggered for ${target.email}`);
      }
      return { ok: true, message: 'Password reset instructions dispatched.' };
    },

    async bulkAdminUsers(userIds, action) {
      if (await hasLiveBackend()) {
        try {
          return await apiFetch('/api/admin/users/bulk', {
            method: 'POST',
            body: JSON.stringify({ userIds, action })
          });
        } catch (err) {
          if (!err.isStaticFallback) throw err;
        }
      }

      const actor = this.getSessionSync();
      if (!actor || actor.role !== 'admin') throw new Error('Forbidden');
      if ((action === 'suspend' || action === 'delete') && userIds.includes(actor.id)) {
        throw new Error(`You cannot ${action} your own admin account.`);
      }
      let users = readStore(KEYS.USERS, []);
      if (action === 'suspend' || action === 'delete') {
        const activeAdmins = users.filter((u) => u.role === 'admin' && (u.status || 'active') !== 'suspended');
        if (activeAdmins.every((a) => userIds.includes(a.id))) {
          throw new Error('Cannot remove or suspend the last remaining admin.');
        }
      }
      let updatedCount = 0;
      if (action === 'delete') {
        users.forEach((u) => {
          if (userIds.includes(u.id)) appendLocalAudit(actor, u, 'bulk_delete', `Deleted user ${u.email}`);
        });
        const before = users.length;
        users = users.filter((u) => !userIds.includes(u.id));
        updatedCount = before - users.length;
      } else {
        const nextStatus = action === 'suspend' ? 'suspended' : 'active';
        users.forEach((u) => {
          if (userIds.includes(u.id)) {
            u.status = nextStatus;
            appendLocalAudit(actor, u, `bulk_${action}`, `Status set to ${nextStatus}`);
            updatedCount++;
          }
        });
      }
      writeStore(KEYS.USERS, users);
      return { updatedCount, action };
    },

    /* -------------------- Events & Coordinators -------------------- */
    async getCoordinators() {
      if (await hasLiveBackend()) {
        try {
          const { coordinators } = await apiFetch('/api/coordinators');
          return coordinators || [];
        } catch (err) {
          if (!err.isStaticFallback) throw err;
        }
      }
      const actor = this.getSessionSync();
      if (!actor || (actor.role !== 'admin' && actor.role !== 'organizer')) {
        return [];
      }
      return readStore(KEYS.USERS, [])
        .filter((u) => u.role === 'coordinator' && (u.status || 'active') === 'active')
        .map((u) => ({
          id: u.id,
          name: u.name,
          email: u.email,
          department: u.department || '',
          designation: u.designation || 'Event Coordinator'
        }));
    },

    async getEvents(filters = {}) {
      if (await hasLiveBackend()) {
        try {
          const { events } = await apiFetch('/api/events');
          return filterAndSortEvents(events, filters);
        } catch (err) {
          if (!err.isStaticFallback) throw err;
        }
      }
      return filterAndSortEvents(readStore(KEYS.EVENTS, []), filters);
    },

    async getEventById(eventId) {
      if (await hasLiveBackend()) {
        try {
          const { event } = await apiFetch(`/api/events/${encodeURIComponent(eventId)}`);
          return event;
        } catch (err) {
          if (err.status === 404) return null;
          if (!err.isStaticFallback) throw err;
        }
      }
      const events = readStore(KEYS.EVENTS, []);
      return events.find((e) => e.id === eventId) || null;
    },

    async createEvent(payload) {
      const session = this.getSessionSync();
      if (await hasLiveBackend()) {
        try {
          const { event } = await apiFetch('/api/events', {
            method: 'POST',
            body: JSON.stringify({ ...payload, createdBy: session ? session.id : null })
          });
          return event;
        } catch (err) {
          if (!err.isStaticFallback) throw err;
        }
      }

      const events = readStore(KEYS.EVENTS, []);
      const isGroup = payload.participationType === 'group';
      const isPaid = Boolean(payload.isPaid);
      const newEvent = {
        id: generateEventId(payload.title),
        title: payload.title.trim(),
        category: payload.category,
        description: payload.description.trim(),
        date: payload.date,
        time: payload.time || '10:00',
        deadline: payload.deadline || payload.date,
        venue: payload.venue.trim(),
        organizer: payload.organizer.trim(),
        participationType: isGroup ? 'group' : 'solo',
        minTeamSize: isGroup ? Math.max(2, Number(payload.minTeamSize) || 2) : 1,
        maxTeamSize: isGroup ? Math.max(Number(payload.minTeamSize) || 2, Number(payload.maxTeamSize) || 4) : 1,
        isPaid,
        fee: isPaid ? Math.max(1, Number(payload.fee) || 0) : 0,
        feeType: isPaid ? (isGroup ? payload.feeType || 'per_team' : 'per_person') : 'per_person',
        upiId: isPaid ? String(payload.upiId || '').trim() : '',
        paymentQrUrl: isPaid ? String(payload.paymentQrUrl || '') : '',
        paymentQrHash: isPaid ? String(payload.paymentQrHash || '') : '',
        paymentQrDHash: isPaid ? String(payload.paymentQrDHash || '') : '',
        coordinatorIds: Array.isArray(payload.coordinatorIds) ? [...new Set(payload.coordinatorIds.filter(Boolean))] : [],
        assignedCoordinators: Array.isArray(payload.assignedCoordinators) ? payload.assignedCoordinators : [],
        capacity: Math.max(1, Number(payload.capacity) || 50),
        registeredCount: 0,
        status: payload.status || 'open',
        eligibleDepartments: payload.eligibleDepartments?.length ? payload.eligibleDepartments : ['All Departments'],
        rules: Array.isArray(payload.rules) ? payload.rules.filter(Boolean) : [],
        posterUrl: payload.posterUrl || '',
        createdBy: session ? session.id : null,
        createdAt: new Date().toISOString()
      };
      events.unshift(newEvent);
      writeStore(KEYS.EVENTS, events);
      return newEvent;
    },

    async updateEvent(eventId, updates) {
      if (await hasLiveBackend()) {
        try {
          const { event } = await apiFetch(`/api/events/${encodeURIComponent(eventId)}`, {
            method: 'PATCH',
            body: JSON.stringify(updates)
          });
          return event;
        } catch (err) {
          if (!err.isStaticFallback) throw err;
        }
      }

      const events = readStore(KEYS.EVENTS, []);
      const idx = events.findIndex((e) => e.id === eventId);
      if (idx === -1) throw new Error('Event not found.');
      events[idx] = { ...events[idx], ...updates, updatedAt: new Date().toISOString() };
      writeStore(KEYS.EVENTS, events);
      return events[idx];
    },

    async toggleEventStatus(eventId) {
      const existing = await this.getEventById(eventId);
      if (!existing) throw new Error('Event not found.');
      const nextStatus = existing.status === 'open' ? 'closed' : 'open';
      return this.updateEvent(eventId, { status: nextStatus });
    },

    async duplicateEvent(eventId) {
      const original = await this.getEventById(eventId);
      if (!original) throw new Error('Event not found.');
      return this.createEvent({
        ...original,
        title: `${original.title} (Copy)`,
        status: 'open'
      });
    },

    async deleteEvent(eventId) {
      if (await hasLiveBackend()) {
        try {
          await apiFetch(`/api/events/${encodeURIComponent(eventId)}`, { method: 'DELETE' });
          return true;
        } catch (err) {
          if (!err.isStaticFallback) throw err;
        }
      }
      const events = readStore(KEYS.EVENTS, []);
      writeStore(KEYS.EVENTS, events.filter((e) => e.id !== eventId));
      const regs = readStore(KEYS.REGISTRATIONS, []);
      writeStore(KEYS.REGISTRATIONS, regs.filter((r) => r.eventId !== eventId));
      return true;
    },

    /* -------------------- Registrations -------------------- */
    async getRegistrations(filters = {}) {
      if (await hasLiveBackend()) {
        try {
          const { registrations } = await apiFetch('/api/registrations');
          return filterRegistrations(registrations, filters);
        } catch (err) {
          if (!err.isStaticFallback) throw err;
        }
      }
      const actor = this.getSessionSync();
      let allRegs = readStore(KEYS.REGISTRATIONS, []);
      if (actor && actor.role === 'coordinator') {
        const events = readStore(KEYS.EVENTS, []);
        const allowedEventIds = new Set(
          events
            .filter(
              (e) =>
                (Array.isArray(e.coordinatorIds) && e.coordinatorIds.includes(actor.id)) ||
                (actor.assignedEventId && actor.assignedEventId !== 'all' && actor.assignedEventId === e.id)
            )
            .map((e) => e.id)
        );
        allRegs = allRegs.filter((r) => allowedEventIds.has(r.eventId));
      } else if (actor && actor.role === 'student') {
        const em = (actor.email || '').toLowerCase();
        const rn = (actor.rollNo || '').toUpperCase();
        allRegs = allRegs.filter(
          (r) =>
            (em && r.leaderEmail.toLowerCase() === em) ||
            (rn && r.leaderRollNo.toUpperCase() === rn) ||
            (r.members || []).some((m) => (em && m.email.toLowerCase() === em) || (rn && m.rollNo.toUpperCase() === rn))
        );
      }
      return filterRegistrations(allRegs, filters);
    },

    async getRegistrationById(regId) {
      const regs = await this.getRegistrations();
      return regs.find((r) => r.regId === regId) || null;
    },

    async getStudentRegistrations(email, rollNo) {
      const regs = await this.getRegistrations();
      const eNorm = (email || '').trim().toLowerCase();
      const rNorm = (rollNo || '').trim().toUpperCase();
      return regs.filter((r) => {
        if (eNorm && r.leaderEmail.toLowerCase() === eNorm) return true;
        if (rNorm && r.leaderRollNo.toUpperCase() === rNorm) return true;
        return (r.members || []).some(
          (m) =>
            (eNorm && m.email.toLowerCase() === eNorm) ||
            (rNorm && m.rollNo.toUpperCase() === rNorm)
        );
      });
    },

    async validatePaymentProof(payload = {}) {
      if (await hasLiveBackend()) {
        try {
          return await apiFetch('/api/registrations/validate-proof', {
            method: 'POST',
            body: JSON.stringify(payload)
          });
        } catch (err) {
          if (!err.isStaticFallback) {
            return { valid: false, error: err.message };
          }
        }
      }

      const events = readStore(KEYS.EVENTS, []);
      const regs = readStore(KEYS.REGISTRATIONS, []);
      const evt = events.find((e) => e.id === payload.eventId);
      const proofHash = String(payload.paymentProofHash || '');
      const rawHash = String(payload.rawProofHash || '');
      const dHash = String(payload.perceptualHash || '');
      const utr = String(payload.transactionRef || '').trim().toUpperCase();

      if (
        evt &&
        evt.paymentQrHash &&
        ((proofHash && proofHash === evt.paymentQrHash) ||
          (rawHash && rawHash === evt.paymentQrHash) ||
          (dHash && evt.paymentQrDHash && CES.common.hammingDistanceHex(dHash, evt.paymentQrDHash) <= 4))
      ) {
        return {
          valid: false,
          error: 'You uploaded the event payment QR code instead of your payment confirmation screenshot.'
        };
      }

      if (proofHash || rawHash || dHash) {
        const dupImg = regs.find(
          (r) =>
            (proofHash && r.paymentProofHash && r.paymentProofHash === proofHash) ||
            (rawHash && r.rawProofHash && r.rawProofHash === rawHash) ||
            (dHash && r.perceptualHash && CES.common.hammingDistanceHex(dHash, r.perceptualHash) <= 3)
        );
        if (dupImg) {
          return {
            valid: false,
            error: 'This payment screenshot has already been used by another student. Duplicate receipts are not allowed.'
          };
        }
      }

      if (utr && utr !== 'FREE-PASS' && utr !== 'PAY-AT-DESK') {
        const dupUtr = regs.find(
          (r) => String(r.transactionRef || '').trim().toUpperCase() === utr
        );
        if (dupUtr) {
          return {
            valid: false,
            error: `Transaction / UTR ID "${utr}" has already been used for another registration.`
          };
        }
      }

      return { valid: true };
    },

    async createRegistration(payload) {
      if (await hasLiveBackend()) {
        try {
          const { registration } = await apiFetch('/api/registrations', {
            method: 'POST',
            body: JSON.stringify(payload)
          });
          return registration;
        } catch (err) {
          if (!err.isStaticFallback) throw err;
        }
      }

      const events = readStore(KEYS.EVENTS, []);
      const idx = events.findIndex((e) => e.id === payload.eventId);
      if (idx === -1) throw new Error('Event not found.');
      const event = events[idx];
      if (event.status !== 'open') throw new Error('Registration for this event is closed.');
      if (event.registeredCount >= event.capacity) throw new Error('All seats/slots are full.');

      const regs = readStore(KEYS.REGISTRATIONS, []);
      const leaderEmail = payload.leaderEmail.trim().toLowerCase();
      const leaderRoll = payload.leaderRollNo.trim().toUpperCase();
      const dupStudent = regs.find(
        (r) =>
          r.eventId === event.id &&
          (r.leaderEmail.toLowerCase() === leaderEmail || r.leaderRollNo.toUpperCase() === leaderRoll)
      );
      if (dupStudent) {
        throw new Error(`Already registered for this event (ID: ${dupStudent.regId}).`);
      }

      let transactionRef = 'FREE-PASS';
      if (event.isPaid) {
        transactionRef = String(payload.transactionRef || '').trim().toUpperCase();
        if (!/^[A-Z0-9_-]{6,40}$/i.test(transactionRef)) {
          throw new Error('Valid Transaction / UTR ID (at least 6 alphanumeric characters) is required.');
        }
        if (!payload.paymentProofUrl || !String(payload.paymentProofUrl).startsWith('data:image/')) {
          throw new Error('A valid payment screenshot is required for paid events.');
        }
        const check = await this.validatePaymentProof({
          eventId: event.id,
          paymentProofHash: payload.paymentProofHash,
          rawProofHash: payload.rawProofHash,
          perceptualHash: payload.perceptualHash,
          transactionRef
        });
        if (!check.valid) {
          throw new Error(check.error);
        }
      }

      const memberCount = (payload.members || []).length;
      const amount = event.isPaid
        ? event.feeType === 'per_person' && event.participationType === 'group'
          ? event.fee * memberCount
          : event.fee
        : 0;

      const regRecord = {
        regId: generateRegId(),
        eventId: event.id,
        eventTitle: event.title,
        participationType: event.participationType,
        teamName: event.participationType === 'group' ? (payload.teamName || '').trim() : '',
        leaderName: payload.leaderName.trim(),
        leaderEmail,
        leaderRollNo: leaderRoll,
        leaderPhone: payload.leaderPhone.trim(),
        department: payload.department,
        year: payload.year,
        members: payload.members,
        amountPaid: amount,
        paymentStatus: event.isPaid ? 'paid' : 'free',
        paymentMethod: event.isPaid ? payload.paymentMethod || 'QR Scanner' : 'Free Entry',
        transactionRef,
        paymentProofUrl: event.isPaid ? payload.paymentProofUrl : '',
        paymentProofHash: event.isPaid ? payload.paymentProofHash : '',
        rawProofHash: event.isPaid ? payload.rawProofHash : '',
        perceptualHash: event.isPaid ? payload.perceptualHash : '',
        notes: (payload.notes || '').trim(),
        checkedIn: false,
        registeredAt: new Date().toISOString()
      };
      regs.unshift(regRecord);
      events[idx].registeredCount += 1;
      writeStore(KEYS.REGISTRATIONS, regs);
      writeStore(KEYS.EVENTS, events);
      return regRecord;
    },

    async toggleCheckIn(regId) {
      const reg = await this.getRegistrationById(regId);
      if (!reg) throw new Error('Registration not found.');
      const nextVal = !reg.checkedIn;
      if (await hasLiveBackend()) {
        try {
          const { registration } = await apiFetch(`/api/registrations/${encodeURIComponent(regId)}`, {
            method: 'PATCH',
            body: JSON.stringify({ checkedIn: nextVal })
          });
          return registration;
        } catch (err) {
          if (!err.isStaticFallback) throw err;
        }
      }
      const regs = readStore(KEYS.REGISTRATIONS, []);
      const idx = regs.findIndex((r) => r.regId === regId);
      regs[idx].checkedIn = nextVal;
      writeStore(KEYS.REGISTRATIONS, regs);
      return regs[idx];
    },

    async markPaymentPaid(regId) {
      const txRef = 'CASH-' + Math.floor(100000 + Math.random() * 900000);
      if (await hasLiveBackend()) {
        try {
          const { registration } = await apiFetch(`/api/registrations/${encodeURIComponent(regId)}`, {
            method: 'PATCH',
            body: JSON.stringify({ paymentStatus: 'paid', transactionRef: txRef })
          });
          return registration;
        } catch (err) {
          if (!err.isStaticFallback) throw err;
        }
      }
      const regs = readStore(KEYS.REGISTRATIONS, []);
      const idx = regs.findIndex((r) => r.regId === regId);
      if (idx === -1) throw new Error('Registration not found.');
      regs[idx].paymentStatus = 'paid';
      regs[idx].transactionRef = txRef;
      writeStore(KEYS.REGISTRATIONS, regs);
      return regs[idx];
    },

    /* -------------------- Analytics -------------------- */
    async getDashboardStats() {
      const [events, regs] = await Promise.all([this.getEvents(), this.getRegistrations()]);
      return {
        totalEvents: events.length,
        openEvents: events.filter((e) => e.status === 'open').length,
        totalRegistrations: regs.length,
        totalParticipants: regs.reduce((sum, r) => sum + (r.members ? r.members.length : 1), 0),
        totalRevenue: regs
          .filter((r) => r.paymentStatus === 'paid')
          .reduce((sum, r) => sum + (Number(r.amountPaid) || 0), 0),
        pendingRevenue: regs
          .filter((r) => r.paymentStatus === 'pending')
          .reduce((sum, r) => sum + (Number(r.amountPaid) || 0), 0)
      };
    }
  };

  CES.api = api;
})(window);
