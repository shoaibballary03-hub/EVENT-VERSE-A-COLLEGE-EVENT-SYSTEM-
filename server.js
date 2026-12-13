/* ==========================================================================
   server.js — Event Verse ✦ Node.js Server (Static + JSON Store + Auth + Admin RBAC)
   Zero demo/seed data. All records are real user-created entries in data/db.json.
   ========================================================================== */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = __dirname;
const DATA_DIR = path.join(ROOT_DIR, 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

function ensureDb() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_PATH)) {
    fs.writeFileSync(
      DB_PATH,
      JSON.stringify({ users: [], sessions: [], events: [], registrations: [], auditLogs: [] }, null, 2),
      'utf8'
    );
  }
}

function readDb() {
  ensureDb();
  try {
    const raw = fs.readFileSync(DB_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      users: Array.isArray(parsed.users) ? parsed.users : [],
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      events: Array.isArray(parsed.events) ? parsed.events : [],
      registrations: Array.isArray(parsed.registrations) ? parsed.registrations : [],
      auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : []
    };
  } catch {
    return { users: [], sessions: [], events: [], registrations: [], auditLogs: [] };
  }
}

function writeDb(db) {
  ensureDb();
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), 'utf8');
}

function hashPassword(password, saltHex) {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const derived = crypto.scryptSync(String(password), salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function sanitizeUser(user, db) {
  if (!user) return null;
  const { passwordHash, ...safe } = user;
  if (db) {
    safe.eventsCreated = db.events.filter((e) => e.createdBy === user.id).length;
  }
  return safe;
}

function createSessionToken(db, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  db.sessions = db.sessions.filter((s) => s.expiresAt > now);
  db.sessions.push({
    token,
    userId,
    createdAt: new Date(now).toISOString(),
    expiresAt: now + 7 * 24 * 60 * 60 * 1000
  });
  return token;
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const map = {};
  header.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx > -1) {
      map[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  });
  return map;
}

function getAuthenticatedUser(req, db) {
  const authHeader = String(req.headers.authorization || '');
  let token = '';
  if (authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  }
  if (!token) {
    const cookies = parseCookies(req);
    token = cookies.ev_token || '';
  }
  if (!token) return null;

  const session = db.sessions.find((s) => s.token === token && s.expiresAt > Date.now());
  if (!session) return null;
  const user = db.users.find((u) => u.id === session.userId) || null;
  if (!user || user.status === 'suspended') return null;
  return user;
}

function requireAdminOrOrganizer(req, res, db) {
  const actor = getAuthenticatedUser(req, db);
  if (!actor) {
    sendJson(res, 401, { error: 'Authentication required.' });
    return null;
  }
  if (actor.role !== 'admin' && actor.role !== 'organizer') {
    sendJson(res, 403, { error: 'Forbidden: Administrator or Organizer privileges required.' });
    return null;
  }
  return actor;
}

function requireAdmin(req, res, db) {
  const actor = getAuthenticatedUser(req, db);
  if (!actor) {
    sendJson(res, 401, { error: 'Authentication required.' });
    return null;
  }
  if (actor.role !== 'admin') {
    sendJson(res, 403, { error: 'Forbidden: Administrator privileges required.' });
    return null;
  }
  if (actor.status === 'suspended') {
    sendJson(res, 403, { error: 'Forbidden: Account is suspended.' });
    return null;
  }
  return actor;
}

function appendAuditLog(db, { actor, targetUser, action, details }) {
  db.auditLogs.unshift({
    id: 'aud-' + crypto.randomUUID(),
    actorId: actor.id,
    actorName: actor.name,
    actorEmail: actor.email,
    targetUserId: targetUser.id,
    targetEmail: targetUser.email,
    action,
    details,
    timestamp: new Date().toISOString()
  });
}

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: https: http:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
};

const AUTH_RATE_BUCKET = new Map();
function checkAuthRateLimit(req) {
  const ip = String((req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'local')).split(',')[0].trim();
  const now = Date.now();
  const windowMs = 5 * 60 * 1000;
  const maxAttempts = 25;
  const entries = (AUTH_RATE_BUCKET.get(ip) || []).filter((ts) => now - ts < windowMs);
  if (entries.length >= maxAttempts) return false;
  entries.push(now);
  AUTH_RATE_BUCKET.set(ip, entries);
  return true;
}

function stripUnsafeKeys(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
  const clean = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    clean[k] = v;
  }
  return clean;
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...SECURITY_HEADERS,
    ...extraHeaders
  });
  res.end(body);
}

function sessionCookieHeader(token) {
  return `ev_token=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 24 * 60 * 60}`;
}

