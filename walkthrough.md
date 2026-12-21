# Security Summary

**Reviewed Files**: 14 (`server/apiSecurity.ts`, `api/router.ts`, `server.ts`, `server/apkAutomation.ts`, `src/components/AdminApiSecurityPanel.tsx`, `src/components/AdminCustomizer.tsx`, `src/firebase.ts`, `firestore.rules`, `.gitignore`, `.env.example`, `public/assets/aistudio/*`, `firebase-applet-config.json`, `google-services.json`, `package.json`)
**Issues Resolved**: 9

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Hardcoded Reward Signing Secret | `api/router.ts` | 32 | `ADMOB_REWARD_HMAC_SECRET` fell back to the public string literal `'ag_battle_admob_reward_hmac_v1'`, letting anyone who clones the repo forge rewarded ad signatures. | High | Fixed | Removed the hardcoded fallback and switched to `process.env` with a per-instance random CSPRNG key (`getEphemeralHmacKey()`). |
| Predictable HMAC Secret Fallback | `server.ts` | 534 | If `.data/admob-secret.key` could not be read or written, the Express server derived its signing key from `ROOT_DIR + SUPER_ADMIN_UID`, which are guessable values. | High | Fixed | Replaced the deterministic hash fallback with a random in-memory CSPRNG key (`getEphemeralHmacKey()`). |
| Reflected Cross-Origin Access | `api/router.ts`, `server.ts` | `api/router.ts:874`, `server.ts:2778` | The Vercel API router echoed any incoming `Origin` header into `Access-Control-Allow-Origin`, letting untrusted websites make cross-origin API calls. | High | Fixed | Implemented a strict `isAllowedCorsOrigin()` allowlist in shared `server/apiSecurity.ts` across both runtimes, rejecting untrusted preflight requests with `403`. |
| Unverified Owner Email Bypass | `api/router.ts` | 738 | Owner check matched `caller.email === OWNER_EMAIL` without requiring `caller.emailVerified === true`. | High | Fixed | Updated both runtimes to use `isVerifiedOwnerIdentity()`, which strictly requires verified email (or pinned owner UID). |
| Unreferenced Legacy Prototype Password | `public/assets/aistudio/core_e4b2aabd.js` | 5 | Five unused legacy prototype files in `public/assets/aistudio/` (including `ADMIN_PASS: 'admin123'`) were copied verbatim into `dist/` and Android web assets. | Medium | Fixed | Deleted all 5 unreferenced legacy files (`core_e4b2aabd.js`, `admin_a7f6ab33.js`, `app_8047d98c.js`, `admin_7605a5db.html`, `index_d843a97e.html`), rebuilt `dist/`, and re-synced Android assets. |
| Duplicated Firebase Web Key Literal | `api/router.ts` | 27 | Backend duplicated the Firebase Web API key literal instead of reading environment variables or shared project config. | Low | Fixed | Switched to `process.env.FIREBASE_WEB_API_KEY` (with `VITE_FIREBASE_API_KEY` / `firebase-applet-config.json` fallback) so forks configure their own project cleanly. |
| Missing Rate Limiting & Response Headers | `api/router.ts`, `server.ts` | `api/router.ts:888`, `server.ts:2777` | No uniform sliding-window rate limiting or standard security response headers (`nosniff`, `Referrer-Policy`, `Permissions-Policy`) across `/api/*` endpoints. | Medium | Fixed | Added `SlidingWindowRateLimiter` (stricter limits on `/api/admin/*`, `/api/webhooks/*`, `/api/admob/reward/*`, `/api/push/send`) returning `429` + `Retry-After`, plus iframe-safe response headers via `applyApiSecurityHeaders()`. |
| Error Message & Log Secret Leakage | `api/router.ts`, `server.ts` | `api/router.ts:1859`, `server.ts:1770, 7359` | Raw VAPID validation errors and AdMob OAuth error descriptions could echo tokens or credentials into logs or admin API responses. | Medium | Fixed | Added `redactSensitiveText()` and `safeLogWarn()` to scrub Bearer tokens, API keys, OAuth secrets, and private key blocks before logging or returning errors. |
| Incomplete Git Secret Exclusions & Env Template | `.gitignore`, `.env.example` | 1 | `.gitignore` did not exclude `*.jks`, `*.keystore`, `*.pem`, `*.key`, `*service-account*.json`, `firebase-adminsdk*.json`, `android/local.properties`, or `.vercel/`. `.env.example` omitted several server env vars. | High | Fixed | Hardened `.gitignore` for all credential/keystore/local-config patterns and updated `.env.example` with empty placeholder-only entries for all server variables. |
| External Key Restrictions & Secret Rotation | Google Cloud / Vercel / GitHub Secrets | External | Firebase Web (`firebase-applet-config.json`) and Android (`google-services.json`) client identifiers are public by design and rely on console restrictions; production signing secrets must be set in host dashboards. | Medium | Needs Follow-Up | Restrict Firebase Web key by HTTP referrer and Android key by `com.agbattle.app` + SHA-1/SHA-256 in Google Cloud Console; set `ADMOB_REWARD_HMAC_SECRET` and other optional secrets in Vercel/Cloud Run/GitHub Secrets. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Owner-Only API Security Status | `server/apiSecurity.ts`, `api/router.ts`, `server.ts`, `src/components/AdminApiSecurityPanel.tsx` | `GET /api/admin/security-status` enforces verified owner identity (`401` unauthenticated, `403` non-owner) and returns boolean configured flags only — never secret values, prefixes, lengths, or hashes. |
| Server-Side Secrets & Backend Proxy | `server.ts`, `api/router.ts`, `.env.example` | Gemini, GitHub token, Firebase service account, AdMob OAuth/HMAC, VAPID private key, Vercel deploy hook, and APK webhook secret are read solely from backend `process.env` and never bundled into `dist/`. |
| Public GitHub Clone Simulation | Simulated clone test (clean copy excluding ignored files) | Verified zero private secrets, zero `.env` files, zero `.data/` files, zero keystores, zero `local.properties`, and zero legacy hardcoded passwords in the simulated public clone, built `dist/`, and synced Android assets. |
| Earlier Hardened Protections | `server.ts`, `server/apkAutomation.ts`, `firestore.rules` | Host/protocol header validation (`resolveSafeLiveOrigin`), SSRF IP blocking on APK URLs & Web Push endpoints, constant-time HMAC webhook verification, AdMob reward duration/daily cap checks, and strict Firestore RBAC remain intact. |
| Dependency Audit (`bun audit`) | `package.json`, `bun.lock` | Audited lockfile dependencies: 0 issues in custom app code. Existing advisories (22 high, 5 moderate, 1 low) are inside transitive build/SDK packages (`tar`, `glob`, `minimatch` via Capacitor/ESLint/Vite PWA, and `@grpc/grpc-js` via Firebase SDK). Left unpinned major upgrades untouched to preserve Capacitor 7 Android compatibility. |

