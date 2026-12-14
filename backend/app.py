"""
app.py — Event Verse ✦ Python + MySQL Serverless & Local Backend
Compatible with Vercel Python Serverless Functions (BaseHTTPRequestHandler)
and local development via ThreadingHTTPServer.
"""

import hashlib
import hmac
import json
import mimetypes
import os
import re
import secrets
import threading
import time
import urllib.parse
import uuid
from datetime import datetime, timedelta, timezone
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler
from pathlib import Path

from db import check_health, ensure_schema_ready, get_connection, init_schema

ROOT_DIR = Path(__file__).resolve().parent.parent
PORT = int(os.environ.get('PORT', '5000'))
_EPHEMERAL_SECRET = secrets.token_hex(32)


def get_secret_key() -> str:
    return (os.environ.get('APP_SECRET_KEY') or os.environ.get('SECRET_KEY') or _EPHEMERAL_SECRET).strip()


def sign_session_token(raw_token: str) -> str:
    sig = hmac.new(get_secret_key().encode('utf-8'), raw_token.encode('utf-8'), hashlib.sha256).hexdigest()[:24]
    return f'{raw_token}.{sig}'


def normalize_api_path(raw_path: str) -> tuple[str, dict]:
    parsed = urllib.parse.urlparse(raw_path or '/')
    pathname = urllib.parse.unquote(parsed.path or '/')
    qs = urllib.parse.parse_qs(parsed.query)
    if pathname == '/api/index' and '__path' in qs:
        sub = '/' + str(qs['__path'][0]).lstrip('/')
        pathname = sub if sub.startswith('/api/') else f'/api{sub}'
    elif pathname.startswith('/api/index/'):
        pathname = '/api/' + pathname[len('/api/index/'):]
    elif pathname != '/' and not pathname.startswith('/api/') and not (ROOT_DIR / pathname.lstrip('/')).exists():
        # Handle Vercel rewrites where /api prefix may be stripped before hitting backend root
        if pathname in ('/health', '/profile', '/coordinators', '/events', '/registrations') or pathname.startswith(('/auth/', '/events/', '/registrations/', '/admin/users')):
            pathname = f'/api{pathname}'
    return pathname, qs


def utc_now():
    return datetime.now(timezone.utc).replace(tzinfo=None)


def iso_str(dt):
    if dt is None:
        return None
    if isinstance(dt, str):
        return dt
    return dt.replace(tzinfo=timezone.utc).isoformat().replace('+00:00', 'Z')


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac('sha256', password.encode('utf-8'), salt.encode('utf-8'), 120_000)
    return f'{salt}:{dk.hex()}'


def verify_password(password: str, stored: str) -> bool:
    if not stored or ':' not in stored:
        return False
    salt, digest_hex = stored.split(':', 1)
    dk = hashlib.pbkdf2_hmac('sha256', password.encode('utf-8'), salt.encode('utf-8'), 120_000)
    return hmac.compare_digest(dk.hex(), digest_hex)


def row_to_user(row):
    if not row:
        return None
    return {
        'id': row['id'],
        'name': row['name'],
        'email': row['email'],
        'role': row['role'],
        'status': row['status'],
        'rollNo': row.get('roll_no') or '',
        'department': row.get('department') or 'CSE',
        'year': row.get('year') or '1st Year',
        'phone': row.get('phone') or '',
        'dob': str(row['dob']) if row.get('dob') else '',
        'designation': row.get('designation') or '',
        'bio': row.get('bio') or '',
        'profilePicture': row.get('profile_picture') or '',
        'assignedEventId': row.get('assigned_event_id') or 'all',
        'authMethod': row.get('auth_method') or 'password',
        'eventsCreated': int(row.get('events_created', 0) or 0),
        'createdAt': iso_str(row.get('created_at')),
        'lastActiveAt': iso_str(row.get('last_active_at')),
    }


def row_to_event(row):
    if not row:
        return None
    depts = row.get('eligible_departments')
    rules = row.get('rules')
    if isinstance(depts, str):
        depts = json.loads(depts)
    if isinstance(rules, str):
        rules = json.loads(rules)
    return {
        'id': row['id'],
        'title': row['title'],
        'category': row['category'],
        'description': row['description'],
        'date': str(row['event_date']),
        'time': row['event_time'],
        'deadline': str(row['deadline']),
        'venue': row['venue'],
        'organizer': row['organizer'],
        'participationType': row['participation_type'],
        'minTeamSize': int(row['min_team_size']),
        'maxTeamSize': int(row['max_team_size']),
        'isPaid': bool(row['is_paid']),
        'fee': int(row['fee']),
        'feeType': row['fee_type'],
        'capacity': int(row['capacity']),
        'registeredCount': int(row['registered_count']),
        'status': row['status'],
        'eligibleDepartments': depts or ['All Departments'],
        'rules': rules or [],
        'posterUrl': row.get('poster_url') or '',
        'upiId': row.get('upi_id') or '',
        'paymentQrUrl': row.get('payment_qr_url') or '',
        'paymentQrHash': row.get('payment_qr_hash') or '',
        'paymentQrDHash': row.get('payment_qr_dhash') or '',
        'coordinatorIds': json.loads(row['coordinator_ids']) if isinstance(row.get('coordinator_ids'), str) else (row.get('coordinator_ids') or []),
        'assignedCoordinators': json.loads(row['assigned_coordinators']) if isinstance(row.get('assigned_coordinators'), str) else (row.get('assigned_coordinators') or []),
        'createdBy': row.get('created_by'),
        'createdAt': iso_str(row.get('created_at')),
    }


SECURITY_HEADERS = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': (
        "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; "
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
        "font-src 'self' data: https://fonts.gstatic.com; "
        "img-src 'self' data: https: http:; connect-src 'self'; "
        "object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
    ),
}

_AUTH_RATE_LOCK = threading.Lock()
_AUTH_RATE_BUCKET = {}


def check_auth_rate_limit(ip_addr: str) -> bool:
    now = time.time()
    window = 300.0
    with _AUTH_RATE_LOCK:
        entries = [ts for ts in _AUTH_RATE_BUCKET.get(ip_addr, []) if now - ts < window]
        if len(entries) >= 25:
            _AUTH_RATE_BUCKET[ip_addr] = entries
            return False
        entries.append(now)
        _AUTH_RATE_BUCKET[ip_addr] = entries
        return True


def is_safe_image_ref(val: str, allow_raster_data_only: bool = False) -> bool:
    s = str(val or '').strip()
    if not s:
        return True
    if re.match(r'^data:image/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$', s, re.IGNORECASE):
        return len(s) <= 2_500_000
    if allow_raster_data_only:
        return False
    if re.match(r'^data:image/svg\+xml(;base64)?,', s, re.IGNORECASE):
        return len(s) <= 512_000
    if re.match(r'^(https?://[^\s"\'<>]+|(\.\.?/|/)?assets/[a-zA-Z0-9._/-]+)$', s, re.IGNORECASE):
        return len(s) <= 2048
    return False


def is_coordinator_assigned_to_event(actor: dict, ev: dict) -> bool:
    if not actor or not ev:
        return False
    raw_cids = ev.get('coordinator_ids')
    cids = json.loads(raw_cids) if isinstance(raw_cids, str) else (raw_cids or [])
    if cids:
        return actor['id'] in cids
    assigned = actor.get('assigned_event_id') or ''
    return bool(assigned and assigned != 'all' and assigned == ev['id'])


