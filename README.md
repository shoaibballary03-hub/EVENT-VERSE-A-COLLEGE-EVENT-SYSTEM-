# Event Verse ✦

> *Where events live in another dimension.*

A dark, vibrant 3D WebGL event platform featuring a real-time 3D four-pointed star (`✦`) WebGL centerpiece login, glassmorphic 3D spotlight cards, Admin User Management with RBAC & audit logs, and dual backend support (**Python + MySQL** and **Node.js**).

## Option 1: Run with Python + MySQL (`backend/`)

1. Create a MySQL database using [backend/schema.sql](backend/schema.sql) (or configure `.env` from `backend/.env.example` and let `backend/app.py` initialize it):
   ```bash
   mysql -u root -p < backend/schema.sql
   ```
2. Install Python database driver:
   ```bash
   pip install -r backend/requirements.txt
   ```
3. Configure `backend/.env` (`MYSQL_HOST`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE`) and start the server:
   ```bash
   python backend/app.py
   ```
   Open **http://localhost:5000**.

## Option 2: Run with Node.js (`server.js`)

```bash
cd college-event-system
node server.js
```
Open **http://localhost:3000** (stores real user-created data in `data/db.json`).

## Key Features
- **3D WebGL Login & Auth**: Email & password Sign In / Create Account with floating labels, password visibility toggle, lime→amber→coral password strength meter, and inline `aria-live` shake validation.
- **Admin Console (`Events` + `Users`)**:
  - `✦ Events`: Create/edit/duplicate/close/delete events with live preview.
  - `✦ Users`: Server-side search, role/status/date filters, sorting, pagination, slide-in profile & audit-history drawer, role/status/reset-password/delete actions, bulk bar, and RBAC + self/last-admin guardrails.
- **Student Portal**: Whole-card detail navigation (`role="link"`, keyboard accessible, nested bookmark/share `stopPropagation`), scroll restoration, eligibility checks, solo/team registration, and digital passes.
- **Coordinator Desk**: Participant search, payment & check-in toggles, team roster modal, and CSV export.