---

## PoC Verification

### 1. Forged Rewarded Ad HMAC Signature Using Public Fallback Key
#### Summary
| Field | Value |
|---|---|
| Issue Type | Hardcoded Signing Secret |
| Impact | High |
| Affected File | `api/router.ts:32` |
| Test Scenario | Attacker clones public GitHub repo, takes `'ag_battle_admob_reward_hmac_v1'`, and signs a fake rewarded ad token |

#### How It Was Fixed
Removed the literal fallback secret and routed signing through `getAdMobRewardHmacSecret()`, reading `process.env.ADMOB_REWARD_HMAC_SECRET` / `ADMOB_SSV_HMAC_SECRET` / `ADMOB_SSV_KEY` or generating a 32-byte random CSPRNG key in memory via `getEphemeralHmacKey()`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `signRewardPayload()` requests signing key via `getAdMobRewardHmacSecret()` (`api/router.ts:865`) | Calls env lookup, never reads a hardcoded string |
| 2 | If env var is unset, `getEphemeralHmacKey()` returns a 64-hex random CSPRNG key (`server/apiSecurity.ts:242`) | Forged signature from public repo fails verification |
| 3 | Unit check confirmed key length is 64 hex chars and does not contain `'ag_battle'` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Attackers cloning the public repository can no longer reproduce the backend HMAC signing key.