def resolve_event_coordinators(cur, raw_ids):
    ids = []
    if isinstance(raw_ids, list):
        seen = set()
        for x in raw_ids:
            uid = str(x or '').strip()
            if uid and uid not in seen:
                seen.add(uid)
                ids.append(uid)
    coordinators = []
    for uid in ids:
        cur.execute('SELECT id, name, email, role, status, department, designation FROM users WHERE id = %s', (uid,))
        u = cur.fetchone()
        if not u or u.get('status') == 'suspended' or u.get('role') not in ('coordinator', 'organizer'):
            return None, None, f'Invalid or inactive coordinator selected ({uid}).'
        coordinators.append({
            'id': u['id'],
            'name': u['name'],
            'email': u['email'],
            'department': u.get('department') or '',
            'designation': u.get('designation') or 'Event Coordinator',
        })
    return [c['id'] for c in coordinators], coordinators, None


def validate_event_payload(cur, body, existing=None):
    ex = existing or {}
    title = str(body.get('title') if 'title' in body else ex.get('title', '')).strip()
    category = str(body.get('category') if 'category' in body else ex.get('category', 'Technical')).strip()
    organizer = str(body.get('organizer') if 'organizer' in body else ex.get('organizer', '')).strip()
    description = str(body.get('description') if 'description' in body else ex.get('description', '')).strip()
    venue = str(body.get('venue') if 'venue' in body else ex.get('venue', '')).strip()
    ev_date = str(body.get('date') if 'date' in body else ex.get('event_date', '')).strip()
    ev_time = str(body.get('time') if 'time' in body else ex.get('event_time', '10:00')).strip()
    deadline = str(body.get('deadline') if 'deadline' in body else (ex.get('deadline') or ev_date)).strip()

    if not (3 <= len(title) <= 160):
        return None, 'Event title must be between 3 and 160 characters.'
    if not (2 <= len(organizer) <= 120):
        return None, 'Organizer name must be between 2 and 120 characters.'
    if not (10 <= len(description) <= 4000):
        return None, 'Description must be between 10 and 4000 characters.'
    if not (2 <= len(venue) <= 160):
        return None, 'Venue must be between 2 and 160 characters.'
    if not re.match(r'^\d{4}-\d{2}-\d{2}$', ev_date) or not re.match(r'^\d{4}-\d{2}-\d{2}$', deadline):
        return None, 'Valid event date and deadline (YYYY-MM-DD) are required.'
    if deadline > ev_date:
        return None, 'Registration deadline cannot be later than the event date.'
    if not re.match(r'^\d{2}:\d{2}$', ev_time):
        return None, 'Valid start time (HH:MM) is required.'

    ptype = body.get('participationType') if 'participationType' in body else ex.get('participation_type', 'solo')
    is_group = ptype == 'group'
    min_team = int(body.get('minTeamSize') if 'minTeamSize' in body else (ex.get('min_team_size') or 2)) if is_group else 1
    max_team = int(body.get('maxTeamSize') if 'maxTeamSize' in body else (ex.get('max_team_size') or 4)) if is_group else 1
    if is_group and (min_team < 2 or max_team < min_team or max_team > 20):
        return None, 'Team sizes must be whole numbers with 2 <= min <= max <= 20.'

    capacity = int(body.get('capacity') if 'capacity' in body else (ex.get('capacity') or 50))
    if capacity < 1 or capacity > 50000:
        return None, 'Capacity must be between 1 and 50,000.'
    if existing and capacity < int(ex.get('registered_count') or 0):
        return None, f"Capacity cannot be lower than current registrations ({ex['registered_count']})."

    is_paid = bool(body.get('isPaid')) if 'isPaid' in body else bool(ex.get('is_paid'))
    fee = int(body.get('fee') if 'fee' in body else (ex.get('fee') or 0)) if is_paid else 0
    upi_id = str(body.get('upiId') if 'upiId' in body else (ex.get('upi_id') or '')).strip() if is_paid else ''
    qr_url = str(body.get('paymentQrUrl') if 'paymentQrUrl' in body else (ex.get('payment_qr_url') or '')) if is_paid else ''
    if is_paid:
        if fee < 1 or fee > 100000:
            return None, 'Paid event fee must be between ₹1 and ₹1,00,000.'
        if upi_id and not re.match(r'^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,32}$', upi_id):
            return None, 'Invalid UPI ID format (expected example@bank).'
        if not qr_url or not is_safe_image_ref(qr_url, True) or len(qr_url) < 150:
            return None, 'A valid Payment QR screenshot (PNG/JPG/WebP) is required for paid events.'

    poster_url = str(body.get('posterUrl') if 'posterUrl' in body else (ex.get('poster_url') or '')).strip()
    if poster_url and not is_safe_image_ref(poster_url, False):
        return None, 'Poster image URL or upload format is invalid.'

    ex_cids = ex.get('coordinator_ids')
    if isinstance(ex_cids, str):
        ex_cids = json.loads(ex_cids)
    raw_cids = body.get('coordinatorIds') if 'coordinatorIds' in body else (ex_cids or [])
    cids, coords, cerr = resolve_event_coordinators(cur, raw_cids)
    if cerr:
        return None, cerr

    return {
        'title': title,
        'category': category,
        'organizer': organizer,
        'description': description,
        'venue': venue,
        'date': ev_date,
        'time': ev_time,
        'deadline': deadline,
        'participationType': 'group' if is_group else 'solo',
        'minTeamSize': min_team,
        'maxTeamSize': max_team,
        'capacity': capacity,
        'isPaid': 1 if is_paid else 0,
        'fee': fee,
        'feeType': (body.get('feeType') if body.get('feeType') in ('per_team', 'per_person') else ex.get('fee_type', 'per_person')) if (is_paid and is_group) else 'per_person',
        'upiId': upi_id,
        'paymentQrUrl': qr_url,
        'paymentQrHash': str(body.get('paymentQrHash') or (sha256_text(qr_url) if qr_url else '')) if is_paid else '',
        'paymentQrDHash': str(body.get('paymentQrDHash') if 'paymentQrDHash' in body else (ex.get('payment_qr_dhash') or '')) if is_paid else '',
        'posterUrl': poster_url,
        'coordinatorIds': cids,
        'assignedCoordinators': coords,
    }, None


def sha256_text(value: str) -> str:
    return hashlib.sha256(str(value or '').encode('utf-8')).hexdigest()


def hamming_distance_hex(h1: str, h2: str) -> int:
    if not h1 or not h2 or len(h1) != len(h2):
        return 64
    try:
        return (int(h1, 16) ^ int(h2, 16)).bit_count()
    except Exception:
        return 64


