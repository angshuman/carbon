# Carbon Capture Estimator

Multi-tenant **Node.js + TypeScript + MongoDB** app for screening-level carbon sequestration estimates. Wetlands ship first; additional land types plug into a registry. Organizations are license-aware for commercial rollout.

## Stack

| Layer | Tech |
|-------|------|
| Frontend | Next.js 14, React, TypeScript, Tailwind, Leaflet + Draw |
| Backend | Node.js, Express, TypeScript, Mongoose |
| Database | MongoDB |
| AI reports | OpenAI API |
| Geospatial | Google Earth Engine (live when configured; mock otherwise) |
| Auth | JWT (access + refresh) |

## Features

- **Licensed organizations** — status, tier, seats, expiry, feature flags (`maxRegions`, `aiReports`, `multiLandTypes`, …)
- **Users under orgs** — roles: `owner`, `admin`, `analyst`, `viewer`
- **Regions / AOIs** — draw on map, geocode place search, or import GeoJSON from Google Earth
- **Extensible land types** — `wetland` provider with literature rates; register more in `backend/src/services/landTypes/`
- **Calculations** — area × subtype rates, uncertainty ranges, t C ↔ t CO₂e (×3.67), optional GEE classification mix
- **Reports** — generate (OpenAI or template), edit with version history, regenerate AI, export PDF

## Deploy (production)

**Single platform for a solo team: [Railway](https://railway.app)** — API + web as two Docker services, MongoDB Atlas for the database.

See **[docs/deploy-railway.md](docs/deploy-railway.md)** for step-by-step setup (env vars, GEE key as `GEE_PRIVATE_KEY_JSON`, CORS, domains).

**Stripe subscriptions** → org licenses: **[docs/stripe-billing.md](docs/stripe-billing.md)**.

## Quick start (local)

### Prerequisites

- Node.js 20+
- MongoDB running locally (`mongodb://localhost:27017`) or via Docker

```bash
# Mongo only
docker compose up mongo -d
```

### Install & run

```bash
# from repo root
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env.local
# edit backend/.env — add OPENAI_API_KEY, GEE_*, etc. when ready

npm install
npm run dev
```

- Frontend: http://localhost:3000  
- API: http://localhost:8000/api/health  
- Demo login (auto-seeded): **admin@acme.demo** / **demo1234**

Or seed explicitly:

```bash
npm run seed -w backend
```

## Environment variables

### Backend (`backend/.env`)

| Variable | Purpose |
|----------|---------|
| `MONGODB_URI` | Mongo connection string |
| `JWT_SECRET` / `JWT_REFRESH_SECRET` | Token signing |
| `OPENAI_API_KEY` | AI report narratives |
| `OPENAI_MODEL` | Default `gpt-4o` |
| `OPENAI_BASE_URL` | Default OpenAI endpoint |
| `GEE_SERVICE_ACCOUNT_EMAIL` | Earth Engine service account |
| `GEE_PRIVATE_KEY_PATH` | Path to service account JSON |
| `GEE_PROJECT` | GCP project |
| `GOOGLE_MAPS_API_KEY` | Optional geocoding (else Nominatim) |
| `CORS_ORIGINS` | Frontend origin(s) |
| `SEED_DEMO_DATA` | Auto-create demo org on boot |

### Frontend (`frontend/.env.local`)

| Variable | Purpose |
|----------|---------|
| `NEXT_PUBLIC_API_URL` | Backend base URL (no `/api` suffix) |

## Architecture

```
User AOI → API validates (org license + seats)
  → GEE classify wetland subtypes (or mock)
  → Land-type provider: area × literature rates + uncertainty
  → Store Calculation
  → Optional OpenAI report → versioned Report + PDF
```

### Adding a land type later

1. Implement `LandTypeProvider` in `backend/src/services/landTypes/yourType.ts`
2. `register(yourProvider)` in `registry.ts`
3. Frontend select option appears when you list `/api/land-types`

### License model

- Org fields: `licenseStatus`, `licenseTier`, `maxSeats`, `licenseExpiresAt`, `licenseKey`, `features`
- Mutating routes use `requireValidLicense`
- Seat limits enforced when adding users
- Region/report caps via `features.maxRegions` / `features.maxReports`
- UI: Organization page has a demo “activate license” path for future billing webhooks

## API overview

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/auth/register` | New org + owner (trial) |
| POST | `/api/auth/login` | Login |
| GET | `/api/auth/me` | Current user + org |
| GET/PATCH | `/api/organizations/current` | Org + license |
| POST | `/api/organizations/current/users` | Add user (seats) |
| CRUD | `/api/regions` | AOIs |
| GET | `/api/regions/tools/geocode?q=` | Place search |
| POST | `/api/regions/import/google-earth` | GeoJSON import |
| POST | `/api/calculations` | Run estimate |
| CRUD | `/api/reports` | Generate / update / archive |
| GET | `/api/reports/:id/pdf` | PDF export |
| GET | `/api/land-types` | Registered land types |

## Wetland rates (literature midpoints)

| Subtype | t C / ha / yr | Range |
|---------|---------------|-------|
| Mangroves | 2.3 | 1–10+ |
| Tidal salt marshes | 2.2 | 1–8 |
| Seagrasses | 1.4 | 0.5–5 |
| Peatlands | 0.35 | 0.2–0.5 |
| Freshwater marshes | 1.5 | 0.5–5 |

Screening-level only; pair with field data for credits. Convert C → CO₂e × **3.67**. Account for CH₄ in full GHG balance.

## Project layout

```
carbon/
├── backend/
│   └── src/
│       ├── config/
│       ├── models/          # Organization, User, Region, Calculation, Report
│       ├── middleware/      # auth, license, errors
│       ├── routes/
│       ├── services/
│       │   ├── landTypes/   # extensible providers
│       │   ├── gee.ts
│       │   ├── openai.ts
│       │   └── geocode.ts
│       ├── seed.ts
│       └── index.ts
├── frontend/
│   └── src/app/             # Next.js App Router pages
└── docker-compose.yml
```

## Docker (recommended for local run)

Dev servers are optional. Prefer containers:

```bash
# requires Docker Desktop / Engine
# secrets live in backend/.env (not committed); GEE key in backend/secrets/

docker compose up --build
```

| Service | URL |
|---------|-----|
| Web UI | http://localhost:3000 |
| API | http://localhost:8000/api/health |
| Mongo | internal only (`mongo:27017`) |

Stop:

```bash
docker compose down
```

Hot-reload containers (optional):

```bash
docker compose -f docker-compose.dev.yml up --build
```
