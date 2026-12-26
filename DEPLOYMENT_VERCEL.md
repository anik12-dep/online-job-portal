# Vercel Deployment & Environment Guide (Academic Setup)

## Architecture Overview

JobNest deploys on Vercel using only **one hosted database service (MongoDB Atlas)** and **two Vercel projects**—no external Redis or S3/R2 account is required:

- **Frontend Vercel Project:** Root Directory `client/` (Vite React SPA, `npm run build` -> `dist/`, SPA rewrites configured in `client/vercel.json`).
- **Backend Vercel Project:** Root Directory `server/` (Express 5 serverless function at `server/api/index.js`, routed via `server/vercel.json`).
- **Database & Private Resume Storage:** **MongoDB Atlas** handles application data (`users`, `jobs`, `applications`) and **private resume storage via MongoDB GridFS** (`RESUME_STORAGE_PROVIDER=gridfs`, automatic default in production and Vercel). Resumes are uploaded via authenticated `multipart/form-data`, validated (`.pdf`, `.doc`, `.docx` extension, MIME type, and file signature/DOCX archive check), stored privately in the `resumes` GridFS bucket, and streamed back only to authorized users (`applicant`, job-owning `employer`, or `admin`).
  - *Note:* Direct multipart uploads through Vercel Serverless Functions are subject to Vercel's 4.5 MB HTTP body limit (~4.2 MB max file size in practice). Optional `s3` pre-signed uploads remain supported if full 5 MB external object storage is ever desired.
- **Rate Limiting:** Tiered limiters (`apiLimiter`, `authLimiter`, `uploadLimiter`) default to Express built-in **in-memory rate limiting** per Vercel Function instance when `REDIS_URL` is omitted. Optional `REDIS_URL` remains supported if multi-instance shared rate limiting is enabled later.

---

## Required Environment Variables (Names Only)

### Frontend (`client/`)
| Variable | Local | Vercel Preview / Production | Notes |
| :--- | :--- | :--- | :--- |
| `VITE_API_BASE_URL` | Empty (uses Vite `/api` proxy) | Deployed backend `https://...` URL | Public origin only; never put secrets in `VITE_*` |

### Backend (`server/`) — Minimal Required for Vercel
| Variable | Local | Vercel Preview / Production | Notes |
| :--- | :--- | :--- | :--- |
| `NODE_ENV` | `development` | `production` | Enables HSTS, strict checks, safe errors, `autoIndex=false` |
| `TRUST_PROXY` | `false` | `1` | Required in production; matches Vercel edge proxy |
| `CLIENT_URL` | `http://localhost:5173` | Deployed frontend `https://...` URL | Must be `https://` in production; no wildcards |
| `MONGO_URI` | Local or dev Atlas URI | MongoDB Atlas URI | Hosts collections and GridFS `resumes` bucket |
| `JWT_SECRET` | Dev random secret | Strong random >= 32 chars | Never commit real secrets |
| `COOKIE_SAME_SITE` | `lax` | `none` (if cross-site `*.vercel.app`) or `lax` | `none` automatically sets `Secure=true` |

### Backend (`server/`) — Optional / Defaults Included
| Variable | Default | Notes |
| :--- | :--- | :--- |
| `MONGO_MAX_POOL_SIZE` | `20` (prod) / `10` (dev) | Keep `10`–`20` per serverless instance |
| `JWT_EXPIRES_IN` | `7d` | JWT expiration duration |
| `JWT_COOKIE_NAME` | `jobnest_token` | HttpOnly auth cookie name |
| `JWT_COOKIE_MAX_AGE_DAYS` | `7` | Cookie lifetime in days |
| `RESUME_STORAGE_PROVIDER` | `gridfs` (prod/Vercel), `local` (dev) | `"local"` is blocked in production/Vercel; `"s3"` is optional |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error`, `silent` |
| `SLOW_REQUEST_THRESHOLD_MS` | `1000` | Slow request warning threshold |
| `REDIS_URL` | Unset (in-memory limiter) | Optional `redis://` / `rediss://` for shared rate limits |
| `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_ENDPOINT` | Unset | Only required when `RESUME_STORAGE_PROVIDER=s3` |

---

## Deployment Steps (Vercel + MongoDB Atlas)

1. **Provision MongoDB Atlas:** Create a cluster and database user, allow Vercel outbound connections in Atlas Network Access, and copy the connection string (`MONGO_URI`).
2. **Sync Production Indexes Once:**
   - Dry-run: `npm --prefix server run db:indexes`
   - Apply: `npm --prefix server run db:indexes -- --apply`
3. **Deploy Backend (`server/`):** Create a Vercel project with Root Directory `server/`, configure the minimal required backend env vars above (`NODE_ENV=production`, `TRUST_PROXY=1`, `CLIENT_URL`, `MONGO_URI`, `JWT_SECRET`, `COOKIE_SAME_SITE=none`), and deploy.
4. **Deploy Frontend (`client/`):** Create a Vercel project with Root Directory `client/`, set `VITE_API_BASE_URL` to the deployed backend `https://` URL, deploy, and confirm the backend's `CLIENT_URL` matches the deployed frontend URL exactly.
5. **Verify Live Deployment:** Check `GET /api/health/live` and `GET /api/health/ready`, register/login on the deployed site, post a job, upload a resume (stored privately in Atlas GridFS), and verify authenticated download.
