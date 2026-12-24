# Vercel Deployment & Environment Guide

## Architecture Overview

- **Frontend Vercel Project:** Root Directory `client/` (Vite React SPA, `npm run build` -> `dist/`, SPA rewrites configured in `client/vercel.json`).
- **Backend Vercel Project:** Root Directory `server/` (Express 5 serverless function at `server/api/index.js`, routed via `server/vercel.json`).
- **Database:** MongoDB Atlas replica set (serverless connection reuse via `connectDB()` in `server/src/config/db.js`).
- **Resume Storage:** Private S3-compatible bucket (`RESUME_STORAGE_PROVIDER=s3`) with browser-to-S3/R2 pre-signed direct uploads to `uploads-pending/` (`POST /api/uploads/resume-session`), bounded server verification, server-side promotion to `resumes/`, and authenticated downloads (`GET /api/applications/:id/resume`), eliminating the 4.5 MB Vercel Function payload bottleneck. Local disk storage is **not persistent** on Vercel serverless functions.
- **Distributed Rate Limiting:** Shared Redis store (`REDIS_URL` via `ioredis` + `rate-limit-redis`, **required** in `NODE_ENV=production` and Vercel environments) with separate namespaces (`rl:api:`, `rl:auth:`, `rl:upload:`), failing open on general API reads and failing closed (`503`) on sensitive auth and upload routes during Redis outages.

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
| `S3_ACCESS_KEY_ID` | Optional | Least-privilege IAM key | Least-privilege IAM key | `PutObject`, `GetObject`, `HeadObject`, `DeleteObject`, `CopyObject` on `uploads-pending/*` & `resumes/*` |
| `S3_SECRET_ACCESS_KEY` | Optional | IAM secret | IAM secret | Never expose in client |
| `S3_ENDPOINT` | Optional | R2/Spaces endpoint if non-AWS | R2/Spaces endpoint if non-AWS | Optional custom S3-compatible endpoint |
| `S3_UPLOAD_URL_EXPIRES_SECONDS` | `300` | `300` | `300` | Pre-signed PUT TTL in seconds (30–900) |
| `S3_DOWNLOAD_URL_EXPIRES_SECONDS` | `120` | `120` | `120` | Pre-signed GET TTL in seconds (30–600) |
| `LOG_LEVEL` | `info` | `info` | `info` | Supports `debug`, `info`, `warn`, `error`, `silent` |
| `SLOW_REQUEST_THRESHOLD_MS` | `1000` | `1000` | `1000` | Flags slow requests in structured JSON logs and metrics |
| `REDIS_URL` | Optional | Distributed Redis URL (`redis://` / `rediss://`) | Distributed Redis URL (`redis://` / `rediss://`) | **Required** in production & Vercel (`rl:api:`, `rl:auth:`, `rl:upload:`) |
| `SENTRY_DSN` | Optional | Optional error tracking DSN | Optional error tracking DSN | External error monitoring credential (if enabled) |

---

## AWS S3 vs. Cloudflare R2 & Orphan Upload Cleanup Strategy

1. **Pre-signed Browser `PUT` Compatibility:**
   - The backend `S3Client` disables default checksum hoisting on pre-signed URLs (`requestChecksumCalculation: 'WHEN_REQUIRED'`) so `@aws-sdk/s3-request-presigner` does not embed empty-body CRC32 checksum query parameters (`x-amz-checksum-crc32=AAAAAA==`).
   - Pre-signed uploads retain `ServerSideEncryption: 'AES256'` and return exact signed headers (`Content-Type` and `x-amz-server-side-encryption: AES256`) in `requiredHeaders`, which the frontend `XMLHttpRequest` sends verbatim.
   - **Bucket CORS Policy:** Configure CORS on AWS S3 / Cloudflare R2 to allow `PUT` from exact `CLIENT_URL` origins with `AllowedHeaders: ["Content-Type", "x-amz-server-side-encryption"]`.
   - **AWS S3 vs Cloudflare R2:** AWS S3 uses standard regional endpoints (omit `S3_ENDPOINT`), whereas Cloudflare R2 uses `S3_REGION=auto`, `S3_ENDPOINT=https://<account_id>.r2.cloudflarestorage.com` (with `forcePathStyle: true`), and treats `AES256` SSE with R2's built-in encryption at rest.
2. **Staging Prefix & Abandoned Upload Cleanup:**
   - Unverified browser `PUT` uploads write only to `uploads-pending/<uuid><ext>`, never directly to `resumes/`.
   - After server verification succeeds, `applyToJob` copies/promotes the object to `resumes/<uuid><ext>` and deletes the `uploads-pending/` object.
   - Configure a 24-hour S3/R2 Bucket Lifecycle expiration rule on the `uploads-pending/` prefix to reap abandoned direct browser uploads automatically, and run `npm --prefix server run db:cleanup-uploads` as a concurrency-safe periodic sweep for expired/failed sessions (which never deletes any object referenced by an `Application`).

---

## Remaining External Setup Before Live Production Cutover

1. **Private Object Storage Bucket (`RESUME_STORAGE_PROVIDER=s3`):** Provision a private AWS S3 or Cloudflare R2 bucket with Block Public Access enabled, configure the `uploads-pending/` 24h Lifecycle rule and CORS (`PUT`, `Content-Type`, `x-amz-server-side-encryption`), and supply least-privilege credentials (`PutObject`, `GetObject`, `HeadObject`, `DeleteObject`).
2. **Distributed Redis Instance (`REDIS_URL`):** Supply an Upstash Redis or compatible TLS Redis (`rediss://`) endpoint so `apiLimiter`, `authLimiter`, and `uploadLimiter` enforce shared limits across Vercel Function instances.
3. **Database & Storage Verification Scripts:** Run `npm --prefix server run db:indexes -- --apply` during release and use `npm --prefix server run db:resumes` / `npm --prefix server run db:cleanup-uploads` for maintenance (`autoIndex` is disabled in production).
