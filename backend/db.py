"""
db.py — MySQL Connection & Schema Bootstrapper for Event Verse ✦
"""

import os
import threading
import urllib.parse
from contextlib import contextmanager
from pathlib import Path

try:
    from dotenv import load_dotenv
    load_dotenv(Path(__file__).with_name('.env'))
except ImportError:
    pass

try:
    import pymysql
    from pymysql.cursors import DictCursor
except ImportError:
    pymysql = None
    DictCursor = None


_SCHEMA_LOCK = threading.Lock()
_SCHEMA_INITIALIZED = False


def get_mysql_config():
    """Build PyMySQL configuration purely from environment variables (no hardcoded secrets)."""
    mysql_url = os.environ.get('MYSQL_URL') or os.environ.get('DATABASE_URL') or ''
    cfg = {
        'host': os.environ.get('MYSQL_HOST', '127.0.0.1'),
        'port': int(os.environ.get('MYSQL_PORT', '3306')),
        'user': os.environ.get('MYSQL_USER', 'root'),
        'password': os.environ.get('MYSQL_PASSWORD', ''),
        'database': os.environ.get('MYSQL_DATABASE', 'event_verse'),
        'charset': 'utf8mb4',
        'autocommit': False,
        'connect_timeout': int(os.environ.get('MYSQL_CONNECT_TIMEOUT', '10')),
    }

    if mysql_url:
        parsed = urllib.parse.urlparse(mysql_url)
        if parsed.hostname:
            cfg['host'] = parsed.hostname
        if parsed.port:
            cfg['port'] = int(parsed.port)
        if parsed.username:
            cfg['user'] = urllib.parse.unquote(parsed.username)
        if parsed.password is not None:
            cfg['password'] = urllib.parse.unquote(parsed.password)
        db_path = (parsed.path or '').lstrip('/')
        if db_path:
            cfg['database'] = db_path

    ssl_mode = (os.environ.get('MYSQL_SSL') or '').strip().lower()
    ssl_ca = (os.environ.get('MYSQL_SSL_CA') or '').strip()
    if ssl_ca:
        cfg['ssl'] = {'ca': ssl_ca}
    elif ssl_mode in ('1', 'true', 'yes', 'required', 'require'):
        cfg['ssl'] = {'ssl': {}}

    return cfg


def ensure_driver():
    if pymysql is None:
        raise RuntimeError(
            'PyMySQL is not installed. Run: pip install -r backend/requirements.txt'
        )


@contextmanager
def get_connection(include_db=True):
    ensure_driver()
    cfg = get_mysql_config()
    if not include_db:
        cfg.pop('database', None)
    cfg['cursorclass'] = DictCursor
    conn = pymysql.connect(**cfg)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_schema():
    """Create tables from backend/schema.sql if missing, and ensure additive columns exist."""
    schema_path = Path(__file__).with_name('schema.sql')
    sql_text = schema_path.read_text(encoding='utf-8')
    statements = [s.strip() for s in sql_text.split(';') if s.strip() and not s.strip().startswith('--')]

    # Cloud MySQL providers often grant access only to the pre-provisioned database (no CREATE DATABASE).
    db_statements = [s for s in statements if s.upper().startswith(('CREATE DATABASE', 'USE '))]
    table_statements = [s for s in statements if not s.upper().startswith(('CREATE DATABASE', 'USE '))]

    if db_statements:
        try:
            with get_connection(include_db=False) as conn:
                with conn.cursor() as cur:
                    for stmt in db_statements:
                        cur.execute(stmt)
        except Exception:
            # Managed MySQL hosts usually pre-create the database and restrict CREATE DATABASE.
            pass

    profile_columns = {
        'phone': "VARCHAR(32) DEFAULT ''",
        'dob': 'DATE NULL',
        'designation': "VARCHAR(120) DEFAULT ''",
        'bio': 'TEXT NULL',
        'profile_picture': 'MEDIUMTEXT NULL',
    }
    event_payment_columns = {
        'upi_id': "VARCHAR(160) DEFAULT ''",
        'payment_qr_url': 'MEDIUMTEXT NULL',
        'payment_qr_hash': "VARCHAR(64) DEFAULT ''",
        'payment_qr_dhash': "VARCHAR(16) DEFAULT ''",
        'coordinator_ids': 'JSON NULL',
        'assigned_coordinators': 'JSON NULL',
    }
    reg_proof_columns = {
        'payment_proof_url': 'MEDIUMTEXT NULL',
        'payment_proof_hash': "VARCHAR(64) DEFAULT ''",
        'raw_proof_hash': "VARCHAR(64) DEFAULT ''",
        'perceptual_hash': "VARCHAR(16) DEFAULT ''",
    }
    db_name = get_mysql_config()['database']
    table_migrations = (
        ('users', profile_columns),
        ('events', event_payment_columns),
        ('registrations', reg_proof_columns),
    )
    with get_connection(include_db=True) as conn:
        with conn.cursor() as cur:
            for stmt in table_statements:
                cur.execute(stmt)
            for table_name, cols in table_migrations:
                for col, col_def in cols.items():
                    cur.execute(
                        """
                        SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.COLUMNS
                        WHERE TABLE_SCHEMA = %s AND TABLE_NAME = %s AND COLUMN_NAME = %s
                        """,
                        (db_name, table_name, col),
                    )
                    if int(cur.fetchone()['cnt']) == 0:
                        cur.execute(f'ALTER TABLE {table_name} ADD COLUMN {col} {col_def}')


def ensure_schema_ready():
    """Run init_schema lazily once per serverless container cold start."""
    global _SCHEMA_INITIALIZED
    if _SCHEMA_INITIALIZED:
        return
    with _SCHEMA_LOCK:
        if _SCHEMA_INITIALIZED:
            return
        if (os.environ.get('MYSQL_AUTO_INIT', 'true') or 'true').strip().lower() in ('1', 'true', 'yes'):
            init_schema()
        _SCHEMA_INITIALIZED = True


def check_health():
    try:
        with get_connection(include_db=True) as conn:
            with conn.cursor() as cur:
                cur.execute('SELECT 1 AS ok')
                cur.fetchone()
        return True, None
    except Exception as exc:
        return False, str(exc)