---

### 2. Untrusted Cross-Origin API Request & Preflight Attack
#### Summary
| Field | Value |
|---|---|
| Issue Type | Permissive / Reflected CORS |
| Impact | High |
| Affected File | `api/router.ts:874`, `server.ts:2778` |
| Test Scenario | Malicious website sends `OPTIONS` and `GET /api/admin/security-status` with `Origin: https://evil-attacker.example` |

#### How It Was Fixed
Enforced `isAllowedCorsOrigin()` allowlisting official AG BATTLE, Capacitor, AI Studio Cloud Run preview, and configured `APP_URL`/`ALLOWED_ORIGINS` origins only.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Live `OPTIONS` request with `Origin: https://evil-attacker.example` enters Express middleware (`server.ts:2786`) | `isAllowedCorsOrigin()` returns `false` |
| 2 | Middleware rejects preflight immediately | Returned **`403 Forbidden`** with no `Access-Control-Allow-Origin` header |
| 3 | Live `OPTIONS` request with `Origin: https://ag-battle.vercel.app` enters middleware | Returned **`204 No Content`** with matching origin and `Vary: Origin` |

#### Conclusion
**Fix Verified** - Untrusted third-party sites are blocked from making cross-origin API calls while official web and mobile origins continue working normally.

---

### 3. Unauthorized Access to Owner-Only API Security Status
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Owner Authorization / Secret Exposure |
| Impact | High |
| Affected File | `server.ts:7361`, `api/router.ts:914` |
| Test Scenario | Unauthenticated caller, regular player, or unverified email matching owner requests `GET /api/admin/security-status` |

#### How It Was Fixed
Added strict token verification followed by `isVerifiedOwnerIdentity()`, returning `401` when unauthenticated and `403` for non-owners or unverified emails. The response payload is generated by `buildOwnerSecurityStatus()`, which outputs boolean configured flags only.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Live unauthenticated `GET /api/admin/security-status` reaches handler | Returned **`401 Unauthorized`** with `X-Content-Type-Options: nosniff` and `X-RateLimit-Remaining: 44` |
| 2 | Unverified owner email & regular player passed to `isVerifiedOwnerIdentity()` in automated test | Both rejected (`false`) |
| 3 | Dummy `GITHUB_TOKEN` set in env and passed through `buildOwnerSecurityStatus()` | JSON response contained `configured: true` only; raw token string absent |

#### Conclusion
**Fix Verified** - Only the verified owner account can inspect integration status, and raw secret values are never transmitted to the browser.

---

### 4. Abuse / Brute-Force Rate Limiting & Secret Log Redaction
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Rate Limiting & Secret Leakage in Logs |
| Impact | Medium |
| Affected File | `server/apiSecurity.ts:154`, `server/apiSecurity.ts:219` |
| Test Scenario | Burst of requests exceeding per-window quota, and error string containing a Bearer token + `client_secret=...` |

#### How It Was Fixed
Added memory-bounded `SlidingWindowRateLimiter` returning `429 Too Many Requests` with `Retry-After`, and `redactSensitiveText()` scrubbing token/key patterns before logging or returning OAuth errors.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | 3rd request arrives within a 2-request window in automated test | `allowed: false`, `retryAfterSec >= 1` |
| 2 | Error string with Bearer JWT and `client_secret=supersecret123` passed to `redactSensitiveText()` | Both values replaced with `[REDACTED]` |

#### Conclusion
**Fix Verified** - High-frequency abuse is throttled and sensitive values cannot leak through sanitized error responses or warning logs.