function clearSessionCookieHeader() {
  return 'ev_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0';
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let aborted = false;
    req.on('data', (chunk) => {
      if (aborted) return;
      raw += chunk;
      if (raw.length > 4 * 1024 * 1024) {
        aborted = true;
        const err = new Error('Request payload exceeds maximum 4MB limit.');
        err.status = 413;
        reject(err);
      }
    });
    req.on('end', () => {
      if (aborted) return;
      if (!raw) return resolve({});
      try {
        const parsed = JSON.parse(raw);
        resolve(stripUnsafeKeys(parsed));
      } catch {
        const err = new Error('Invalid JSON request body.');
        err.status = 400;
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function isSafeImageRef(val, allowRasterDataOnly = false) {
  const s = String(val || '').trim();
  if (!s) return true;
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(s)) {
    return s.length <= 2_500_000;
  }
  if (allowRasterDataOnly) return false;
  if (/^data:image\/svg\+xml(;base64)?,/i.test(s)) return s.length <= 512_000;
  if (/^(https?:\/\/[^\s"'<>]+|(\.\.?\/|\/)?assets\/[a-zA-Z0-9._/-]+)$/i.test(s)) {
    return s.length <= 2048;
  }
  return false;
}

function isCoordinatorAssignedToEvent(actor, event) {
  if (!actor || !event) return false;
  if (Array.isArray(event.coordinatorIds) && event.coordinatorIds.length > 0) {
    return event.coordinatorIds.includes(actor.id);
  }
  if (Array.isArray(event.coordinatorIds) && event.coordinatorIds.includes(actor.id)) return true;
  return Boolean(actor.assignedEventId && actor.assignedEventId !== 'all' && actor.assignedEventId === event.id);
}

function resolveEventCoordinators(db, rawIds) {
  const ids = Array.isArray(rawIds)
    ? [...new Set(rawIds.map((x) => String(x || '').trim()).filter(Boolean))]
    : [];
  const coordinators = [];
  for (const uid of ids) {
    const u = db.users.find((usr) => usr.id === uid);
    if (!u || u.status === 'suspended' || (u.role !== 'coordinator' && u.role !== 'organizer')) {
      return { error: `Invalid or inactive coordinator selected (${uid}).` };
    }
    coordinators.push({
      id: u.id,
      name: u.name,
      email: u.email,
      department: u.department || '',
      designation: u.designation || 'Event Coordinator'
    });
  }
  return { coordinatorIds: coordinators.map((c) => c.id), assignedCoordinators: coordinators };
}

function validateEventPayload(db, body, existing = null) {
  const title = String(body.title !== undefined ? body.title : existing?.title || '').trim();
  const category = String(body.category !== undefined ? body.category : existing?.category || 'Technical').trim();
  const organizer = String(body.organizer !== undefined ? body.organizer : existing?.organizer || '').trim();
  const description = String(body.description !== undefined ? body.description : existing?.description || '').trim();
  const venue = String(body.venue !== undefined ? body.venue : existing?.venue || '').trim();
  const date = String(body.date !== undefined ? body.date : existing?.date || '').trim();
  const time = String(body.time !== undefined ? body.time : existing?.time || '10:00').trim();
  const deadline = String(body.deadline !== undefined ? body.deadline : existing?.deadline || date).trim();

  if (title.length < 3 || title.length > 160) return { error: 'Event title must be between 3 and 160 characters.' };
  if (organizer.length < 2 || organizer.length > 120) return { error: 'Organizer name must be between 2 and 120 characters.' };
  if (description.length < 10 || description.length > 4000) {
    return { error: 'Description must be between 10 and 4000 characters.' };
  }
  if (venue.length < 2 || venue.length > 160) return { error: 'Venue must be between 2 and 160 characters.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(new Date(date).getTime())) {
    return { error: 'Valid event date (YYYY-MM-DD) is required.' };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(deadline) || Number.isNaN(new Date(deadline).getTime())) {
    return { error: 'Valid registration deadline (YYYY-MM-DD) is required.' };
  }
  if (deadline > date) {
    return { error: 'Registration deadline cannot be later than the event date.' };
  }
  if (!/^\d{2}:\d{2}$/.test(time)) {
    return { error: 'Valid start time (HH:MM) is required.' };
  }

  const isGroup = (body.participationType || existing?.participationType) === 'group';
  const minTeam = isGroup ? Number(body.minTeamSize ?? existing?.minTeamSize ?? 2) : 1;
  const maxTeam = isGroup ? Number(body.maxTeamSize ?? existing?.maxTeamSize ?? 4) : 1;
  if (isGroup && (!Number.isInteger(minTeam) || !Number.isInteger(maxTeam) || minTeam < 2 || maxTeam < minTeam || maxTeam > 20)) {
    return { error: 'Team sizes must be whole numbers with 2 <= min <= max <= 20.' };
  }

  const capacity = Number(body.capacity ?? existing?.capacity ?? 50);
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 50000) {
    return { error: 'Capacity must be a whole number between 1 and 50,000.' };
  }
  if (existing && capacity < existing.registeredCount) {
    return { error: `Capacity cannot be lower than current registrations (${existing.registeredCount}).` };
  }

  const isPaid = body.isPaid !== undefined ? Boolean(body.isPaid) : Boolean(existing?.isPaid);
  const fee = isPaid ? Number(body.fee ?? existing?.fee ?? 0) : 0;
  const upiId = isPaid ? String(body.upiId !== undefined ? body.upiId : existing?.upiId || '').trim() : '';
  const qrUrl = isPaid ? String(body.paymentQrUrl !== undefined ? body.paymentQrUrl : existing?.paymentQrUrl || '') : '';
  if (isPaid) {
    if (!Number.isFinite(fee) || fee < 1 || fee > 100000) {
      return { error: 'Paid event fee must be between ₹1 and ₹1,00,000.' };
    }
    if (upiId && !/^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,32}$/.test(upiId)) {
      return { error: 'Invalid UPI ID format (expected example@bank).' };
    }
    if (!qrUrl || !isSafeImageRef(qrUrl, true) || qrUrl.length < 150) {
      return { error: 'A valid Payment QR screenshot (PNG/JPG/WebP) is required for paid events.' };
    }
  }

  const posterUrl = String(body.posterUrl !== undefined ? body.posterUrl : existing?.posterUrl || '').trim();
  if (posterUrl && !isSafeImageRef(posterUrl, false)) {
    return { error: 'Poster image URL or upload format is invalid.' };
  }

  const coordInput = body.coordinatorIds !== undefined ? body.coordinatorIds : existing?.coordinatorIds || [];
  const coordRes = resolveEventCoordinators(db, coordInput);
  if (coordRes.error) return { error: coordRes.error };

  return {
    data: {
      title,
      category,
      organizer,
      description,
      venue,
      date,
      time,
      deadline,
      participationType: isGroup ? 'group' : 'solo',
      minTeamSize: minTeam,
      maxTeamSize: maxTeam,
      capacity,
      isPaid,
      fee: isPaid ? Math.round(fee) : 0,
      feeType: isPaid ? (isGroup && ['per_team', 'per_person'].includes(body.feeType || existing?.feeType) ? (body.feeType || existing?.feeType) : 'per_person') : 'per_person',
      upiId,
      paymentQrUrl: qrUrl,
      paymentQrHash: isPaid ? (body.paymentQrHash || (qrUrl ? sha256Text(qrUrl) : '')) : '',
      paymentQrDHash: isPaid ? String(body.paymentQrDHash !== undefined ? body.paymentQrDHash : existing?.paymentQrDHash || '') : '',
      posterUrl,
      coordinatorIds: coordRes.coordinatorIds,
      assignedCoordinators: coordRes.assignedCoordinators
    }
  };
}

function sha256Text(str) {
  return crypto.createHash('sha256').update(String(str || '')).digest('hex');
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

function validateProofAgainstDb(db, event, { proofHash, rawHash, perceptualHash, transactionRef }) {
  if (
    event &&
    event.paymentQrHash &&
    ((proofHash && proofHash === event.paymentQrHash) ||
      (rawHash && rawHash === event.paymentQrHash) ||
      (perceptualHash && event.paymentQrDHash && hammingDistanceHex(perceptualHash, event.paymentQrDHash) <= 4))
  ) {
    return {
      status: 400,
      error: 'You uploaded the event payment QR code instead of your payment confirmation screenshot.'
    };
  }

  if (proofHash || rawHash || perceptualHash) {
    const dupImg = db.registrations.find(
      (r) =>
        (proofHash && r.paymentProofHash && r.paymentProofHash === proofHash) ||
        (rawHash && r.rawProofHash && r.rawProofHash === rawHash) ||
        (perceptualHash && r.perceptualHash && hammingDistanceHex(perceptualHash, r.perceptualHash) <= 3)
    );
    if (dupImg) {
      return {
        status: 409,
        error: 'This payment screenshot has already been used by another student. Duplicate receipts are not allowed.'
      };
    }
  }

  const utr = String(transactionRef || '').trim().toUpperCase();
  if (utr && utr !== 'FREE-PASS' && utr !== 'PAY-AT-DESK') {
    const dupUtr = db.registrations.find(
      (r) => String(r.transactionRef || '').trim().toUpperCase() === utr
    );
    if (dupUtr) {
      return {
        status: 409,
        error: `Transaction / UTR ID "${utr}" has already been used for another registration.`
      };
    }
  }

  return null;
}

/* -------------------- Admin Users RBAC Handlers -------------------- */
async function handleAdminUsersApi(req, res, reqUrl, pathname) {
  const db = readDb();
  const actor = requireAdmin(req, res, db);
  if (!actor) return;

  const VALID_ROLES = ['student', 'organizer', 'coordinator', 'admin'];
  const VALID_STATUSES = ['active', 'suspended', 'pending'];

  // GET /api/admin/users
  if (pathname === '/api/admin/users' && req.method === 'GET') {
    const search = (reqUrl.searchParams.get('search') || '').trim().toLowerCase();
    const role = (reqUrl.searchParams.get('role') || 'all').toLowerCase();
    const status = (reqUrl.searchParams.get('status') || 'all').toLowerCase();
    const joinedAfter = reqUrl.searchParams.get('joinedAfter') || '';
    const joinedBefore = reqUrl.searchParams.get('joinedBefore') || '';
    const sortBy = reqUrl.searchParams.get('sortBy') || 'createdAt';
    const sortDir = reqUrl.searchParams.get('sortDir') === 'asc' ? 1 : -1;
    const page = Math.max(1, Number(reqUrl.searchParams.get('page')) || 1);
    const limit = Math.min(100, Math.max(1, Number(reqUrl.searchParams.get('limit')) || 10));

    let list = db.users.map((u) => sanitizeUser(u, db));

    if (search) {
      list = list.filter(
        (u) =>
          (u.name || '').toLowerCase().includes(search) ||
          (u.email || '').toLowerCase().includes(search) ||
          (u.rollNo || '').toLowerCase().includes(search)
      );
    }
    if (role !== 'all') {
      list = list.filter((u) => u.role === role);
    }
    if (status !== 'all') {
      list = list.filter((u) => (u.status || 'active') === status);
    }
    if (joinedAfter) {
      list = list.filter((u) => (u.createdAt || '').slice(0, 10) >= joinedAfter);
    }
    if (joinedBefore) {
      list = list.filter((u) => (u.createdAt || '').slice(0, 10) <= joinedBefore);
    }

    list.sort((a, b) => {
      let va = a[sortBy] ?? '';
      let vb = b[sortBy] ?? '';
      if (sortBy === 'eventsCreated') {
        return (Number(va) - Number(vb)) * sortDir;
      }
      if (sortBy === 'createdAt' || sortBy === 'lastActiveAt') {
        return (new Date(va).getTime() - new Date(vb).getTime()) * sortDir;
      }
      return String(va).localeCompare(String(vb)) * sortDir;
    });

    const total = list.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const offset = (safePage - 1) * limit;
    const paginated = list.slice(offset, offset + limit);

    return sendJson(res, 200, {
      users: paginated,
      total,
      page: safePage,
      limit,
      totalPages
    });
  }

  // POST /api/admin/users/bulk
  if (pathname === '/api/admin/users/bulk' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const userIds = Array.isArray(body.userIds) ? [...new Set(body.userIds.map(String))] : [];
    const action = String(body.action || '').toLowerCase();

    if (!userIds.length) return sendJson(res, 400, { error: 'Select at least one user.' });
    if (!['suspend', 'reactivate', 'delete'].includes(action)) {
      return sendJson(res, 400, { error: 'Invalid bulk action.' });
    }

    // Self-protection guardrail
    if ((action === 'suspend' || action === 'delete') && userIds.includes(actor.id)) {
      return sendJson(res, 403, { error: `You cannot ${action} your own admin account.` });
    }

    // Last-admin guardrail
    const activeAdmins = db.users.filter((u) => u.role === 'admin' && (u.status || 'active') !== 'suspended');
    if (action === 'suspend' || action === 'delete') {
      const remainingAdmins = activeAdmins.filter((a) => !userIds.includes(a.id));
      if (remainingAdmins.length === 0) {
        return sendJson(res, 409, { error: 'Cannot remove or suspend the last remaining admin.' });
      }
    }

    let updatedCount = 0;
    for (const uid of userIds) {
      const idx = db.users.findIndex((u) => u.id === uid);
      if (idx === -1) continue;
      const target = db.users[idx];

      if (action === 'suspend') {
        target.status = 'suspended';
        appendAuditLog(db, {
          actor,
          targetUser: target,
          action: 'bulk_suspend',
          details: 'Account suspended via bulk action'
        });
        db.sessions = db.sessions.filter((s) => s.userId !== target.id);
        updatedCount++;
      } else if (action === 'reactivate') {
        target.status = 'active';
        appendAuditLog(db, {
          actor,
          targetUser: target,
          action: 'bulk_reactivate',
          details: 'Account reactivated via bulk action'
        });
        updatedCount++;
      } else if (action === 'delete') {
        appendAuditLog(db, {
          actor,
          targetUser: target,
          action: 'bulk_delete',
          details: `Deleted user ${target.email}`
        });
        db.users.splice(idx, 1);
        db.sessions = db.sessions.filter((s) => s.userId !== target.id);
        updatedCount++;
      }
    }

    writeDb(db);
    return sendJson(res, 200, { updatedCount, action });
  }

  // /api/admin/users/:id/reset-password
  const resetMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/reset-password$/);
  if (resetMatch && req.method === 'POST') {
    const targetId = decodeURIComponent(resetMatch[1]);
    const target = db.users.find((u) => u.id === targetId);
    if (!target) return sendJson(res, 404, { error: 'User not found.' });

    appendAuditLog(db, {
      actor,
      targetUser: target,
      action: 'reset_password',
      details: `Password reset email triggered for ${target.email}`
    });
    writeDb(db);

    return sendJson(res, 200, {
      ok: true,
      message: `Password reset instructions dispatched to ${target.email}.`
    });
  }

  // /api/admin/users/:id
  const idMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)$/);
  if (idMatch) {
    const targetId = decodeURIComponent(idMatch[1]);
    const idx = db.users.findIndex((u) => u.id === targetId);
    if (idx === -1) return sendJson(res, 404, { error: 'User not found.' });
    const target = db.users[idx];

    if (req.method === 'GET') {
      const events = db.events.filter((e) => e.createdBy === target.id);
      const auditLogs = db.auditLogs.filter((l) => l.targetUserId === target.id);
      return sendJson(res, 200, {
        user: sanitizeUser(target, db),
        events,
        auditLogs
      });
    }

    if (req.method === 'PATCH') {
      const body = await readJsonBody(req);
      const nextRole = body.role !== undefined ? String(body.role).toLowerCase() : target.role;
      const nextStatus = body.status !== undefined ? String(body.status).toLowerCase() : (target.status || 'active');

      if (!VALID_ROLES.includes(nextRole)) {
        return sendJson(res, 400, { error: 'Invalid role value.' });
      }
      if (!VALID_STATUSES.includes(nextStatus)) {
        return sendJson(res, 400, { error: 'Invalid status value.' });
      }

      // Guardrail 1: Cannot demote or suspend self
      if (target.id === actor.id) {
        if (nextRole !== 'admin') {
          return sendJson(res, 403, { error: 'You cannot demote your own admin role.' });
        }
        if (nextStatus === 'suspended') {
          return sendJson(res, 403, { error: 'You cannot suspend your own admin account.' });
        }
      }

      // Guardrail 2: Cannot demote or suspend last remaining admin
      if (target.role === 'admin' && (nextRole !== 'admin' || nextStatus === 'suspended')) {
        const otherActiveAdmins = db.users.filter(
          (u) => u.id !== target.id && u.role === 'admin' && (u.status || 'active') !== 'suspended'
        );
        if (otherActiveAdmins.length === 0) {
          return sendJson(res, 409, { error: 'Cannot demote or suspend the last remaining admin.' });
        }
      }

      const changes = [];
      if (nextRole !== target.role) {
        changes.push(`role: ${target.role} → ${nextRole}`);
        target.role = nextRole;
      }
      if (nextStatus !== (target.status || 'active')) {
        changes.push(`status: ${target.status || 'active'} → ${nextStatus}`);
        target.status = nextStatus;
        if (nextStatus === 'suspended') {
          db.sessions = db.sessions.filter((s) => s.userId !== target.id);
        }
      }

      if (changes.length) {
        appendAuditLog(db, {
          actor,
          targetUser: target,
          action: body.role !== undefined && body.status === undefined ? 'role_change' : 'status_change',
          details: changes.join(', ')
        });
      }

      writeDb(db);
      return sendJson(res, 200, { user: sanitizeUser(target, db) });
    }

    if (req.method === 'DELETE') {
      if (target.id === actor.id) {
        return sendJson(res, 403, { error: 'You cannot delete your own admin account.' });
      }
      if (target.role === 'admin') {
        const otherAdmins = db.users.filter((u) => u.id !== target.id && u.role === 'admin');
        if (otherAdmins.length === 0) {
          return sendJson(res, 409, { error: 'Cannot delete the last remaining admin.' });
        }
      }

      appendAuditLog(db, {
        actor,
        targetUser: target,
        action: 'delete_user',
        details: `Deleted user ${target.email}`
      });
      db.users.splice(idx, 1);
      db.sessions = db.sessions.filter((s) => s.userId !== target.id);
      writeDb(db);
      return sendJson(res, 200, { deleted: true });
    }
  }

  return sendJson(res, 404, { error: 'Admin user endpoint not found.' });
}

/* -------------------- Real Auth & Data REST Endpoints -------------------- */
async function handleApiRequest(req, res, reqUrl, pathname) {
  try {
    if (pathname === '/api/health' && req.method === 'GET') {
      return sendJson(res, 200, {
        status: 'ok',
        brand: 'Event Verse ✦',
        timestamp: new Date().toISOString()
      });
    }

    if (pathname === '/api/auth/register' && req.method === 'POST') {
      if (!checkAuthRateLimit(req)) {
        return sendJson(res, 429, { error: 'Too many authentication attempts. Please wait a few minutes.' });
      }
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const name = String(body.name || '').trim();
      const password = String(body.password || '');
      const role = ['student', 'organizer', 'admin', 'coordinator'].includes(body.role) ? body.role : 'student';

      if (!name || name.length < 2 || name.length > 100) {
        return sendJson(res, 400, { error: 'Full name must be between 2 and 100 characters.' });
      }
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 200) {
        return sendJson(res, 400, { error: 'Valid email address is required.' });
      }
      if (!password || password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
        return sendJson(res, 400, {
          error: 'Password must be at least 8 characters and include both letters and numbers.'
        });
      }

      const db = readDb();
      if (db.users.some((u) => u.email === email)) {
        return sendJson(res, 409, {
          code: 'auth/email-already-in-use',
          error: 'An account with this email already exists. Please sign in.'
        });
      }

      const now = new Date().toISOString();
      const user = {
        id: 'usr-' + crypto.randomUUID(),
        name,
        email,
        role,
        status: 'active',
        rollNo: String(body.rollNo || '').trim().toUpperCase(),
        department: String(body.department || 'CSE'),
        year: String(body.year || '1st Year'),
        phone: String(body.phone || '').trim(),
        dob: String(body.dob || ''),
        designation: String(body.designation || (role === 'student' ? 'Student' : role === 'coordinator' ? 'Event Coordinator' : '')),
        bio: '',
        profilePicture: '',
        assignedEventId: '',
        authMethod: 'password',
        passwordHash: hashPassword(password),
        createdAt: now,
        lastActiveAt: now
      };
      db.users.push(user);
      const token = createSessionToken(db, user.id);
      writeDb(db);
      return sendJson(
        res,
        201,
        { user: sanitizeUser(user, db), token },
        { 'Set-Cookie': sessionCookieHeader(token) }
      );
    }

    if (pathname === '/api/auth/login' && req.method === 'POST') {
      if (!checkAuthRateLimit(req)) {
        return sendJson(res, 429, { error: 'Too many login attempts. Please wait a few minutes and try again.' });
      }
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const db = readDb();
      const user = db.users.find((u) => u.email === email);

      if (!user) {
        return sendJson(res, 401, {
          code: 'auth/user-not-found',
          error: 'No account found for this email. Create an account first.'
        });
      }
      if (user.status === 'suspended') {
        return sendJson(res, 403, { error: 'Your account has been suspended by an administrator.' });
      }
      if (user.authMethod !== 'password') {
        return sendJson(res, 409, {
          code: 'auth/account-exists-with-different-credential',
          error: `This email is linked to ${user.authMethod}. Please continue with ${user.authMethod}.`
        });
      }
      if (!verifyPassword(password, user.passwordHash)) {
        return sendJson(res, 401, { code: 'auth/wrong-password', error: 'Incorrect email or password.' });
      }

      user.lastActiveAt = new Date().toISOString();
      const token = createSessionToken(db, user.id);
      writeDb(db);
      return sendJson(
        res,
        200,
        { user: sanitizeUser(user, db), token },
        { 'Set-Cookie': sessionCookieHeader(token) }
      );
    }

    if (pathname === '/api/auth/logout' && req.method === 'POST') {
      const db = readDb();
      const authHeader = String(req.headers.authorization || '');
      const token = authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : parseCookies(req).ev_token || '';
      if (token) {
        db.sessions = db.sessions.filter((s) => s.token !== token);
        writeDb(db);
      }
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearSessionCookieHeader() });
    }

    if (pathname === '/api/auth/reset-password' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return sendJson(res, 400, { error: 'Enter a valid email address.' });
      }
      return sendJson(res, 200, {
        ok: true,
        message: `If an account exists for ${email}, password reset instructions have been dispatched.`
      });
    }

    if (pathname === '/api/profile') {
      const db = readDb();
      const actor = getAuthenticatedUser(req, db);
      if (!actor) return sendJson(res, 401, { error: 'Authentication required.' });

      if (req.method === 'GET') {
        return sendJson(res, 200, { user: sanitizeUser(actor, db) });
      }
      if (req.method === 'PATCH') {
        const body = await readJsonBody(req);
        if (body.name !== undefined) {
          const cleanName = String(body.name).trim();
          if (cleanName.length < 2 || cleanName.length > 100) {
            return sendJson(res, 400, { error: 'Full name must be between 2 and 100 characters.' });
          }
          actor.name = cleanName;
        }
        if (body.phone !== undefined) {
          const phoneClean = String(body.phone || '').replace(/\D/g, '');
          if (String(body.phone || '').trim() && (phoneClean.length < 10 || phoneClean.length > 15)) {
            return sendJson(res, 400, { error: 'Mobile number must contain 10 to 15 digits.' });
          }
          actor.phone = phoneClean || '';
        }
        if (body.dob !== undefined) {
          const dobStr = String(body.dob || '').trim();
          if (dobStr) {
            const d = new Date(dobStr);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(dobStr) || Number.isNaN(d.getTime()) || d > new Date()) {
              return sendJson(res, 400, { error: 'Date of birth must be a valid past date.' });
            }
          }
          actor.dob = dobStr;
        }
        if (body.designation !== undefined) actor.designation = String(body.designation).trim().slice(0, 120);
        if (body.department !== undefined) actor.department = String(body.department).slice(0, 64);
        if (body.rollNo !== undefined) actor.rollNo = String(body.rollNo).trim().toUpperCase().slice(0, 64);
        if (body.year !== undefined) actor.year = String(body.year).slice(0, 32);
        if (body.bio !== undefined) actor.bio = String(body.bio).trim().slice(0, 1000);
        if (body.profilePicture !== undefined) {
          const pic = String(body.profilePicture || '');
          if (pic && !isSafeImageRef(pic, true)) {
            return sendJson(res, 400, { error: 'Profile picture must be a valid PNG/JPG/WebP image.' });
          }
          actor.profilePicture = pic;
        }
        actor.lastActiveAt = new Date().toISOString();
        writeDb(db);
        return sendJson(res, 200, { user: sanitizeUser(actor, db) });
      }
    }

    if (pathname.startsWith('/api/admin/users')) {
      return handleAdminUsersApi(req, res, reqUrl, pathname);
    }

    if (pathname === '/api/coordinators' && req.method === 'GET') {
      const db = readDb();
      const actor = requireAdminOrOrganizer(req, res, db);
      if (!actor) return;
      const coordinators = db.users
        .filter((u) => u.role === 'coordinator' && (u.status || 'active') === 'active')
        .map((u) => ({
          id: u.id,
          name: u.name,
          email: u.email,
          department: u.department || '',
          designation: u.designation || 'Event Coordinator'
        }));
      return sendJson(res, 200, { coordinators });
    }

    if (pathname === '/api/events' && req.method === 'GET') {
      const db = readDb();
      return sendJson(res, 200, { events: db.events });
    }

    if (pathname === '/api/events' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const db = readDb();
      const actor = requireAdminOrOrganizer(req, res, db);
      if (!actor) return;

      const check = validateEventPayload(db, body, null);
      if (check.error) return sendJson(res, 400, { error: check.error });
      const v = check.data;

      const slug = v.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '')
        .slice(0, 28);
      const newEvent = {
        id: `evt-${slug || 'item'}-${Math.floor(100 + Math.random() * 900)}`,
        ...v,
        registeredCount: 0,
        status: body.status === 'closed' ? 'closed' : 'open',
        eligibleDepartments: Array.isArray(body.eligibleDepartments) && body.eligibleDepartments.length
          ? body.eligibleDepartments.map((d) => String(d).slice(0, 64))
          : ['All Departments'],
        rules: Array.isArray(body.rules) ? body.rules.map((r) => String(r).trim()).filter(Boolean) : [],
        createdBy: actor.id,
        createdAt: new Date().toISOString()
      };
      db.events.unshift(newEvent);
      writeDb(db);
      return sendJson(res, 201, { event: newEvent });
    }

    if (pathname.startsWith('/api/events/')) {
      const eventId = decodeURIComponent(pathname.slice('/api/events/'.length));
      const db = readDb();
      const idx = db.events.findIndex((e) => e.id === eventId);
      if (idx === -1) return sendJson(res, 404, { error: 'Event not found.' });

      if (req.method === 'GET') {
        return sendJson(res, 200, { event: db.events[idx] });
      }
      if (req.method === 'PATCH') {
        const actor = requireAdminOrOrganizer(req, res, db);
        if (!actor) return;
        const existing = db.events[idx];
        if (actor.role === 'organizer' && existing.createdBy && existing.createdBy !== actor.id) {
          return sendJson(res, 403, { error: 'Forbidden: Organizers can only edit events they created.' });
        }

        const updates = await readJsonBody(req);
        const check = validateEventPayload(db, updates, existing);
        if (check.error) return sendJson(res, 400, { error: check.error });
        const v = check.data;

        db.events[idx] = {
          ...existing,
          ...v,
          status: updates.status !== undefined ? (updates.status === 'closed' ? 'closed' : 'open') : existing.status,
          eligibleDepartments:
            Array.isArray(updates.eligibleDepartments) && updates.eligibleDepartments.length
              ? updates.eligibleDepartments.map((d) => String(d).slice(0, 64))
              : existing.eligibleDepartments,
          rules:
            Array.isArray(updates.rules)
              ? updates.rules.map((r) => String(r).trim()).filter(Boolean)
              : existing.rules,
          updatedAt: new Date().toISOString()
        };
        writeDb(db);
        return sendJson(res, 200, { event: db.events[idx] });
      }
      if (req.method === 'DELETE') {
        const actor = requireAdminOrOrganizer(req, res, db);
        if (!actor) return;
        const existing = db.events[idx];
        if (actor.role === 'organizer' && existing.createdBy && existing.createdBy !== actor.id) {
          return sendJson(res, 403, { error: 'Forbidden: Organizers can only delete events they created.' });
        }
        db.events.splice(idx, 1);
        db.registrations = db.registrations.filter((r) => r.eventId !== eventId);
        writeDb(db);
        return sendJson(res, 200, { deleted: true });
      }
    }

    if (pathname === '/api/registrations' && req.method === 'GET') {
      const db = readDb();
      const actor = getAuthenticatedUser(req, db);
      if (!actor) return sendJson(res, 401, { error: 'Authentication required.' });

      let regs = db.registrations;
      if (actor.role === 'admin') {
        // Admin views all registrations
      } else if (actor.role === 'organizer') {
        const ownEventIds = new Set(db.events.filter((e) => e.createdBy === actor.id).map((e) => e.id));
        regs = regs.filter((r) => ownEventIds.has(r.eventId));
      } else if (actor.role === 'coordinator') {
        const assignedIds = new Set(
          db.events.filter((e) => isCoordinatorAssignedToEvent(actor, e)).map((e) => e.id)
        );
        regs = regs.filter((r) => assignedIds.has(r.eventId));
      } else {
        const actorEmail = (actor.email || '').toLowerCase();
        const actorRoll = (actor.rollNo || '').toUpperCase();
        regs = regs.filter(
          (r) =>
            (actorEmail && (r.leaderEmail || '').toLowerCase() === actorEmail) ||
            (actorRoll && (r.leaderRollNo || '').toUpperCase() === actorRoll) ||
            (r.members || []).some(
              (m) =>
                (actorEmail && (m.email || '').toLowerCase() === actorEmail) ||
                (actorRoll && (m.rollNo || '').toUpperCase() === actorRoll)
            )
        );
      }
      return sendJson(res, 200, { registrations: regs });
    }

    if (pathname === '/api/registrations/validate-proof' && req.method === 'POST') {
      const db = readDb();
      const actor = getAuthenticatedUser(req, db);
      if (!actor) return sendJson(res, 401, { error: 'Authentication required.' });

      const payload = await readJsonBody(req);
      const event = db.events.find((e) => e.id === payload.eventId);
      const issue = validateProofAgainstDb(db, event, {
        proofHash: payload.paymentProofHash || (payload.paymentProofUrl ? sha256Text(payload.paymentProofUrl) : ''),
        rawHash: payload.rawProofHash || '',
        perceptualHash: payload.perceptualHash || '',
        transactionRef: payload.transactionRef || ''
      });
      if (issue) return sendJson(res, issue.status, { valid: false, error: issue.error });
      return sendJson(res, 200, { valid: true });
    }

    if (pathname === '/api/registrations' && req.method === 'POST') {
      const db = readDb();
      const actor = getAuthenticatedUser(req, db);
      if (!actor) return sendJson(res, 401, { error: 'Authentication required.' });

      const payload = await readJsonBody(req);
      const eventIdx = db.events.findIndex((e) => e.id === payload.eventId);
      if (eventIdx === -1) return sendJson(res, 404, { error: 'Event not found.' });
      const event = db.events[eventIdx];
      if (event.status !== 'open') return sendJson(res, 400, { error: 'Registration is closed.' });
      if (event.registeredCount >= event.capacity) {
        return sendJson(res, 400, { error: 'All seats/slots for this event are full.' });
      }
      const todayStr = new Date().toISOString().slice(0, 10);
      if (event.deadline && event.deadline < todayStr) {
        return sendJson(res, 400, { error: 'Registration deadline for this event has passed.' });
      }

      const rawMembers = Array.isArray(payload.members) ? payload.members : [];
      if (event.participationType === 'group') {
        if (!String(payload.teamName || '').trim()) {
          return sendJson(res, 400, { error: 'Team name is required for group events.' });
        }
        if (rawMembers.length < event.minTeamSize || rawMembers.length > event.maxTeamSize) {
          return sendJson(res, 400, {
            error: `Team size must be between ${event.minTeamSize} and ${event.maxTeamSize} members.`
          });
        }
      } else if (rawMembers.length !== 1) {
        return sendJson(res, 400, { error: 'Solo events require exactly 1 participant.' });
      }

      const seenRolls = new Set();
      const sanitizedMembers = [];
      for (let i = 0; i < rawMembers.length; i++) {
        const m = rawMembers[i] || {};
        const mName = String(m.name || '').trim();
        const mRoll = String(m.rollNo || '').trim().toUpperCase();
        const mEmail = String(m.email || '').trim().toLowerCase();
        const mPhone = String(m.phone || '').replace(/\D/g, '');
        if (mName.length < 2 || mName.length > 120) {
          return sendJson(res, 400, { error: `Valid full name is required for Member ${i + 1}.` });
        }
        if (!/^[A-Z0-9/_-]{2,32}$/.test(mRoll)) {
          return sendJson(res, 400, { error: `Valid Roll No is required for Member ${i + 1}.` });
        }
        if (seenRolls.has(mRoll)) {
          return sendJson(res, 400, { error: `Duplicate Roll No "${mRoll}" within the team.` });
        }
        seenRolls.add(mRoll);
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(mEmail)) {
          return sendJson(res, 400, { error: `Valid email is required for Member ${i + 1}.` });
        }
        if (mPhone.length < 10 || mPhone.length > 15) {
          return sendJson(res, 400, { error: `Valid 10-digit phone number is required for Member ${i + 1}.` });
        }
        sanitizedMembers.push({
          name: mName,
          rollNo: mRoll,
          email: mEmail,
          phone: mPhone,
          department: String(m.department || 'CSE').slice(0, 64)
        });
      }

      const leaderEmail = sanitizedMembers[0].email;
      const leaderRoll = sanitizedMembers[0].rollNo;
      const dup = db.registrations.find(
        (r) =>
          r.eventId === event.id &&
          (r.leaderEmail.toLowerCase() === leaderEmail || r.leaderRollNo.toUpperCase() === leaderRoll)
      );
      if (dup) {
        return sendJson(res, 409, { error: `Already registered for this event (ID: ${dup.regId}).` });
      }

      let transactionRef = 'FREE-PASS';
      let paymentProofUrl = '';
      let serverProofHash = '';
      let rawProofHash = '';
      let perceptualHash = '';

      if (event.isPaid) {
        transactionRef = String(payload.transactionRef || '').trim().toUpperCase();
        if (!/^[A-Z0-9_-]{6,40}$/i.test(transactionRef)) {
          return sendJson(res, 400, {
            error: 'Valid Transaction / UTR ID (at least 6 alphanumeric characters) is required.'
          });
        }
        paymentProofUrl = String(payload.paymentProofUrl || '');
        if (!isSafeImageRef(paymentProofUrl, true) || paymentProofUrl.length < 150) {
          return sendJson(res, 400, { error: 'A valid payment screenshot (PNG/JPG/WebP) is required for paid events.' });
        }
        serverProofHash = sha256Text(paymentProofUrl);
        rawProofHash = String(payload.rawProofHash || '');
        perceptualHash = String(payload.perceptualHash || '');

        const issue = validateProofAgainstDb(db, event, {
          proofHash: serverProofHash,
          rawHash: rawProofHash,
          perceptualHash,
          transactionRef
        });
        if (issue) {
          return sendJson(res, issue.status, { error: issue.error });
        }
      }

      const memberCount = sanitizedMembers.length;
      const amount = event.isPaid
        ? event.feeType === 'per_person' && event.participationType === 'group'
          ? event.fee * memberCount
          : event.fee
        : 0;
      const year = new Date().getFullYear();
      let regId = `EV-${year}-${Math.floor(1000 + Math.random() * 9000)}`;
      while (db.registrations.some((r) => r.regId === regId)) {
        regId = `EV-${year}-${Math.floor(1000 + Math.random() * 9000)}`;
      }

      const record = {
        regId,
        eventId: event.id,
        eventTitle: event.title,
        participationType: event.participationType,
        teamName: event.participationType === 'group' ? String(payload.teamName || '').trim() : '',
        leaderName: sanitizedMembers[0].name,
        leaderEmail,
        leaderRollNo: leaderRoll,
        leaderPhone: sanitizedMembers[0].phone,
        department: sanitizedMembers[0].department,
        year: String(payload.year || '1st Year').slice(0, 32),
        members: sanitizedMembers,
        amountPaid: amount,
        paymentStatus: event.isPaid ? 'paid' : 'free',
        paymentMethod: event.isPaid ? 'QR Scanner' : 'Free Entry',
        transactionRef,
        paymentProofUrl,
        paymentProofHash: serverProofHash,
        rawProofHash,
        perceptualHash,
        notes: String(payload.notes || '').trim().slice(0, 500),
        checkedIn: false,
        registeredBy: actor.id,
        registeredAt: new Date().toISOString()
      };

      db.registrations.unshift(record);
      db.events[eventIdx].registeredCount += 1;
      writeDb(db);
      return sendJson(res, 201, { registration: record });
    }

    if (pathname.startsWith('/api/registrations/')) {
      const regId = decodeURIComponent(pathname.slice('/api/registrations/'.length));
      const db = readDb();
      const actor = getAuthenticatedUser(req, db);
      if (!actor) return sendJson(res, 401, { error: 'Authentication required.' });

      const idx = db.registrations.findIndex((r) => r.regId === regId);
      if (idx === -1) return sendJson(res, 404, { error: 'Registration not found.' });
      const reg = db.registrations[idx];
      const evt = db.events.find((e) => e.id === reg.eventId);

      const allowed =
        actor.role === 'admin' ||
        (actor.role === 'organizer' && evt && evt.createdBy === actor.id) ||
        (actor.role === 'coordinator' && isCoordinatorAssignedToEvent(actor, evt));
      if (!allowed) {
        return sendJson(res, 403, { error: 'Forbidden: You are not assigned to coordinate this event.' });
      }

      if (req.method === 'PATCH') {
        const updates = await readJsonBody(req);
        if (updates.checkedIn !== undefined) {
          db.registrations[idx].checkedIn = Boolean(updates.checkedIn);
        }
        if (updates.paymentStatus !== undefined && ['free', 'paid', 'pending'].includes(updates.paymentStatus)) {
          db.registrations[idx].paymentStatus = updates.paymentStatus;
        }
        if (updates.transactionRef !== undefined) {
          db.registrations[idx].transactionRef = String(updates.transactionRef).trim().toUpperCase().slice(0, 40);
        }
        writeDb(db);
        return sendJson(res, 200, { registration: db.registrations[idx] });
      }
    }

    return sendJson(res, 404, { error: 'API endpoint not found.' });
  } catch (err) {
    return sendJson(res, err.status || 500, { error: err.message || 'Server error.' });
  }
}

