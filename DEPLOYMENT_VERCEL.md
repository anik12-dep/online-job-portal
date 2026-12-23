# Vercel Deployment & Environment Guide

## Architecture Overview

- **Frontend Vercel Project:** Root Directory `client/` (Vite React SPA, `npm run build` -> `dist/`, SPA rewrites configured in `client/vercel.json`).
- **Backend Vercel Project:** Root Directory `server/` (Express 5 serverless function at `server/api/index.js`, routed via `server/vercel.json`).
- **Database:** MongoDB Atlas replica set (serverless connection reuse via `connectDB()` in `server/src/config/db.js`).
- **Resume Storage:** Private S3-compatible bucket (`RESUME_STORAGE_PROVIDER=s3`). Local disk storage is **not persistent** on Vercel serverless functions.

---

## Required Environment Variables (Names Only)

### Frontend (`client/`)
| Variable | Local | Vercel Preview | Vercel Production | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `VITE_API_BASE_URL` | Empty (uses Vite `/api` proxy) | Preview backend `https://...` URL | Production backend `https://...` URL | Public origin only; never put secrets in `VITE_*` |

### Backend (`server/`)
| Variable | Local | Vercel Preview | Vercel Production | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `NODE_ENV` | `development` | `production` | `production` | Enables HSTS, strict env checks, safe error messages, `autoIndex=false` |
| `TRUST_PROXY` | `false` | `1` | `1` | Required explicitly in production; matches Vercel edge proxy |
| `CLIENT_URL` | `http://localhost:5173` | Preview frontend `https://...` URL | Production frontend `https://...` URL | Must be `https://` in production; no wildcards |
| `MONGO_URI` | Local or dev Atlas URI | Staging/Preview Atlas URI | Production Atlas URI | Never commit real URIs |
| `MONGO_MAX_POOL_SIZE` | `10` | `5`–`10` | `10`–`20` | Keep low per serverless function to protect Atlas connection limits |
| `JWT_SECRET` | Dev random secret | Strong random >= 32 chars | Unique strong random >= 32 chars | Enforced >= 32 chars in production |
| `JWT_EXPIRES_IN` | `7d` | `7d` | `7d` | JWT expiration duration |
| `JWT_COOKIE_NAME` | `jobnest_token` | `jobnest_token` | `jobnest_token` | HttpOnly auth cookie name |
| `JWT_COOKIE_MAX_AGE_DAYS` | `7` | `7` | `7` | Cookie lifetime in days |
| `COOKIE_SAME_SITE` | `lax` | `none` (if cross-site) or `lax` | `none` (if cross-site) or `lax` | `none` automatically enforces `Secure=true` |
| `RESUME_STORAGE_PROVIDER` | `local` | `s3` | `s3` | Must be `s3` on Vercel for persistent private storage |
| `S3_BUCKET` | Optional | Private bucket name | Private bucket name | Bucket must block all public access |
| `S3_REGION` | Optional | Bucket region (or `auto` for R2) | Bucket region (or `auto` for R2) | Required when `RESUME_STORAGE_PROVIDER=s3` |
| `S3_ACCESS_KEY_ID` | Optional | Least-privilege IAM key | Least-privilege IAM key | PutObject / GetObject / DeleteObject on `resumes/*` only |
| `S3_SECRET_ACCESS_KEY` | Optional | IAM secret | IAM secret | Never expose in client |
| `S3_ENDPOINT` | Optional | R2/Spaces endpoint if non-AWS | R2/Spaces endpoint if non-AWS | Optional custom S3-compatible endpoint |
| `LOG_LEVEL` | `info` | `info` | `info` | Supports `debug`, `info`, `warn`, `error`, `silent` |
| `SLOW_REQUEST_THRESHOLD_MS` | `1000` | `1000` | `1000` | Flags slow requests in structured JSON logs and metrics |
| `REDIS_URL` | Optional | Distributed Redis URL | Distributed Redis URL | Required for cross-instance rate limiting on Vercel |
| `SENTRY_DSN` | Optional | Optional error tracking DSN | Optional error tracking DSN | External error monitoring credential (if enabled) |

---

## Known Serverless Constraints & Production Blockers

1. **Private Object Storage (`RESUME_STORAGE_PROVIDER=s3`):** Required before production deployment on Vercel because Vercel's filesystem is ephemeral and non-shared across invocations.
2. **Distributed Rate Limiting (`REDIS_URL`):** The built-in `express-rate-limit` memory store is per-process and does **not** enforce global limits across concurrent Vercel Function instances. Wire a shared Redis store (e.g., Upstash Redis / `rate-limit-redis`) before relying on rate limits at scale.
3. **Vercel Request Payload Limit (4.5 MB):** Vercel Functions cap incoming request bodies at 4.5 MB; uploads between 4.5 MB and 5 MB will be rejected at Vercel's edge unless direct pre-signed S3 uploads are introduced or client max size is lowered to 4 MB.
4. **Index Sync:** Run `npm --prefix server run db:indexes` (dry-run) and `npm --prefix server run db:indexes -- --apply` during deployment because `autoIndex` is disabled in production.
