# Platform admin (dev team only)

Customer **Organization → admin** role is *not* platform admin.  
Platform admin is for **your team** — seats, free partner access, quotas.

## Who can see `/admin`?

Only emails listed in the allowlist. Everyone else:

- Does **not** see the Admin nav link  
- Gets **403** on `/api/admin/*`

### Config file (recommended for deploy)

```text
backend/config/platform-admins.json
```

```json
{
  "emails": [
    "you@yourcompany.com",
    "teammate@yourcompany.com"
  ]
}
```

This file is **copied into the Docker image** and ships with Railway/any container deploy. Edit it before build, or mount an override.

Example template: `backend/config/platform-admins.example.json`.

Optional local-only file (gitignored):

```text
backend/config/platform-admins.local.json
```

### Env override (no rebuild)

```bash
PLATFORM_ADMIN_EMAILS=you@yourcompany.com,ops@yourcompany.com
```

Or point at a mounted file:

```bash
PLATFORM_ADMINS_FILE=/secrets/platform-admins.json
```

**Sources are merged** (file + env). Case-insensitive.

## Partner free access — how it works

Free access is on an **organization**, not “add this email to your company.”

### Flow

1. **Partner registers** at `/register` with their own company name  
   → they get their own org + owner user (e.g. `partner@acme.com` at “Acme Partners”).
2. **You open Admin** and either:
   - **Grant by email:** enter `partner@acme.com` → we find their org and turn on free usage, or  
   - **Find their org** in the list → check **Partner free access** → Save.
3. They keep using their login; they are **not** invited into your org.

You do **not** add them as a user under Acme Carbon Labs.

### Effects

| Gate | Free partner |
|------|----------------|
| License expiry / cancelled | Bypassed (treated as allowed) |
| Report quota (ground + reforestation) | Bypassed |
| PDF export flag | Bypassed |
| Stripe webhook overwriting tier | Does not overwrite free grant caps |
| Seat limit when adding users | **Still enforced** (set seats high if needed) |
| Region limit | **Still enforced** unless you raise `maxRegions` |

Use free access for design partners, pilots, and internal demos without a card.

## API

| Method | Path | Who |
|--------|------|-----|
| GET | `/api/admin/stats` | Platform admin email |
| GET | `/api/admin/organizations?q=` | Platform admin email |
| PATCH | `/api/admin/organizations/:id` | freeUsage, maxSeats, features, notes, license |

## Security notes

- Prefer a **short** email list; rotate when people leave  
- Do not put customer “org admin” emails here  
- API checks the allowlist on every `/api/admin` call (not just UI hide)  
- Commit only team emails you’re comfortable having in the image, or use env-only in production  

## Local demo

Default `platform-admins.json` includes `admin@acme.demo` so the seeded user can open Admin.