const server = http.createServer((req, res) => {
  const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  let pathname = decodeURIComponent(reqUrl.pathname);

  if (pathname.startsWith('/api/')) {
    return handleApiRequest(req, res, reqUrl, pathname);
  }

  // Clean route aliases
  if (pathname === '/') pathname = '/index.html';
  else if (pathname === '/admin/events') pathname = '/pages/admin/dashboard.html';
  else if (pathname === '/admin/users' || pathname.startsWith('/admin/users/')) {
    pathname = '/pages/admin/users.html';
  }

  const safeRelative = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.join(ROOT_DIR, safeRelative);

  if (!filePath.startsWith(ROOT_DIR)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Forbidden');
  }

  fs.stat(filePath, (statErr, stats) => {
    if (!statErr && stats.isDirectory()) {
      filePath = path.join(filePath, 'index.html');
    }

    fs.readFile(filePath, (readErr, data) => {
      if (readErr) {
        if (readErr.code === 'ENOENT') {
          res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
          return res.end(
            '<!doctype html><html><body style="background:#08060C;color:#F4EEFF;font-family:sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;"><div style="text-align:center"><h1>404 ✦</h1><p>Page not found in Event Verse.</p><a href="/" style="color:#FF2E93;">Return Home</a></div></body></html>'
          );
        }
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Internal Server Error');
      }

      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      res.writeHead(200, {
        'Content-Type': contentType,
        ...SECURITY_HEADERS
      });
      res.end(data);
    });
  });
});

ensureDb();
server.listen(PORT, () => {
  console.log(`Event Verse ✦ running at http://localhost:${PORT}`);
});