def validate_proof_against_db(cur, event_row, proof_hash='', raw_hash='', perceptual_hash='', transaction_ref=''):
    if event_row and event_row.get('payment_qr_hash'):
        qr_hash = event_row.get('payment_qr_hash') or ''
        qr_dhash = event_row.get('payment_qr_dhash') or ''
        if (
            (proof_hash and proof_hash == qr_hash)
            or (raw_hash and raw_hash == qr_hash)
            or (perceptual_hash and qr_dhash and hamming_distance_hex(perceptual_hash, qr_dhash) <= 4)
        ):
            return 400, 'You uploaded the event payment QR code instead of your payment confirmation screenshot.'

    if proof_hash or raw_hash or perceptual_hash:
        cur.execute(
            'SELECT reg_id, payment_proof_hash, raw_proof_hash, perceptual_hash FROM registrations WHERE payment_proof_hash != "" OR raw_proof_hash != "" OR perceptual_hash != ""'
        )
        for existing in cur.fetchall():
            if (
                (proof_hash and existing.get('payment_proof_hash') == proof_hash)
                or (raw_hash and existing.get('raw_proof_hash') == raw_hash)
                or (
                    perceptual_hash
                    and existing.get('perceptual_hash')
                    and hamming_distance_hex(perceptual_hash, existing.get('perceptual_hash')) <= 3
                )
            ):
                return 409, 'This payment screenshot has already been used by another student. Duplicate receipts are not allowed.'

    utr = str(transaction_ref or '').strip().upper()
    if utr and utr not in ('FREE-PASS', 'PAY-AT-DESK'):
        cur.execute('SELECT reg_id FROM registrations WHERE UPPER(transaction_ref) = %s LIMIT 1', (utr,))
        if cur.fetchone():
            return 409, f'Transaction / UTR ID "{utr}" has already been used for another registration.'

    return None, None


