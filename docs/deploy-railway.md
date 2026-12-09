# Deploy to Railway (single platform)

One-person setup: **two services** (API + web) + **MongoDB Atlas**.  
No Vercel, no multi-cloud. Dockerfiles you already have.

---

## Architecture

```text
  Browser ──► Railway "web"  (Next.js, frontend/)
                 │
                 │ NEXT_PUBLIC_API_URL
                 ▼
              Railway "api"  (Express, backend/)
                 │
                 ├── MongoDB Atlas
                 ├── OpenAI
                 ├── Google Earth Engine
                 └── (later) Stripe webhooks
```

| Service | Root directory | Dockerfile | Public? |
|---------|----------------|------------|---------|
| **api** | `backend` | `backend/Dockerfile` | Yes (HTTPS) |
| **web** | `frontend` | `frontend/Dockerfile` | Yes (HTTPS) |
| **Mongo** | Atlas (external) | — | Private URI |

---

## 0. Prerequisites

- [GitHub](https://github.com) repo with this monorepo pushed
- [Railway](https://railway.app) account (GitHub login is fine)
- [MongoDB Atlas](https://www.mongodb.com/cloud/atlas) free or paid cluster
- GEE service account JSON + `GEE_PROJECT`
- OpenAI API key (reports)
- Strong random strings for JWT secrets

---

## 1. MongoDB Atlas (5 minutes)

1. Create a project → **Build a database** → Free (M0) is fine for pilots.
2. **Database Access** → user + password (save them).
3. **Network Access** → **Allow access from anywhere** `0.0.0.0/0` for Railway (simplest solo setup).  
   Later: restrict to Railway IPs if they publish static ranges / private networking.
4. **Connect** → Drivers → copy URI:

   ```text
   mongodb+srv://USER:PASSWORD@cluster0.xxxxx.mongodb.net/carbon?retryWrites=true&w=majority
   ```

Use database name `carbon` (or any name; app uses whatever is in the URI path).

---

## 2. Create Railway project

1. [railway.app/new](https://railway.app/new) → **Deploy from GitHub repo** → select this repo.
2. If Railway offers to deploy the root monorepo once, **you can skip / delete** that service—we want **two** services with explicit roots.

### 2a. API service

1. **New** → **GitHub Repo** (same repo) **or** empty service then connect repo.
2. **Settings**:
   - **Root Directory:** `backend`
   - **Builder:** Dockerfile (auto if `backend/railway.toml` is used)
3. **Variables** (Settings → Variables) — paste:

| Variable | Example / notes |
|----------|-----------------|
| `NODE_ENV` | `production` |
| `PORT` | Leave unset — Railway sets this |
| `MONGODB_URI` | Atlas URI from step 1 (local `MONGODB_URI_PROD` in `backend/.env` — never used by local npm/Docker) |
| `JWT_SECRET` | `openssl rand -hex 32` |
| `JWT_REFRESH_SECRET` | another `openssl rand -hex 32` |
| `JWT_EXPIRES_IN` | `7d` |
| `JWT_REFRESH_EXPIRES_IN` | `30d` |
| `CORS_ORIGINS` | Your web URL (set after web deploys; update once) e.g. `https://web-production-xxxx.up.railway.app` |
| `OPENAI_API_KEY` | `sk-…` |
| `OPENAI_MODEL` | `gpt-4o` |
| `GEE_PROJECT` | GCP project id (e.g. `chronoweve`) |
| `GEE_SERVICE_ACCOUNT_EMAIL` | `…@….iam.gserviceaccount.com` (optional if in JSON) |
| `GEE_PRIVATE_KEY_JSON` | **Entire** service-account JSON as one line/secret (see below) |
| `SEED_DEMO_DATA` | `true` first deploy for demo login; later `false` |
| `GOOGLE_MAPS_API_KEY` | optional |

**GEE key on Railway (important):**

Do **not** rely on `GEE_PRIVATE_KEY_PATH` + file mount. Use:

```bash
# From your machine (minify JSON to one line for easy paste):
jq -c . backend/secrets/gee-service-account.json
```

Paste that single line into Railway variable **`GEE_PRIVATE_KEY_JSON`**.

(Alternative: base64 the file and paste that; the API accepts base64 too.)

4. **Networking** → **Generate domain** → copy public URL, e.g.  
   `https://api-production-xxxx.up.railway.app`  
   Health check: `https://…/api/health` should return JSON with `"status":"ok"`.

### 2b. Web service

1. **New** → same GitHub repo.
2. **Settings**:
   - **Root Directory:** `frontend`
   - **Builder:** Dockerfile
3. **Variables:**

| Variable | Notes |
|----------|--------|
| `NEXT_PUBLIC_API_URL` | **Public API origin only**, no `/api` suffix — e.g. `https://api-production-xxxx.up.railway.app` |

This is baked in at **Docker build** time. If the API URL changes, **redeploy web**.

4. Optional build arg: Railway Docker builds can pass:

   - Variable `NEXT_PUBLIC_API_URL` is enough if the Dockerfile reads it as `ARG`/`ENV` (ours does via build ARG default + you can set:

In Railway UI for Docker, set variable `NEXT_PUBLIC_API_URL` **before** first successful build. Our Dockerfile:

```dockerfile
ARG NEXT_PUBLIC_API_URL=http://localhost:8000
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
```

Railway injects env as build-args for Docker in many setups; if the client still points at localhost, set:

**Settings → Build → Docker build args**  
`NEXT_PUBLIC_API_URL` = `https://your-api.up.railway.app`

5. **Generate domain** for web → e.g. `https://web-production-yyyy.up.railway.app`

### 2c. Wire CORS

On **api** service, set:

```text
CORS_ORIGINS=https://web-production-yyyy.up.railway.app
```

Add custom domains later as a comma-separated list. Redeploy **api**.

---

## 3. Verify

```bash
# Health
curl -s https://YOUR-API.up.railway.app/api/health

# Expect gee: "live" when GEE_PRIVATE_KEY_JSON + GEE_PROJECT are correct
```

Browser:

1. Open web URL  
2. Login (if seeded): `admin@acme.demo` / `demo1234`  
3. Run a small AOI analysis; confirm SSE + map  

---

## 4. Custom domains (optional)

1. Railway service → **Settings → Networking → Custom domain**
2. Add DNS CNAME as Railway shows (`app.yourdomain.com`, `api.yourdomain.com`)
3. Update:
   - `CORS_ORIGINS` on api
   - `NEXT_PUBLIC_API_URL` on web + **redeploy web**

---

## 5. Stripe (same platform)

Billing is implemented — see **[stripe-billing.md](./stripe-billing.md)**.

On **api** service set:

- `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`
- `STRIPE_PRICE_STARTER`, `STRIPE_PRICE_PROFESSIONAL`, `STRIPE_PRICE_ENTERPRISE`
- `APP_PUBLIC_URL` = public **web** URL

Webhook URL in Stripe Dashboard:

```text
https://YOUR-API.up.railway.app/api/billing/webhook
```

---

## 6. Staging

**Duplicate project** on Railway (or second environment):

- Separate Atlas DB (`carbon-staging`)
- `SEED_DEMO_DATA=true`
- Stripe test keys later  

Keep prod seeds off (`SEED_DEMO_DATA=false`) once real orgs exist.

---

## 7. Cost / scale (solo)

| Stage | What to do |
|-------|------------|
| Pilot | Hobby/trial Railway + Atlas M0 |
| Paying users | Railway paid plan, Atlas M10, backups on |
| Heavy GEE | Raise API memory/CPU on Railway; later split a `worker` service (same image) |
| Enterprise “must be Azure” | Reuse same Dockerfiles → Azure Container Apps **once** |

---

## 8. Common failures

| Symptom | Fix |
|---------|-----|
| Web calls `localhost:8000` | `NEXT_PUBLIC_API_URL` wrong at **build**; set + redeploy web |
| CORS errors | `CORS_ORIGINS` must include exact web origin (https, no trailing slash) |
| `gee: not_configured` | `GEE_PRIVATE_KEY_JSON` invalid JSON; use `jq -c` one-liner |
| API crash on boot | Check `MONGODB_URI` / Atlas network `0.0.0.0/0` |
| Build fails monorepo | Root Directory must be `backend` or `frontend`, not repo root |
| Healthcheck fail | Ensure path `/api/health` (api) or `/` (web); give cold start 1–2 min |

---

## 9. Local vs Railway env cheatsheet

| Concern | Local Docker | Railway |
|---------|--------------|---------|
| Mongo | compose `mongo` service | Atlas URI |
| GEE key | file + `GEE_PRIVATE_KEY_PATH` | `GEE_PRIVATE_KEY_JSON` |
| API URL in browser | `http://localhost:8000` | `https://api-….railway.app` |
| CORS | `http://localhost:3000` | web Railway URL |

---

## 10. Checklist (copy/paste)

- [ ] Repo on GitHub  
- [ ] Atlas cluster + URI + `0.0.0.0/0`  
- [ ] Railway project  
- [ ] Service **api** root `backend`, domain, vars, health OK  
- [ ] Service **web** root `frontend`, `NEXT_PUBLIC_API_URL`, domain  
- [ ] `CORS_ORIGINS` updated  
- [ ] Login + one analysis smoke test  
- [ ] Turn off demo seed on prod when ready  

---

## Reference files in repo

| File | Purpose |
|------|---------|
| `backend/Dockerfile` | API image |
| `frontend/Dockerfile` | Next standalone image |
| `backend/railway.toml` | Healthcheck / builder hints |
| `frontend/railway.toml` | Healthcheck / builder hints |
| `backend/.env.example` | Full variable list |

Railway dashboard remains the source of truth for secrets—never commit `.env` or service-account JSON.
