# Security Summary

**Reviewed Files**: 9 (`server.ts`, `firestore.rules`, `src/apps/AdminApp.tsx`, `src/apps/PlayerApp.tsx`, `src/components/EarnViews.tsx`, `.env.example`, `.github/workflows/build-android-apk.yml`, `android/app/build.gradle`, `package.json`)
**Issues Resolved**: 5

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Host & Protocol Header Injection | `server.ts` | 3455 | `/api/app/version`, `/capacitor.config.json`, and `/config.xml` built `liveUrl` directly from unvalidated `x-forwarded-host` / `host` / `x-forwarded-proto` headers. | Medium | Fixed | Added `resolveSafeLiveOrigin(req)` restricting protocols to `http`/`https`, validating hostname syntax via regex + `URL` parsing, and falling back to a trusted origin. |
| AdMob Reward Integrity & Caps | `server.ts` | 3945, 4111 | `/api/admob/reward/session` trusted client `expectedCoins` bounds loosely, and `/api/admob/reward/verify` allowed rapid claims or omitted daily cap / format match / minimum watch duration enforcement when SSV wasn't forced. | High | Fixed | Synced caps from `settings/public` with a 60s TTL cache, added `MIN_AD_WATCH_MS` (`3000ms`), format matching, per-day claim limits, and optional `ADMOB_REQUIRE_SSV=true` strict server-to-server verification toggle. |
| Non-Atomic Metric File Writes | `server.ts` | 534 | `recordAdMobMetric` wrote directly to `admob-metrics.json`, risking partial/corrupt reads under concurrent updates. | Low | Fixed | Switched to temp-file (`0o600`) write + atomic `fs.renameSync`. |
| Unbounded Firestore Field Lengths & Queries | `firestore.rules`, `src/apps/AdminApp.tsx`, `src/apps/PlayerApp.tsx` | `firestore.rules:120` | `PublicSettings` and `UserProfile` optional string/boolean/numeric fields lacked uniform size bounds, and real-time `onSnapshot` listeners had no upper `limit(...)`. | Medium | Fixed | Added modular schema/type/length validation helpers across `PublicSettings` and `UserProfile` fields matching `firebase-blueprint.json`, deployed updated rules, and bounded all Admin & Player Firestore listeners with `limit(...)`. |
| Admin Render Hook Crash & Spin Timer Leak | `src/apps/AdminApp.tsx`, `src/components/EarnViews.tsx` | `AdminApp.tsx:1445`, `EarnViews.tsx:255` | `AdminApp` placed `useMemo` and `useEffect` hooks after early return gates (`Rendered more hooks than during the previous render`), and `EarnViews` held an uncleaned `setTimeout` during spin animation. | High | Fixed | Hoisted all hooks and derived `useMemo` calculations above every early return in `AdminApp` and added `spinTimerRef` cleanup on unmount in `EarnViews`. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Firebase Auth & Admin RBAC | `server.ts`, `firestore.rules` | Privileged `/api/push/*`, `/api/camera/sessions`, and `/api/admob/reporting` endpoints verify Firebase ID tokens and check active admin roles/permissions; `firestore.rules` enforces verified identity, role claims, and immutable owner protection. |
| Server-Side Secrets & OAuth/AdMob Keys | `server.ts`, `.env.example` | Signing secrets, GitHub tokens, VAPID private keys, and AdMob reporting credentials stay strictly in `process.env` or `0o600` server files and are never exposed in client bundles. |
| SSRF & Web Push Endpoints | `server.ts` | Push subscription endpoints enforce `https:` only and reject localhost, `.local`/`.internal`, and raw IP addresses (`isPrivateOrDisallowedHost`); IP geo lookup ignores private/loopback IPs. |
| Dependency Audit (`bun audit`) | `package.json`, `bun.lock` | Audited lockfile dependencies: 0 issues in custom code; 28 upstream advisories sit exclusively inside transitive build/SDK packages (`tar`, `glob`, `minimatch` in Capacitor/ESLint/Vite PWA tooling, and `@grpc/grpc-js` in Firebase SDK). Left unpinned major upgrades untouched to preserve Android Capacitor 7 compatibility. |

---

## PoC Verification

### 1. Header-Injected `liveUrl` Phishing / Redirect Prevention

#### Summary
| Field | Value |
|---|---|
| Issue Type | Unvalidated Host / Protocol Header Trust |
| Impact | Medium |
| Affected File | `server.ts:3455` |
| Test Scenario | Request `GET /api/app/version` with malicious `X-Forwarded-Host: evil.attacker.com/phish@trusted.com` and `X-Forwarded-Proto: javascript` |