def append_audit(cur, actor, target_id, target_email, action, details):
    cur.execute(
        """
        INSERT INTO audit_logs (id, actor_id, actor_name, actor_email, target_user_id, target_email, action, details, created_at)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (
            'aud-' + str(uuid.uuid4()),
            actor['id'],
            actor['name'],
            actor['email'],
            target_id,
            target_email,
            action,
            details,
            utc_now(),
        ),
    )


class EventVerseHandler(BaseHTTPRequestHandler):
    server_version = 'EventVersePython/2.0'

    def log_message(self, format, *args):
        print(f'[EventVerse] {self.address_string()} - {format % args}')

    def get_cors_headers(self):
        origin = (self.headers.get('Origin') or '').strip()
        raw_allowed = (os.environ.get('CORS_ALLOW_ORIGINS') or '*').strip()
        allowed_list = [o.strip().rstrip('/') for o in raw_allowed.split(',') if o.strip()]

        cors = {
            'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept, X-Requested-With',
            'Access-Control-Max-Age': '86400',
            'Vary': 'Origin',
        }
        if not origin:
            cors['Access-Control-Allow-Origin'] = '*'
            return cors

        normalized_origin = origin.rstrip('/')
        if '*' in allowed_list or normalized_origin in allowed_list:
            cors['Access-Control-Allow-Origin'] = origin
            cors['Access-Control-Allow-Credentials'] = 'true'
        return cors

    def make_session_cookie(self, token: str, clear: bool = False) -> str:
        proto = (self.headers.get('X-Forwarded-Proto') or 'http').split(',')[0].strip().lower()
        is_https = proto == 'https'
        origin = (self.headers.get('Origin') or '').strip()
        same_site = 'None' if (is_https and origin) else 'Lax'
        secure_attr = '; Secure' if is_https else ''
        if clear:
            return f'ev_token=; Path=/; HttpOnly; SameSite={same_site}{secure_attr}; Max-Age=0'
        return f'ev_token={urllib.parse.quote(token, safe="")}; Path=/; HttpOnly; SameSite={same_site}{secure_attr}; Max-Age={7 * 24 * 60 * 60}'

    def send_json(self, status_code, payload, extra_headers=None):
        body = json.dumps(payload).encode('utf-8')
        self.send_response(status_code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        for k, v in SECURITY_HEADERS.items():
            self.send_header(k, v)
        for k, v in self.get_cors_headers().items():
            self.send_header(k, v)
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header('Content-Length', '0')
        for k, v in SECURITY_HEADERS.items():
            self.send_header(k, v)
        for k, v in self.get_cors_headers().items():
            self.send_header(k, v)
        self.end_headers()

    def read_json_body(self):
        length = int(self.headers.get('Content-Length', '0') or '0')
        if length <= 0:
            return {}
        if length > 5 * 1024 * 1024:
            raise ValueError('Payload too large.')
        raw = self.rfile.read(length).decode('utf-8')
        return json.loads(raw) if raw else {}

    def get_origin(self):
        proto = (self.headers.get('X-Forwarded-Proto') or 'http').split(',')[0].strip()
        host = self.headers.get('Host') or f'localhost:{PORT}'
        return f'{proto}://{host}'

    def get_auth_token(self):
        auth = self.headers.get('Authorization', '')
        if auth.startswith('Bearer '):
            return auth[7:].strip()
        cookie_hdr = self.headers.get('Cookie', '')
        if cookie_hdr:
            cookie = SimpleCookie()
            cookie.load(cookie_hdr)
            if 'ev_token' in cookie:
                return cookie['ev_token'].value
        return ''

    def get_authenticated_user(self, cur):
        token = self.get_auth_token()
        if not token:
            return None
        cur.execute(
            """
            SELECT u.* FROM sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token = %s AND s.expires_at > %s
            """,
            (token, utc_now()),
        )
        user = cur.fetchone()
        if not user or user.get('status') == 'suspended':
            return None
        return user

    def require_admin_or_organizer(self, cur):
        actor = self.get_authenticated_user(cur)
        if not actor:
            self.send_json(401, {'error': 'Authentication required.'})
            return None
        if actor['role'] not in ('admin', 'organizer'):
            self.send_json(403, {'error': 'Forbidden: Administrator or Organizer privileges required.'})
            return None
        return actor

    def require_admin(self, cur):
        actor = self.get_authenticated_user(cur)
        if not actor:
            self.send_json(401, {'error': 'Authentication required.'})
            return None
        if actor['role'] != 'admin':
            self.send_json(403, {'error': 'Forbidden: Administrator privileges required.'})
            return None
        if actor['status'] == 'suspended':
            self.send_json(403, {'error': 'Forbidden: Account is suspended.'})
            return None
        return actor

    def do_GET(self):
        pathname, qs = normalize_api_path(self.path)

        if pathname.startswith('/api/'):
            return self.handle_api_get(pathname, qs)

        if pathname == '/':
            pathname = '/index.html'
        elif pathname == '/admin/events':
            pathname = '/pages/admin/dashboard.html'
        elif pathname == '/admin/users' or pathname.startswith('/admin/users/'):
            pathname = '/pages/admin/users.html'

        rel = pathname.lstrip('/')
        file_path = (ROOT_DIR / rel).resolve()
        if not str(file_path).startswith(str(ROOT_DIR)):
            self.send_error(403)
            return
        if file_path.is_dir():
            file_path = file_path / 'index.html'
        if not file_path.exists():
            return self.send_json(404, {'error': 'Route not found.'})

        mime, _ = mimetypes.guess_type(str(file_path))
        data = file_path.read_bytes()
        self.send_response(200)
        self.send_header('Content-Type', mime or 'application/octet-stream')
        self.send_header('Content-Length', str(len(data)))
        for k, v in SECURITY_HEADERS.items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        pathname, _ = normalize_api_path(self.path)
        self.handle_api_write('POST', pathname)

    def do_PUT(self):
        pathname, _ = normalize_api_path(self.path)
        self.handle_api_write('PUT', pathname)

    def do_PATCH(self):
        pathname, _ = normalize_api_path(self.path)
        self.handle_api_write('PATCH', pathname)

    def do_DELETE(self):
        pathname, _ = normalize_api_path(self.path)
        self.handle_api_write('DELETE', pathname)

    def handle_api_get(self, pathname, qs):
        if pathname == '/api/health':
            ok, db_err = check_health()
            return self.send_json(
                200 if ok else 503,
                {
                    'status': 'ok' if ok else 'db_error',
                    'brand': 'Event Verse ✦',
                    'database': 'mysql',
                    'mysqlConnected': ok,
                    'error': db_err,
                },
            )

        try:
            ensure_schema_ready()
            with get_connection() as conn:
                with conn.cursor() as cur:
                    if pathname == '/api/profile':
                        actor = self.get_authenticated_user(cur)
                        if not actor:
                            return self.send_json(401, {'error': 'Authentication required.'})
                        return self.send_json(200, {'user': row_to_user(actor)})

                    if pathname == '/api/coordinators':
                        actor = self.require_admin_or_organizer(cur)
                        if not actor:
                            return
                        cur.execute(
                            """
                            SELECT id, name, email, department, designation
                            FROM users
                            WHERE role = 'coordinator' AND status = 'active'
                            ORDER BY name ASC
                            """
                        )
                        coords = [
                            {
                                'id': c['id'],
                                'name': c['name'],
                                'email': c['email'],
                                'department': c.get('department') or '',
                                'designation': c.get('designation') or 'Event Coordinator',
                            }
                            for c in cur.fetchall()
                        ]
                        return self.send_json(200, {'coordinators': coords})

                    if pathname == '/api/events':
                        cur.execute('SELECT * FROM events ORDER BY event_date ASC')
                        return self.send_json(200, {'events': [row_to_event(r) for r in cur.fetchall()]})

                    if pathname.startswith('/api/events/'):
                        eid = pathname[len('/api/events/'):]
                        cur.execute('SELECT * FROM events WHERE id = %s', (eid,))
                        ev = cur.fetchone()
                        if not ev:
                            return self.send_json(404, {'error': 'Event not found.'})
                        return self.send_json(200, {'event': row_to_event(ev)})

                    if pathname == '/api/registrations':
                        actor = self.get_authenticated_user(cur)
                        if not actor:
                            return self.send_json(401, {'error': 'Authentication required.'})

                        cur.execute('SELECT * FROM registrations ORDER BY registered_at DESC')
                        regs = cur.fetchall()
                        cur.execute('SELECT * FROM events')
                        event_map = {e['id']: e for e in cur.fetchall()}

                        for r in regs:
                            cur.execute('SELECT name, roll_no, email, phone, department FROM registration_members WHERE reg_id = %s', (r['reg_id'],))
                            r['members'] = [
                                {
                                    'name': m['name'],
                                    'rollNo': m['roll_no'],
                                    'email': m['email'],
                                    'phone': m['phone'],
                                    'department': m['department'],
                                }
                                for m in cur.fetchall()
                            ]

                        if actor['role'] == 'admin':
                            filtered_regs = regs
                        elif actor['role'] == 'organizer':
                            filtered_regs = [r for r in regs if event_map.get(r['event_id'], {}).get('created_by') == actor['id']]
                        elif actor['role'] == 'coordinator':
                            filtered_regs = [
                                r for r in regs if is_coordinator_assigned_to_event(actor, event_map.get(r['event_id']))
                            ]
                        else:
                            a_email = (actor.get('email') or '').lower()
                            a_roll = (actor.get('roll_no') or '').upper()
                            filtered_regs = [
                                r for r in regs
                                if (a_email and (r.get('leader_email') or '').lower() == a_email)
                                or (a_roll and (r.get('leader_roll_no') or '').upper() == a_roll)
                                or any(
                                    (a_email and (m.get('email') or '').lower() == a_email)
                                    or (a_roll and (m.get('rollNo') or '').upper() == a_roll)
                                    for m in r['members']
                                )
                            ]
                        regs = filtered_regs
                        out = [
                            {
                                'regId': r['reg_id'],
                                'eventId': r['event_id'],
                                'eventTitle': r['event_title'],
                                'participationType': r['participation_type'],
                                'teamName': r['team_name'] or '',
                                'leaderName': r['leader_name'],
                                'leaderEmail': r['leader_email'],
                                'leaderRollNo': r['leader_roll_no'],
                                'leaderPhone': r['leader_phone'],
                                'department': r['department'],
                                'year': r['year'],
                                'members': r['members'],
                                'amountPaid': int(r['amount_paid']),
                                'paymentStatus': r['payment_status'],
                                'paymentMethod': r['payment_method'],
                                'transactionRef': r['transaction_ref'],
                                'paymentProofUrl': r.get('payment_proof_url') or '',
                                'paymentProofHash': r.get('payment_proof_hash') or '',
                                'rawProofHash': r.get('raw_proof_hash') or '',
                                'perceptualHash': r.get('perceptual_hash') or '',
                                'notes': r.get('notes') or '',
                                'checkedIn': bool(r['checked_in']),
                                'registeredAt': iso_str(r['registered_at']),
                            }
                            for r in regs
                        ]
                        return self.send_json(200, {'registrations': out})

                    if pathname == '/api/admin/users':
                        actor = self.require_admin(cur)
                        if not actor:
                            return
                        search = (qs.get('search', [''])[0] or '').strip()
                        role = (qs.get('role', ['all'])[0] or 'all').lower()
                        status = (qs.get('status', ['all'])[0] or 'all').lower()
                        joined_after = qs.get('joinedAfter', [''])[0] or ''
                        sort_by = qs.get('sortBy', ['createdAt'])[0] or 'createdAt'
                        sort_dir = 'ASC' if qs.get('sortDir', ['desc'])[0] == 'asc' else 'DESC'
                        page = max(1, int(qs.get('page', ['1'])[0] or 1))
                        limit = min(100, max(1, int(qs.get('limit', ['10'])[0] or 10)))

                        sort_map = {
                            'name': 'u.name',
                            'email': 'u.email',
                            'role': 'u.role',
                            'status': 'u.status',
                            'eventsCreated': 'events_created',
                            'createdAt': 'u.created_at',
                            'lastActiveAt': 'u.last_active_at',
                        }
                        order_col = sort_map.get(sort_by, 'u.created_at')

                        where = ['1=1']
                        args = []
                        if search:
                            where.append('(u.name LIKE %s OR u.email LIKE %s OR u.roll_no LIKE %s)')
                            like = f'%{search}%'
                            args.extend([like, like, like])
                        if role != 'all':
                            where.append('u.role = %s')
                            args.append(role)
                        if status != 'all':
                            where.append('u.status = %s')
                            args.append(status)
                        if joined_after:
                            where.append('DATE(u.created_at) >= %s')
                            args.append(joined_after)

                        where_sql = ' AND '.join(where)
                        cur.execute(f'SELECT COUNT(*) AS cnt FROM users u WHERE {where_sql}', args)
                        total = int(cur.fetchone()['cnt'])
                        total_pages = max(1, (total + limit - 1) // limit)
                        safe_page = min(page, total_pages)
                        offset = (safe_page - 1) * limit

                        cur.execute(
                            f"""
                            SELECT u.*, COUNT(e.id) AS events_created
                            FROM users u
                            LEFT JOIN events e ON e.created_by = u.id
                            WHERE {where_sql}
                            GROUP BY u.id
                            ORDER BY {order_col} {sort_dir}
                            LIMIT %s OFFSET %s
                            """,
                            args + [limit, offset],
                        )
                        users = [row_to_user(r) for r in cur.fetchall()]
                        return self.send_json(
                            200,
                            {'users': users, 'total': total, 'page': safe_page, 'limit': limit, 'totalPages': total_pages},
                        )

                    if pathname.startswith('/api/admin/users/'):
                        actor = self.require_admin(cur)
                        if not actor:
                            return
                        uid = pathname[len('/api/admin/users/'):]
                        cur.execute(
                            """
                            SELECT u.*, COUNT(e.id) AS events_created
                            FROM users u LEFT JOIN events e ON e.created_by = u.id
                            WHERE u.id = %s GROUP BY u.id
                            """,
                            (uid,),
                        )
                        user_row = cur.fetchone()
                        if not user_row:
                            return self.send_json(404, {'error': 'User not found.'})
                        cur.execute('SELECT * FROM events WHERE created_by = %s ORDER BY created_at DESC', (uid,))
                        events = [row_to_event(e) for e in cur.fetchall()]
                        cur.execute('SELECT * FROM audit_logs WHERE target_user_id = %s ORDER BY created_at DESC', (uid,))
                        logs = [
                            {
                                'id': l['id'],
                                'actorId': l['actor_id'],
                                'actorName': l['actor_name'],
                                'actorEmail': l['actor_email'],
                                'targetUserId': l['target_user_id'],
                                'targetEmail': l['target_email'],
                                'action': l['action'],
                                'details': l['details'],
                                'timestamp': iso_str(l['created_at']),
                            }
                            for l in cur.fetchall()
                        ]
                        return self.send_json(200, {'user': row_to_user(user_row), 'events': events, 'auditLogs': logs})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

        return self.send_json(404, {'error': 'API endpoint not found.'})

    def handle_api_write(self, method, pathname):
        try:
            body = self.read_json_body() if method in ('POST', 'PUT', 'PATCH') else {}
            ensure_schema_ready()
            with get_connection() as conn:
                with conn.cursor() as cur:
                    if pathname == '/api/auth/register' and method == 'POST':
                        client_ip = str(self.headers.get('X-Forwarded-For') or self.address_string()).split(',')[0].strip()
                        if not check_auth_rate_limit(client_ip):
                            return self.send_json(429, {'error': 'Too many authentication attempts. Please wait a few minutes.'})
                        email = str(body.get('email', '')).strip().lower()
                        name = str(body.get('name', '')).strip()
                        pw = str(body.get('password', ''))
                        role = body.get('role') if body.get('role') in ('student', 'organizer', 'coordinator', 'admin') else 'student'
                        if not (2 <= len(name) <= 100):
                            return self.send_json(400, {'error': 'Full name must be between 2 and 100 characters.'})
                        if not re.match(r'^[^\s@]+@[^\s@]+\.[^\s@]{2,}$', email) or len(email) > 200:
                            return self.send_json(400, {'error': 'Valid email address is required.'})
                        if len(pw) < 8 or not re.search(r'[A-Za-z]', pw) or not re.search(r'\d', pw):
                            return self.send_json(400, {'error': 'Password must be at least 8 characters and include both letters and numbers.'})
                        cur.execute('SELECT id FROM users WHERE email = %s', (email,))
                        if cur.fetchone():
                            return self.send_json(409, {'code': 'auth/email-already-in-use', 'error': 'Account already exists.'})

                        uid = 'usr-' + str(uuid.uuid4())
                        now = utc_now()
                        default_desig = 'Student' if role == 'student' else ('Event Coordinator' if role == 'coordinator' else '')
                        cur.execute(
                            """
                            INSERT INTO users (id, name, email, role, status, roll_no, department, year, designation, assigned_event_id, auth_method, password_hash, created_at, last_active_at)
                            VALUES (%s, %s, %s, %s, 'active', %s, %s, %s, %s, '', 'password', %s, %s, %s)
                            """,
                            (
                                uid,
                                name,
                                email,
                                role,
                                str(body.get('rollNo', '')).strip().upper(),
                                body.get('department') or 'CSE',
                                body.get('year') or '1st Year',
                                str(body.get('designation') or default_desig),
                                hash_password(pw),
                                now,
                                now,
                            ),
                        )
                        token = sign_session_token(secrets.token_hex(32))
                        cur.execute(
                            'INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (%s, %s, %s, %s)',
                            (token, uid, now, now + timedelta(days=7)),
                        )
                        cur.execute('SELECT * FROM users WHERE id = %s', (uid,))
                        user = row_to_user(cur.fetchone())
                        return self.send_json(201, {'user': user, 'token': token}, {'Set-Cookie': self.make_session_cookie(token)})

                    if pathname == '/api/auth/login' and method == 'POST':
                        client_ip = str(self.headers.get('X-Forwarded-For') or self.address_string()).split(',')[0].strip()
                        if not check_auth_rate_limit(client_ip):
                            return self.send_json(429, {'error': 'Too many login attempts. Please wait a few minutes and try again.'})
                        email = str(body.get('email', '')).strip().lower()
                        pw = str(body.get('password', ''))
                        cur.execute('SELECT * FROM users WHERE email = %s', (email,))
                        u = cur.fetchone()
                        if not u:
                            return self.send_json(401, {'code': 'auth/user-not-found', 'error': 'No account found for this email.'})
                        if u['status'] == 'suspended':
                            return self.send_json(403, {'error': 'Your account has been suspended.'})
                        if u['auth_method'] != 'password':
                            return self.send_json(409, {'code': 'auth/account-exists-with-different-credential', 'error': f"Continue with {u['auth_method']}."})
                        if not verify_password(pw, u['password_hash']):
                            return self.send_json(401, {'code': 'auth/wrong-password', 'error': 'Incorrect email or password.'})

                        now = utc_now()
                        cur.execute('UPDATE users SET last_active_at = %s WHERE id = %s', (now, u['id']))
                        token = sign_session_token(secrets.token_hex(32))
                        cur.execute('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (%s, %s, %s, %s)', (token, u['id'], now, now + timedelta(days=7)))
                        return self.send_json(200, {'user': row_to_user(u), 'token': token}, {'Set-Cookie': self.make_session_cookie(token)})

                    if pathname == '/api/auth/logout' and method == 'POST':
                        token = self.get_auth_token()
                        if token:
                            cur.execute('DELETE FROM sessions WHERE token = %s', (token,))
                        return self.send_json(200, {'ok': True}, {'Set-Cookie': self.make_session_cookie('', clear=True)})

                    if pathname == '/api/auth/reset-password' and method == 'POST':
                        email = str(body.get('email', '')).strip().lower()
                        return self.send_json(200, {'ok': True, 'message': f'If an account exists for {email}, reset instructions have been sent.'})

                    if pathname == '/api/profile' and method in ('PUT', 'PATCH'):
                        actor = self.get_authenticated_user(cur)
                        if not actor:
                            return self.send_json(401, {'error': 'Authentication required.'})
                        name = str(body.get('name', actor['name'])).strip()
                        if not (2 <= len(name) <= 100):
                            return self.send_json(400, {'error': 'Full name must be between 2 and 100 characters.'})
                        phone_raw = str(body.get('phone', actor.get('phone') or '')).strip()
                        phone_digits = re.sub(r'\D', '', phone_raw)
                        if phone_raw and not (10 <= len(phone_digits) <= 15):
                            return self.send_json(400, {'error': 'Mobile number must contain 10 to 15 digits.'})
                        dob_raw = str(body.get('dob') or '').strip() if 'dob' in body else (str(actor.get('dob')) if actor.get('dob') else '')
                        if dob_raw:
                            if not re.match(r'^\d{4}-\d{2}-\d{2}$', dob_raw):
                                return self.send_json(400, {'error': 'Date of birth must be YYYY-MM-DD.'})
                            try:
                                dob_dt = datetime.strptime(dob_raw, '%Y-%m-%d')
                                if dob_dt > datetime.now():
                                    return self.send_json(400, {'error': 'Date of birth must be a past date.'})
                            except ValueError:
                                return self.send_json(400, {'error': 'Invalid date of birth.'})
                        dob_val = dob_raw or None
                        pic_val = str(body.get('profilePicture', actor.get('profile_picture') or ''))
                        if pic_val and not is_safe_image_ref(pic_val, True):
                            return self.send_json(400, {'error': 'Profile picture must be a valid PNG/JPG/WebP image.'})
                        cur.execute(
                            """
                            UPDATE users
                            SET name = %s, phone = %s, dob = %s, designation = %s,
                                department = %s, roll_no = %s, year = %s, bio = %s,
                                profile_picture = %s, last_active_at = %s
                            WHERE id = %s
                            """,
                            (
                                name,
                                phone_digits or '',
                                dob_val,
                                str(body.get('designation', actor.get('designation') or '')).strip()[:120],
                                str(body.get('department', actor.get('department') or 'CSE'))[:64],
                                str(body.get('rollNo', actor.get('roll_no') or '')).strip().upper()[:64],
                                str(body.get('year', actor.get('year') or '1st Year'))[:32],
                                str(body.get('bio', actor.get('bio') or '')).strip()[:1000],
                                pic_val,
                                utc_now(),
                                actor['id'],
                            ),
                        )
                        cur.execute('SELECT * FROM users WHERE id = %s', (actor['id'],))
                        return self.send_json(200, {'user': row_to_user(cur.fetchone())})

                    if pathname.startswith('/api/admin/users'):
                        return self.handle_admin_users_write(cur, method, pathname, body)

                    if pathname == '/api/events' and method == 'POST':
                        actor = self.require_admin_or_organizer(cur)
                        if not actor:
                            return
                        v, verr = validate_event_payload(cur, body, None)
                        if verr:
                            return self.send_json(400, {'error': verr})

                        eid = f"evt-{secrets.token_hex(4)}"
                        cur.execute(
                            """
                            INSERT INTO events (id, title, category, description, event_date, event_time, deadline, venue, organizer, participation_type, min_team_size, max_team_size, is_paid, fee, fee_type, capacity, registered_count, status, eligible_departments, rules, poster_url, upi_id, payment_qr_url, payment_qr_hash, payment_qr_dhash, coordinator_ids, assigned_coordinators, created_by)
                            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 0, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                            """,
                            (
                                eid,
                                v['title'],
                                v['category'],
                                v['description'],
                                v['date'],
                                v['time'],
                                v['deadline'],
                                v['venue'],
                                v['organizer'],
                                v['participationType'],
                                v['minTeamSize'],
                                v['maxTeamSize'],
                                v['isPaid'],
                                v['fee'],
                                v['feeType'],
                                v['capacity'],
                                'closed' if body.get('status') == 'closed' else 'open',
                                json.dumps(body.get('eligibleDepartments') or ['All Departments']),
                                json.dumps([str(r).strip() for r in (body.get('rules') or []) if str(r).strip()]),
                                v['posterUrl'],
                                v['upiId'],
                                v['paymentQrUrl'],
                                v['paymentQrHash'],
                                v['paymentQrDHash'],
                                json.dumps(v['coordinatorIds']),
                                json.dumps(v['assignedCoordinators']),
                                actor['id'],
                            ),
                        )
                        cur.execute('SELECT * FROM events WHERE id = %s', (eid,))
                        return self.send_json(201, {'event': row_to_event(cur.fetchone())})

                    if pathname.startswith('/api/events/'):
                        eid = pathname[len('/api/events/'):]
                        actor = self.require_admin_or_organizer(cur)
                        if not actor:
                            return
                        cur.execute('SELECT * FROM events WHERE id = %s', (eid,))
                        existing_ev = cur.fetchone()
                        if not existing_ev:
                            return self.send_json(404, {'error': 'Event not found.'})
                        if actor['role'] == 'organizer' and existing_ev.get('created_by') and existing_ev['created_by'] != actor['id']:
                            return self.send_json(403, {'error': 'Forbidden: Organizers can only modify events they created.'})

                        if method == 'DELETE':
                            cur.execute('DELETE FROM events WHERE id = %s', (eid,))
                            return self.send_json(200, {'deleted': True})
                        if method in ('PUT', 'PATCH'):
                            v, verr = validate_event_payload(cur, body, existing_ev)
                            if verr:
                                return self.send_json(400, {'error': verr})
                            next_status = ('closed' if body.get('status') == 'closed' else 'open') if 'status' in body else existing_ev['status']
                            cur.execute(
                                """
                                UPDATE events
                                SET title = %s, category = %s, description = %s, event_date = %s, event_time = %s,
                                    deadline = %s, venue = %s, organizer = %s, participation_type = %s,
                                    min_team_size = %s, max_team_size = %s, is_paid = %s, fee = %s, fee_type = %s,
                                    capacity = %s, status = %s, poster_url = %s, upi_id = %s, payment_qr_url = %s,
                                    payment_qr_hash = %s, payment_qr_dhash = %s, coordinator_ids = %s,
                                    assigned_coordinators = %s, updated_at = %s
                                WHERE id = %s
                                """,
                                (
                                    v['title'],
                                    v['category'],
                                    v['description'],
                                    v['date'],
                                    v['time'],
                                    v['deadline'],
                                    v['venue'],
                                    v['organizer'],
                                    v['participationType'],
                                    v['minTeamSize'],
                                    v['maxTeamSize'],
                                    v['isPaid'],
                                    v['fee'],
                                    v['feeType'],
                                    v['capacity'],
                                    next_status,
                                    v['posterUrl'],
                                    v['upiId'],
                                    v['paymentQrUrl'],
                                    v['paymentQrHash'],
                                    v['paymentQrDHash'],
                                    json.dumps(v['coordinatorIds']),
                                    json.dumps(v['assignedCoordinators']),
                                    utc_now(),
                                    eid,
                                ),
                            )
                            if 'eligibleDepartments' in body:
                                cur.execute('UPDATE events SET eligible_departments = %s WHERE id = %s', (json.dumps(body['eligibleDepartments'] or ['All Departments']), eid))
                            if 'rules' in body:
                                cur.execute('UPDATE events SET rules = %s WHERE id = %s', (json.dumps([str(r).strip() for r in (body.get('rules') or []) if str(r).strip()]), eid))
                            cur.execute('SELECT * FROM events WHERE id = %s', (eid,))
                            return self.send_json(200, {'event': row_to_event(cur.fetchone())})

                    if pathname == '/api/registrations/validate-proof' and method == 'POST':
                        actor = self.get_authenticated_user(cur)
                        if not actor:
                            return self.send_json(401, {'error': 'Authentication required.'})
                        eid = body.get('eventId')
                        ev = None
                        if eid:
                            cur.execute('SELECT * FROM events WHERE id = %s', (eid,))
                            ev = cur.fetchone()
                        proof_url = str(body.get('paymentProofUrl') or '')
                        proof_hash = str(body.get('paymentProofHash') or (sha256_text(proof_url) if proof_url else ''))
                        err_status, err_msg = validate_proof_against_db(
                            cur,
                            ev,
                            proof_hash=proof_hash,
                            raw_hash=str(body.get('rawProofHash') or ''),
                            perceptual_hash=str(body.get('perceptualHash') or ''),
                            transaction_ref=str(body.get('transactionRef') or ''),
                        )
                        if err_status:
                            return self.send_json(err_status, {'valid': False, 'error': err_msg})
                        return self.send_json(200, {'valid': True})

                    if pathname == '/api/registrations' and method == 'POST':
                        actor = self.get_authenticated_user(cur)
                        if not actor:
                            return self.send_json(401, {'error': 'Authentication required.'})
                        eid = body.get('eventId')
                        cur.execute('SELECT * FROM events WHERE id = %s FOR UPDATE', (eid,))
                        ev = cur.fetchone()
                        if not ev:
                            return self.send_json(404, {'error': 'Event not found.'})
                        if ev['status'] != 'open' or ev['registered_count'] >= ev['capacity']:
                            return self.send_json(400, {'error': 'Event is closed or full.'})
                        if ev.get('deadline') and str(ev['deadline']) < utc_now().strftime('%Y-%m-%d'):
                            return self.send_json(400, {'error': 'Registration deadline for this event has passed.'})

                        raw_members = body.get('members') if isinstance(body.get('members'), list) else []
                        if ev['participation_type'] == 'group':
                            if not str(body.get('teamName') or '').strip():
                                return self.send_json(400, {'error': 'Team name is required for group events.'})
                            if len(raw_members) < int(ev['min_team_size']) or len(raw_members) > int(ev['max_team_size']):
                                return self.send_json(400, {'error': f"Team size must be between {ev['min_team_size']} and {ev['max_team_size']} members."})
                        elif len(raw_members) != 1:
                            return self.send_json(400, {'error': 'Solo events require exactly 1 participant.'})

                        seen_rolls = set()
                        sanitized_members = []
                        for idx_m, m in enumerate(raw_members):
                            m = m or {}
                            m_name = str(m.get('name') or '').strip()
                            m_roll = str(m.get('rollNo') or '').strip().upper()
                            m_email = str(m.get('email') or '').strip().lower()
                            m_phone = re.sub(r'\D', '', str(m.get('phone') or ''))
                            if not (2 <= len(m_name) <= 120):
                                return self.send_json(400, {'error': f'Valid full name is required for Member {idx_m + 1}.'})
                            if not re.match(r'^[A-Z0-9/_-]{2,32}$', m_roll):
                                return self.send_json(400, {'error': f'Valid Roll No is required for Member {idx_m + 1}.'})
                            if m_roll in seen_rolls:
                                return self.send_json(400, {'error': f'Duplicate Roll No "{m_roll}" within the team.'})
                            seen_rolls.add(m_roll)
                            if not re.match(r'^[^\s@]+@[^\s@]+\.[^\s@]{2,}$', m_email):
                                return self.send_json(400, {'error': f'Valid email is required for Member {idx_m + 1}.'})
                            if not (10 <= len(m_phone) <= 15):
                                return self.send_json(400, {'error': f'Valid 10-digit phone number is required for Member {idx_m + 1}.'})
                            sanitized_members.append({
                                'name': m_name,
                                'rollNo': m_roll,
                                'email': m_email,
                                'phone': m_phone,
                                'department': str(m.get('department') or 'CSE')[:64],
                            })

                        leader_email = sanitized_members[0]['email']
                        leader_roll = sanitized_members[0]['rollNo']
                        cur.execute(
                            'SELECT reg_id FROM registrations WHERE event_id = %s AND (LOWER(leader_email) = %s OR UPPER(leader_roll_no) = %s) LIMIT 1',
                            (eid, leader_email, leader_roll),
                        )
                        dup = cur.fetchone()
                        if dup:
                            return self.send_json(409, {'error': f"Already registered for this event (ID: {dup['reg_id']})."})

                        tx_ref = 'FREE-PASS'
                        proof_url = ''
                        proof_hash = ''
                        raw_hash = ''
                        perceptual_hash = ''

                        if ev['is_paid']:
                            tx_ref = str(body.get('transactionRef') or '').strip().upper()
                            if not re.match(r'^[A-Z0-9_-]{6,40}$', tx_ref):
                                return self.send_json(400, {'error': 'Valid Transaction / UTR ID (at least 6 alphanumeric characters) is required.'})
                            proof_url = str(body.get('paymentProofUrl') or '')
                            if not is_safe_image_ref(proof_url, True) or len(proof_url) < 150:
                                return self.send_json(400, {'error': 'A valid payment screenshot (PNG/JPG/WebP) is required for paid events.'})
                            proof_hash = sha256_text(proof_url)
                            raw_hash = str(body.get('rawProofHash') or '')
                            perceptual_hash = str(body.get('perceptualHash') or '')
                            err_status, err_msg = validate_proof_against_db(
                                cur,
                                ev,
                                proof_hash=proof_hash,
                                raw_hash=raw_hash,
                                perceptual_hash=perceptual_hash,
                                transaction_ref=tx_ref,
                            )
                            if err_status:
                                return self.send_json(err_status, {'error': err_msg})

                        reg_id = f"EV-{utc_now().year}-{secrets.randbelow(9000) + 1000}"
                        amount = int(ev['fee']) * len(sanitized_members) if (ev['is_paid'] and ev['fee_type'] == 'per_person' and ev['participation_type'] == 'group') else (int(ev['fee']) if ev['is_paid'] else 0)
                        pay_method = 'QR Scanner' if ev['is_paid'] else 'Free Entry'
                        pay_status = 'paid' if ev['is_paid'] else 'free'
                        cur.execute(
                            """
                            INSERT INTO registrations (reg_id, event_id, event_title, participation_type, team_name, leader_name, leader_email, leader_roll_no, leader_phone, department, year, amount_paid, payment_status, payment_method, transaction_ref, payment_proof_url, payment_proof_hash, raw_proof_hash, perceptual_hash, notes)
                            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                            """,
                            (
                                reg_id,
                                eid,
                                ev['title'],
                                ev['participation_type'],
                                str(body.get('teamName') or '').strip() if ev['participation_type'] == 'group' else '',
                                sanitized_members[0]['name'],
                                leader_email,
                                leader_roll,
                                sanitized_members[0]['phone'],
                                sanitized_members[0]['department'],
                                str(body.get('year') or '1st Year')[:32],
                                amount,
                                pay_status,
                                pay_method,
                                tx_ref,
                                proof_url,
                                proof_hash,
                                raw_hash,
                                perceptual_hash,
                                str(body.get('notes') or '').strip()[:500],
                            ),
                        )
                        for m in sanitized_members:
                            cur.execute(
                                'INSERT INTO registration_members (reg_id, name, roll_no, email, phone, department) VALUES (%s, %s, %s, %s, %s, %s)',
                                (reg_id, m['name'], m['rollNo'], m['email'], m['phone'], m['department']),
                            )
                        cur.execute('UPDATE events SET registered_count = registered_count + 1 WHERE id = %s', (eid,))
                        return self.send_json(201, {
                            'registration': {
                                'regId': reg_id,
                                'eventId': eid,
                                'transactionRef': tx_ref,
                                'paymentStatus': pay_status,
                                'paymentMethod': pay_method,
                                'paymentProofUrl': proof_url,
                                'amountPaid': amount,
                            }
                        })

                    if pathname.startswith('/api/registrations/') and method in ('PUT', 'PATCH'):
                        reg_id = pathname[len('/api/registrations/'):]
                        actor = self.get_authenticated_user(cur)
                        if not actor:
                            return self.send_json(401, {'error': 'Authentication required.'})
                        cur.execute('SELECT * FROM registrations WHERE reg_id = %s', (reg_id,))
                        reg = cur.fetchone()
                        if not reg:
                            return self.send_json(404, {'error': 'Registration not found.'})
                        cur.execute('SELECT * FROM events WHERE id = %s', (reg['event_id'],))
                        ev = cur.fetchone()
                        allowed = (
                            actor['role'] == 'admin'
                            or (actor['role'] == 'organizer' and ev and ev.get('created_by') == actor['id'])
                            or (actor['role'] == 'coordinator' and is_coordinator_assigned_to_event(actor, ev))
                        )
                        if not allowed:
                            return self.send_json(403, {'error': 'Forbidden: You are not assigned to coordinate this event.'})

                        updated_out = {'regId': reg_id}
                        if 'checkedIn' in body:
                            val = 1 if body['checkedIn'] else 0
                            cur.execute('UPDATE registrations SET checked_in = %s WHERE reg_id = %s', (val, reg_id))
                            updated_out['checkedIn'] = bool(val)
                        if 'paymentStatus' in body and body['paymentStatus'] in ('free', 'paid', 'pending'):
                            tx_val = str(body.get('transactionRef') or reg.get('transaction_ref') or 'CASH').strip().upper()[:40]
                            cur.execute('UPDATE registrations SET payment_status = %s, transaction_ref = %s WHERE reg_id = %s', (body['paymentStatus'], tx_val, reg_id))
                            updated_out['paymentStatus'] = body['paymentStatus']
                            updated_out['transactionRef'] = tx_val
                        return self.send_json(200, {'registration': updated_out})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

        return self.send_json(404, {'error': 'API endpoint not found.'})

    def handle_admin_users_write(self, cur, method, pathname, body):
        actor = self.require_admin(cur)
        if not actor:
            return

        if pathname == '/api/admin/users/bulk' and method == 'POST':
            user_ids = list({str(x) for x in (body.get('userIds') or [])})
            action = str(body.get('action', '')).lower()
            if not user_ids or action not in ('suspend', 'reactivate', 'delete'):
                return self.send_json(400, {'error': 'Invalid bulk userIds or action.'})
            if action in ('suspend', 'delete') and actor['id'] in user_ids:
                return self.send_json(403, {'error': f'You cannot {action} your own admin account.'})

            if action in ('suspend', 'delete'):
                cur.execute("SELECT id FROM users WHERE role = 'admin' AND status != 'suspended'")
                active_admins = [r['id'] for r in cur.fetchall()]
                if all(aid in user_ids for aid in active_admins):
                    return self.send_json(409, {'error': 'Cannot remove or suspend the last remaining admin.'})

            updated = 0
            for uid in user_ids:
                cur.execute('SELECT * FROM users WHERE id = %s', (uid,))
                t = cur.fetchone()
                if not t:
                    continue
                if action == 'suspend':
                    cur.execute("UPDATE users SET status = 'suspended' WHERE id = %s", (uid,))
                    cur.execute('DELETE FROM sessions WHERE user_id = %s', (uid,))
                    append_audit(cur, actor, uid, t['email'], 'bulk_suspend', 'Account suspended via bulk action')
                    updated += 1
                elif action == 'reactivate':
                    cur.execute("UPDATE users SET status = 'active' WHERE id = %s", (uid,))
                    append_audit(cur, actor, uid, t['email'], 'bulk_reactivate', 'Account reactivated via bulk action')
                    updated += 1
                elif action == 'delete':
                    append_audit(cur, actor, uid, t['email'], 'bulk_delete', f"Deleted user {t['email']}")
                    cur.execute('DELETE FROM users WHERE id = %s', (uid,))
                    updated += 1
            return self.send_json(200, {'updatedCount': updated, 'action': action})

        if pathname.endswith('/reset-password') and method == 'POST':
            uid = pathname[len('/api/admin/users/'):-len('/reset-password')]
            cur.execute('SELECT * FROM users WHERE id = %s', (uid,))
            t = cur.fetchone()
            if not t:
                return self.send_json(404, {'error': 'User not found.'})
            append_audit(cur, actor, uid, t['email'], 'reset_password', f"Password reset dispatched to {t['email']}")
            return self.send_json(200, {'ok': True, 'message': f"Password reset instructions dispatched to {t['email']}."})

        uid = pathname[len('/api/admin/users/'):]
        cur.execute('SELECT * FROM users WHERE id = %s', (uid,))
        t = cur.fetchone()
        if not t:
            return self.send_json(404, {'error': 'User not found.'})

        if method in ('PUT', 'PATCH'):
            next_role = str(body.get('role', t['role'])).lower()
            next_status = str(body.get('status', t['status'])).lower()
            if uid == actor['id']:
                if next_role != 'admin':
                    return self.send_json(403, {'error': 'You cannot demote your own admin role.'})
                if next_status == 'suspended':
                    return self.send_json(403, {'error': 'You cannot suspend your own admin account.'})
            if t['role'] == 'admin' and (next_role != 'admin' or next_status == 'suspended'):
                cur.execute("SELECT COUNT(*) AS cnt FROM users WHERE id != %s AND role = 'admin' AND status != 'suspended'", (uid,))
                if int(cur.fetchone()['cnt']) == 0:
                    return self.send_json(409, {'error': 'Cannot demote or suspend the last remaining admin.'})

            cur.execute('UPDATE users SET role = %s, status = %s WHERE id = %s', (next_role, next_status, uid))
            if next_status == 'suspended':
                cur.execute('DELETE FROM sessions WHERE user_id = %s', (uid,))
            append_audit(cur, actor, uid, t['email'], 'user_update', f'role={next_role}, status={next_status}')
            cur.execute('SELECT * FROM users WHERE id = %s', (uid,))
            return self.send_json(200, {'user': row_to_user(cur.fetchone())})

        if method == 'DELETE':
            if uid == actor['id']:
                return self.send_json(403, {'error': 'You cannot delete your own admin account.'})
            if t['role'] == 'admin':
                cur.execute("SELECT COUNT(*) AS cnt FROM users WHERE id != %s AND role = 'admin'", (uid,))
                if int(cur.fetchone()['cnt']) == 0:
                    return self.send_json(409, {'error': 'Cannot delete the last remaining admin.'})
            append_audit(cur, actor, uid, t['email'], 'delete_user', f"Deleted user {t['email']}")
            cur.execute('DELETE FROM users WHERE id = %s', (uid,))
            return self.send_json(200, {'deleted': True})


def run():
    from http.server import ThreadingHTTPServer

    try:
        init_schema()
        print('MySQL schema verified.')
    except Exception as exc:
        print(f'Warning: MySQL schema bootstrap skipped ({exc}). Verify MYSQL_* settings in backend/.env.')
    server = ThreadingHTTPServer(('0.0.0.0', PORT), EventVerseHandler)
    print(f'Event Verse ✦ Python + MySQL server running at http://localhost:{PORT}')
    server.serve_forever()


if __name__ == '__main__':
    run()
