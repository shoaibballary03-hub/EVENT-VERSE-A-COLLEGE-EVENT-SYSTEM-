"""
db.py — MySQL Connection & Schema Bootstrapper for Event Verse ✦
"""

import os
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


MYSQL_CONFIG = {
    'host': os.environ.get('MYSQL_HOST', '127.0.0.1'),
    'port': int(os.environ.get('MYSQL_PORT', '3306')),
    'user': os.environ.get('MYSQL_USER', 'root'),
    'password': os.environ.get('MYSQL_PASSWORD', ''),
    'database': os.environ.get('MYSQL_DATABASE', 'event_verse'),
    'charset': 'utf8mb4',
    'autocommit': False,
}


def ensure_driver():
    if pymysql is None:
        raise RuntimeError(
            'PyMySQL is not installed. Run: pip install -r backend/requirements.txt'
        )


@contextmanager
def get_connection(include_db=True):
    ensure_driver()
    cfg = dict(MYSQL_CONFIG)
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
    """Create the MySQL database and tables from backend/schema.sql if missing, and ensure profile columns exist."""
    schema_path = Path(__file__).with_name('schema.sql')
    sql_text = schema_path.read_text(encoding='utf-8')
    statements = [s.strip() for s in sql_text.split(';') if s.strip() and not s.strip().startswith('--')]
    with get_connection(include_db=False) as conn:
        with conn.cursor() as cur:
            for stmt in statements:
                cur.execute(stmt)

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
    db_name = MYSQL_CONFIG['database']
    table_migrations = (
        ('users', profile_columns),
        ('events', event_payment_columns),
        ('registrations', reg_proof_columns),
    )
    with get_connection(include_db=True) as conn:
        with conn.cursor() as cur:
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


def check_health():
    try:
        with get_connection(include_db=True) as conn:
            with conn.cursor() as cur:
                cur.execute('SELECT 1 AS ok')
                cur.fetchone()
        return True, None
    except Exception as exc:
        return False, str(exc)