#### How It Was Fixed
Added `resolveSafeLiveOrigin(req)` in `server.ts:3455-3486` to strictly allowlist `http`/`https` protocols, verify the first host token matches `^[a-zA-Z0-9.-]{1,253}(:[0-9]{1,5})?$` without a leading `.`, and cross-check `parsed.host === rawHost` via `new URL(...)`, falling back to `APP_URL` or `DEFAULT_LIVE_ORIGIN`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request enters `GET /api/app/version` (`server.ts:3488`) | Calls `resolveSafeLiveOrigin(req)` |
| 2 | `rawProto` (`javascript`) fails `rawProto === 'http' \|\| rawProto === 'https'` (`server.ts:3460`) | Normalizes protocol to `'https'` |
| 3 | `rawHost` (`evil.attacker.com/phish@trusted.com`) fails regex `/^[a-zA-Z0-9.-]{1,253}(:[0-9]{1,5})?$/` (`server.ts:3464`) | Skips untrusted host and falls back to `DEFAULT_LIVE_ORIGIN` (`server.ts:3485`) |

#### Conclusion
**Fix Verified** - Forged path, `@`, whitespace, or non-HTTP scheme headers cannot alter the `liveUrl` returned to mobile clients.

---

### 2. Instant AdMob Reward Claim & Format Tampering Prevention

#### Summary
| Field | Value |
|---|---|
| Issue Type | Insufficient Reward Claim & Timing Verification |
| Impact | High |
| Affected File | `server.ts:4111` |
| Test Scenario | Client opens `/api/admob/reward/session` for `rewarded` (10 coins) and immediately calls `POST /api/admob/reward/verify` 400ms later with tampered `format: "rewarded_interstitial"` or beyond the daily limit |

#### How It Was Fixed
Bound `/api/admob/reward/session` and `/api/admob/reward/verify` to cached server-side `settings/public` caps (`getPublicAdMobRewardCaps`, `server.ts:3945`), enforced `body.format === session.format`, checked `prevClaimsToday >= caps.dailyLimit`, required native client completion plus `now - session.createdAtMs >= MIN_AD_WATCH_MS` (`3000ms`), and respected `ADMOB_REQUIRE_SSV=true` when enabled.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Tampered verify request reaches `POST /api/admob/reward/verify` (`server.ts:4111`) | Authenticated user & session loaded |
| 2 | `body.format !== session.format` checked (`server.ts:4143`) | Returns `400 Ad format mismatch` |
| 3 | If format matches, `now - session.createdAtMs < MIN_AD_WATCH_MS` checked (`server.ts:4192`) and `prevClaimsToday >= caps.dailyLimit` checked (`server.ts:4172`) | Rejects rapid scripted calls (`400`) and excess daily claims (`429`) before setting `session.consumed = true` |

#### Conclusion
**Fix Verified** - Replay, format swapping, premature completion claims, and daily cap bypasses are rejected before coins can be credited.

---

### 3. Oversized Firestore Settings / Profile Payload Rejection

#### Summary
| Field | Value |
|---|---|
| Issue Type | Unbounded Schema Field Validation & Uncapped Snapshot Reads |
| Impact | Medium |
| Affected File | `firestore.rules:120` |
| Test Scenario | Compromised client or moderator attempts to write a 20,000-char string into `settings/public.rulesText` or a non-boolean into `admobRewardedEnabled` |

#### How It Was Fixed
Added explicit type and byte-length guards (`isValidPublicSettingsBranding`, `isValidPublicSettingsContent`, `isValidPublicSettingsAdMob`, and split `UserProfile` field validators) aligned with `firebase-blueprint.json`, linted with `@firebase/eslint-plugin-security-rules`, deployed live, and bounded client `onSnapshot` listeners with `limit(...)`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Client submits `setDoc` / `updateDoc` on `settings/public` | Evaluated by Firestore rules engine |
| 2 | `isValidPublicSettingsBranding(data)` evaluates `data.rulesText.size() <= 5000` (`firestore.rules:129`) | Condition evaluates `false` |
| 3 | Rule write predicate denies mutation | **Blocked with `PERMISSION_DENIED`** |

#### Conclusion
**Fix Verified** - Malformed types and oversized payloads are rejected at the Firestore security rules layer before reaching storage.

---

### 4. React Conditional Hook Order Stability Fix

#### Summary
| Field | Value |
|---|---|
| Issue Type | Client Crash / Conditional Hook Invocation |
| Impact | High |
| Affected File | `src/apps/AdminApp.tsx:1445` |
| Test Scenario | Admin panel renders initial loading/auth gate (`!authReady \|\| checkingGrant \|\| seeding`), then transitions to authenticated dashboard state in mobile viewport |

#### How It Was Fixed
Moved all derived metrics, `navItems` (`useMemo`), and the active-tab fallback `useEffect` (`src/apps/AdminApp.tsx:1360-1453`) strictly above every conditional `return` gate (`line 1455` and `line 1472`) so every render executes the identical sequence of hooks.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `AdminApp` mounts with `authReady = false` | Executes all `useState`, `useMemo`, and `useEffect` hooks before returning loading gate |
| 2 | `onAuthStateChanged` resolves `authReady = true` and `authorizedAdmin = true` | Re-runs exact same hooks before rendering full dashboard |
| 3 | React reconciler compares hook counts across renders | Hook count & order match 100%, no ErrorBoundary crash |

#### Conclusion
**Fix Verified** - Auth transitions on mobile and desktop no longer trigger `Rendered more hooks than during the previous render`.
