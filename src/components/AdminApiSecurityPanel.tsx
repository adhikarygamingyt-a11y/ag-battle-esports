import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { auth, isOwnerEmail } from '../firebase';
import { resolveApiUrl } from '../utils/capacitorBridge';

type CredentialScope = 'server_secret' | 'server_config' | 'public_client_restricted';

interface SecurityCredentialItem {
  envVar: string;
  label: string;
  category: string;
  scope: CredentialScope;
  configured: boolean;
  requiredFor: string;
  runtimeNote: string;
}

interface SecurityStatusResponse {
  ok: boolean;
  checkedAtMs: number;
  runtime: string;
  publicRepoSafe: boolean;
  summary: {
    totalTracked: number;
    serverSecretsConfigured: number;
    serverSecretsTotal: number;
    ephemeralFallbacksActive: string[];
  };
  protections: {
    corsAllowlist: boolean;
    rateLimiting: boolean;
    securityHeaders: boolean;
    ownerOnlyEndpointGuard: boolean;
    secretRedactedLogging: boolean;
    hmacUsesEnvOrCsprng: boolean;
  };
  credentials: SecurityCredentialItem[];
  manualChecklist: string[];
}

export function AdminApiSecurityPanel() {
  const currentEmail = auth.currentUser?.email || '';
  const isOwner = isOwnerEmail(currentEmail);

  const [status, setStatus] = useState<SecurityStatusResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const loadStatus = useCallback(async () => {
    const user = auth.currentUser;
    if (!user || !isOwnerEmail(user.email)) return;
    setLoading(true);
    setError('');
    try {
      const token = await user.getIdToken();
      const resp = await fetch(resolveApiUrl('/api/admin/security-status'), {
        method: 'GET',
        cache: 'no-store',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });
      if (!resp.ok) {
        const errBody = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || `Request denied (${resp.status})`);
      }
      const data = (await resp.json()) as SecurityStatusResponse;
      setStatus(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load API security status.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOwner) {
      void loadStatus();
    }
  }, [isOwner, loadStatus]);

  // Never render key status metadata for non-owner accounts
  if (!isOwner) return null;

  const protectionEntries = status
    ? [
        { label: 'Strict CORS Allowlist', ok: status.protections.corsAllowlist },
        { label: 'Sliding-Window Rate Limiting', ok: status.protections.rateLimiting },
        { label: 'Security Response Headers', ok: status.protections.securityHeaders },
        { label: 'Owner-Only Access Guard', ok: status.protections.ownerOnlyEndpointGuard },
        { label: 'Secret-Redacted Logging', ok: status.protections.secretRedactedLogging },
        { label: 'Env / CSPRNG HMAC Signing', ok: status.protections.hmacUsesEnvOrCsprng },
      ]
    : [];

  return (
    <div className="rounded-2xl border border-emerald-500/35 bg-[#0b1530] p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
            <Lock className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>Owner-Only API Key &amp; Security Status</span>
          </h3>
          <p className="text-[11.5px] text-[#94a3b8] leading-relaxed">
            Private credentials live strictly inside backend environment variables (Vercel / Cloud Run / GitHub Secrets).
            This view only checks whether each variable is set — secret values, prefixes, and lengths are never sent to the browser.
          </p>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void loadStatus()}
          className="ag-btn sm ghost shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{loading ? 'Checking...' : 'Re-check Status'}</span>
        </button>
      </div>

      {error ? (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/35 px-3.5 py-2.5 text-xs text-rose-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span className="break-words min-w-0 flex-1">{error}</span>
        </div>
      ) : null}

      {status ? (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-xl border border-[#1d315c] bg-[#071128] p-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#94a3b8]">
                Server Secrets Set
              </p>
              <p className="mt-1 text-base font-extrabold text-white font-mono">
                {status.summary.serverSecretsConfigured}/{status.summary.serverSecretsTotal}
              </p>
            </div>
            <div className="rounded-xl border border-[#1d315c] bg-[#071128] p-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#94a3b8]">
                Tracked Env Vars
              </p>
              <p className="mt-1 text-base font-extrabold text-white font-mono">
                {status.summary.totalTracked}
              </p>
            </div>
            <div className="rounded-xl border border-[#1d315c] bg-[#071128] p-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#94a3b8]">
                Public Repo Status
              </p>
              <p className="mt-1 text-sm font-extrabold text-emerald-300">
                {status.publicRepoSafe ? 'Protected' : 'Review'}
              </p>
            </div>
            <div className="rounded-xl border border-[#1d315c] bg-[#071128] p-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#94a3b8]">
                Backend Runtime
              </p>
              <p className="mt-1 text-xs font-extrabold text-sky-300 font-mono">
                {status.runtime}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {protectionEntries.map((item) => (
              <div
                key={item.label}
                className="rounded-xl border border-[#1a2f5c] bg-[#081024] px-3 py-2 flex items-center gap-2 text-xs text-slate-200"
              >
                <ShieldCheck
                  className={`w-4 h-4 shrink-0 ${item.ok ? 'text-emerald-400' : 'text-amber-400'}`}
                />
                <span className="truncate">{item.label}</span>
              </div>
            ))}
          </div>

          {status.summary.ephemeralFallbacksActive.length > 0 ? (
            <div className="rounded-xl border border-amber-500/35 bg-amber-950/25 px-3.5 py-2.5 text-[11.5px] text-amber-200 space-y-1">
              <p className="font-bold flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>Recommended Production Env Variables</span>
              </p>
              <p className="leading-relaxed">
                Set persistent server secrets for{' '}
                <span className="font-mono text-white">
                  {status.summary.ephemeralFallbacksActive.join(', ')}
                </span>{' '}
                in your hosting dashboard so signed tokens stay valid across server restarts and serverless instances.
              </p>
            </div>
          ) : null}

          <div className="space-y-2">
            {status.credentials.map((cred) => {
              const isPublicClient = cred.scope === 'public_client_restricted';
              return (
                <div
                  key={cred.envVar}
                  className="rounded-xl border border-[#1a2f5c] bg-[#081024] p-3 flex flex-wrap items-start justify-between gap-2.5"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <KeyRound className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      <span className="text-xs font-extrabold text-white">{cred.label}</span>
                      <span className="font-mono text-[10.5px] text-sky-300 bg-sky-950/60 border border-sky-500/30 rounded px-1.5 py-0.5">
                        {cred.envVar}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#94a3b8] leading-relaxed">
                      {cred.requiredFor}. {cred.runtimeNote}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10.5px] font-bold ${
                        isPublicClient
                          ? 'border-sky-500/35 bg-sky-950/40 text-sky-300'
                          : cred.configured
                            ? 'border-emerald-500/35 bg-emerald-950/40 text-emerald-300'
                            : 'border-amber-500/35 bg-amber-950/35 text-amber-200'
                      }`}
                    >
                      {isPublicClient ? (
                        <ShieldCheck className="w-3 h-3" />
                      ) : cred.configured ? (
                        <CheckCircle2 className="w-3 h-3" />
                      ) : (
                        <AlertTriangle className="w-3 h-3" />
                      )}
                      <span>
                        {isPublicClient
                          ? 'Client ID (Restrict in GCP)'
                          : cred.configured
                            ? 'Configured (Hidden)'
                            : 'Not Set'}
                      </span>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="rounded-xl border border-[#1a2f5c] bg-[#071128] p-3.5 space-y-1.5">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-sky-300">
              External Console Checklist
            </p>
            <ul className="space-y-1 text-[11px] text-[#94a3b8] list-disc pl-4 leading-relaxed">
              {status.manualChecklist.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        </>
      ) : loading ? (
        <div className="rounded-xl border border-[#1a2f5c] bg-[#081024] p-4 text-xs text-[#94a3b8]">
          Verifying owner-only server security configuration...
        </div>
      ) : null}
    </div>
  );
}
