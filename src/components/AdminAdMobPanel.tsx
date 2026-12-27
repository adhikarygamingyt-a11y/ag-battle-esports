import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Coins,
  Copy,
  DollarSign,
  Eye,
  Link2,
  Megaphone,
  MousePointerClick,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Tv,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { auth } from '../firebase';
import { PublicSettings } from '../types/ag';
import {
  ADMOB_PROD_APP_ID,
  ADMOB_PROD_REWARDED_UNIT_ID,
  ADMOB_REWARDED_ONLY_MODE,
  ADMOB_TEST_APP_ID,
  ADMOB_TEST_UNIT_IDS,
  AdMobPlacement,
  isGoogleTestAdId,
} from '../utils/admobBridge';
import { resolveApiUrl, safeParseJsonResponse } from '../utils/capacitorBridge';

interface AdMobErrorEntry {
  atMs?: number;
  createdAtMs?: number;
  format: string;
  placement?: string;
  errorCode?: string | number;
  errorMessage?: string;
  isNoFill?: boolean;
}

interface AdMobDailyStatEntry {
  dayKey: string;
  rewardedCompletions: number;
  coinsDistributed: number;
  failed: number;
  noFill: number;
}

interface AdMobRewardTransactionEntry {
  txId: string;
  userId: string;
  format: string;
  placement: string;
  coins: number;
  atMs: number;
  status: 'SUCCESS' | string;
}

interface AdMobReportingResponse {
  tracked: {
    impressions: number;
    clicks: number;
    loaded: number;
    failed: number;
    failedRewardRequests?: number;
    noFillCount?: number;
    pendingVerificationCount?: number;
    rewardedCompletions: number;
    coinsDistributed: number;
    byFormat: Record<
      string,
      { impressions: number; clicks: number; rewarded: number; failed?: number; noFill?: number }
    >;
    byPlacement?: Record<
      string,
      { impressions: number; clicks: number; rewarded: number; failed: number; noFill?: number }
    >;
    dailyStats?: AdMobDailyStatEntry[];
    recentRewards?: AdMobRewardTransactionEntry[];
    recentErrors?: AdMobErrorEntry[];
    updatedAtMs: number;
  };
  admobReport: {
    configured: boolean;
    connected?: boolean;
    authStatus?: 'unconfigured' | 'connected' | 'reauth_required' | 'error';
    requiresReauth?: boolean;
    errorCode?: string;
    clientMatchHint?: 'matched' | 'mismatch_possible' | 'missing_credentials' | 'unknown';
    tokenSource?: 'oauth_reconnect' | 'env' | 'none';
    scope?: string;
    redirectUri?: string;
    envStatus?: {
      publisherId: boolean;
      clientId: boolean;
      clientSecret: boolean;
      refreshToken: boolean;
    };
    lastSuccessAtMs?: number;
    lastCheckedAtMs?: number;
    estimatedEarningsUsd: number;
    impressions: number;
    clicks: number;
    observedEcpmUsd: number;
    matchRate: number;
    periodDays: number;
    error?: string;
  };
  rewardVerification?: {
    ssvRequired: boolean;
    mode: string;
    ssvEndpointPath: string;
  };
}

interface AdminAdMobPanelProps {
  setDraft: PublicSettings;
  setSetDraft: React.Dispatch<React.SetStateAction<PublicSettings>>;
  onSaveAll: (e: React.FormEvent) => void;
  showToast: (msg: string) => void;
}

const PLACEMENT_OPTIONS: { id: AdMobPlacement; label: string; desc: string }[] = [
  { id: 'home', label: 'Home Screen', desc: 'Dashboard native & banner below contests' },
  { id: 'tournaments', label: 'Tournaments', desc: 'Upcoming match browsing list' },
  { id: 'results', label: 'Match Results', desc: 'Completed results & App Promo cards' },
  { id: 'free_match', label: 'Free Match', desc: 'Free entry match listing screens' },
  { id: 'earn', label: 'AG Coins & Earn', desc: 'Earn hub, Watch & Earn, & rewards' },
];

export function AdminAdMobPanel({
  setDraft,
  setSetDraft,
  onSaveAll,
  showToast,
}: AdminAdMobPanelProps) {
  const [report, setReport] = useState<AdMobReportingResponse | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [reportError, setReportError] = useState('');
  const [rewardFilterUid, setRewardFilterUid] = useState('');
  const [reconnecting, setReconnecting] = useState(false);
  const [testingConnection, setTestingConnection] = useState(false);
  const [oauthNotice, setOauthNotice] = useState('');
  const oauthPopupRef = useRef<Window | null>(null);
  const oauthPollRef = useRef<number | null>(null);

  const loadReporting = useCallback(async () => {
    const user = auth.currentUser;
    if (!user) return;
    setLoadingReport(true);
    setReportError('');
    try {
      const token = await user.getIdToken();
      const resp = await fetch(resolveApiUrl('/api/admob/reporting'), {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const data = await safeParseJsonResponse<AdMobReportingResponse & { error?: string }>(resp);
      if (!resp.ok || !data) {
        setReportError(
          data?.error ||
            `Could not load AdMob reporting metrics right now (HTTP ${resp.status}).`
        );
        setReport((prev) =>
          prev || {
            tracked: {
              impressions: 0,
              clicks: 0,
              loaded: 0,
              failed: 0,
              failedRewardRequests: 0,
              noFillCount: 0,
              pendingVerificationCount: 0,
              rewardedCompletions: 0,
              coinsDistributed: 0,
              byFormat: {},
              dailyStats: [],
              recentRewards: [],
              recentErrors: [],
              updatedAtMs: Date.now(),
            },
            admobReport: {
              configured: false,
              estimatedEarningsUsd: 0,
              impressions: 0,
              clicks: 0,
              observedEcpmUsd: 0,
              matchRate: 0,
              periodDays: 30,
            },
          }
        );
        return;
      }
      setReport(data);
    } catch {
      setReportError('Network error while refreshing AdMob metrics.');
    } finally {
      setLoadingReport(false);
    }
  }, []);

  useEffect(() => {
    void loadReporting();
  }, [loadReporting]);

  const stopOAuthPolling = useCallback(() => {
    if (oauthPollRef.current !== null) {
      window.clearInterval(oauthPollRef.current);
      oauthPollRef.current = null;
    }
  }, []);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (oauthPopupRef.current && event.source !== oauthPopupRef.current) return;
      const payload = event.data as { type?: string; error?: string; warning?: string } | null;
      if (!payload || typeof payload !== 'object') return;
      if (payload.type === 'ADMOB_OAUTH_SUCCESS') {
        stopOAuthPolling();
        oauthPopupRef.current = null;
        setReconnecting(false);
        setOauthNotice(
          payload.warning || 'AdMob reauthorized! Verifying live AdMob Reporting API...'
        );
        void loadReporting();
        showToast(payload.warning ? 'AdMob token saved with notice.' : 'AdMob connected successfully.');
      } else if (payload.type === 'ADMOB_OAUTH_ERROR') {
        stopOAuthPolling();
        oauthPopupRef.current = null;
        setReconnecting(false);
        const errMsg = payload.error || 'AdMob OAuth authorization failed.';
        setOauthNotice(errMsg);
        showToast(errMsg);
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      stopOAuthPolling();
    };
  }, [loadReporting, showToast, stopOAuthPolling]);

  const handleTestConnection = useCallback(async () => {
    const user = auth.currentUser;
    if (!user) return;
    setTestingConnection(true);
    setOauthNotice('');
    try {
      const token = await user.getIdToken();
      const resp = await fetch(resolveApiUrl('/api/admob/oauth/test'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const data = await safeParseJsonResponse<{
        admobReport?: AdMobReportingResponse['admobReport'];
        error?: string;
      }>(resp);
      if (!resp.ok || !data?.admobReport) {
        const msg = data?.error || `Connection test failed (HTTP ${resp.status}).`;
        setOauthNotice(msg);
        showToast(msg);
        return;
      }
      setReport((prev) =>
        prev
          ? { ...prev, admobReport: data.admobReport! }
          : {
              tracked: {
                impressions: 0,
                clicks: 0,
                loaded: 0,
                failed: 0,
                rewardedCompletions: 0,
                coinsDistributed: 0,
                byFormat: {},
                updatedAtMs: Date.now(),
              },
              admobReport: data.admobReport!,
            }
      );
      if (data.admobReport.connected && !data.admobReport.error) {
        setOauthNotice('Live AdMob Reporting API connection verified.');
        showToast('AdMob API Connected.');
      } else {
        setOauthNotice(data.admobReport.error || 'AdMob Reporting API is not connected.');
      }
    } catch {
      setOauthNotice('Network error while testing AdMob API connection.');
    } finally {
      setTestingConnection(false);
    }
  }, [showToast]);

  const handleReconnectAdMob = useCallback(async () => {
    const user = auth.currentUser;
    if (!user) return;
    setReconnecting(true);
    setOauthNotice('');
    try {
      const token = await user.getIdToken();
      const resp = await fetch(resolveApiUrl('/api/admob/oauth/url'), {
        headers: { Authorization: `Bearer ${token}` },
        credentials: 'include',
        cache: 'no-store',
      });
      const data = await safeParseJsonResponse<{
        url?: string;
        redirectUri?: string;
        error?: string;
      }>(resp);
      if (!resp.ok || !data?.url) {
        setReconnecting(false);
        const msg =
          data?.error ||
          `Could not start AdMob OAuth reauthorization (HTTP ${resp.status}).`;
        setOauthNotice(msg);
        showToast(msg);
        return;
      }
      const popup = window.open(
        data.url,
        'admob_oauth_popup',
        'width=560,height=700,noopener=no,noreferrer=no'
      );
      if (!popup) {
        setReconnecting(false);
        setOauthNotice('Popup was blocked by the browser. Allow popups for this site and click Reconnect AdMob again.');
        showToast('Popup blocked — allow popups and retry.');
        return;
      }
      oauthPopupRef.current = popup;
      stopOAuthPolling();
      oauthPollRef.current = window.setInterval(() => {
        if (!oauthPopupRef.current || oauthPopupRef.current.closed) {
          stopOAuthPolling();
          oauthPopupRef.current = null;
          setReconnecting(false);
          void loadReporting();
        }
      }, 600);
    } catch {
      setReconnecting(false);
      setOauthNotice('Network error while preparing AdMob OAuth authorization.');
    }
  }, [loadReporting, showToast, stopOAuthPolling]);

  useEffect(() => {
    if (!ADMOB_REWARDED_ONLY_MODE) return;
    setSetDraft((s) => {
      const nextAppId =
        !s.admobAppId?.trim() || isGoogleTestAdId(s.admobAppId)
          ? ADMOB_PROD_APP_ID
          : s.admobAppId;
      const nextRewardedId =
        !s.admobRewardedUnitId?.trim() || isGoogleTestAdId(s.admobRewardedUnitId)
          ? ADMOB_PROD_REWARDED_UNIT_ID
          : s.admobRewardedUnitId;
      const alreadySynced =
        s.admobTestMode === false &&
        s.admobBannerEnabled === false &&
        s.admobInterstitialEnabled === false &&
        s.admobRewardedInterstitialEnabled === false &&
        s.admobNativeEnabled === false &&
        s.admobAppPromoEnabled === false &&
        s.admobAppOpenEnabled === false &&
        s.admobAutoTimerEnabled === false &&
        s.admobAppId === nextAppId &&
        s.admobRewardedUnitId === nextRewardedId;
      if (alreadySynced) return s;
      return {
        ...s,
        admobTestMode: false,
        admobBannerEnabled: false,
        admobInterstitialEnabled: false,
        admobRewardedEnabled: s.admobRewardedEnabled !== false,
        admobRewardedInterstitialEnabled: false,
        admobNativeEnabled: false,
        admobAppPromoEnabled: false,
        admobAppOpenEnabled: false,
        admobAutoTimerEnabled: false,
        admobAppId: nextAppId,
        admobRewardedUnitId: nextRewardedId,
      };
    });
  }, [setSetDraft]);

  const activePlacements = new Set(
    (setDraft.admobBannerPositionsCsv || 'home,tournaments,results,free_match,earn')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );

  const togglePlacement = (id: AdMobPlacement) => {
    const next = new Set(activePlacements);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSetDraft((s) => ({
      ...s,
      admobBannerPositionsCsv: Array.from(next).join(','),
    }));
  };

  const renderToggle = (
    key: keyof PublicSettings,
    title: string,
    description: string
  ) => {
    const enabled = setDraft[key] !== false;
    return (
      <div
        key={String(key)}
        className="rounded-xl border border-[#1d315c] bg-[#081024] p-3.5 flex items-center justify-between gap-3"
      >
        <div className="min-w-0">
          <div className="text-xs font-extrabold text-white">{title}</div>
          <div className="text-[11px] text-[#94a3b8] mt-0.5">{description}</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          onClick={() =>
            setSetDraft((s) => ({
              ...s,
              [key]: s[key] === false,
            }))
          }
          className={`w-12 h-7 rounded-full p-1 transition-colors shrink-0 ${
            enabled ? 'bg-[#2563eb]' : 'bg-[#1a294d]'
          }`}
        >
          <span
            className={`block w-5 h-5 rounded-full bg-white transition-transform ${
              enabled ? 'translate-x-5' : 'translate-x-0'
            }`}
          />
        </button>
      </div>
    );
  };

  const trackedCtr =
    report && report.tracked.impressions > 0
      ? ((report.tracked.clicks / report.tracked.impressions) * 100).toFixed(2)
      : '0.00';

  return (
    <form onSubmit={onSaveAll} className="space-y-5">
      {/* Header */}
      <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold text-white flex items-center gap-2">
            <Megaphone className="w-5 h-5 text-[#38bdf8]" />
            <span>
              {ADMOB_REWARDED_ONLY_MODE
                ? 'Google AdMob — Rewarded Ad Only'
                : 'Google AdMob Advertising Control'}
            </span>
          </h2>
          <p className="text-xs text-[#94a3b8] mt-0.5">
            {ADMOB_REWARDED_ONLY_MODE
              ? 'Only your live Google AdMob Rewarded Video Ad is active. All other ad formats are turned off until you choose to add their IDs.'
              : 'Configure Google AdMob formats, placements, rewarded AG Coins, production unit IDs, and view live reporting metrics.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadReporting()}
            disabled={loadingReport}
            className="h-10 px-3.5 rounded-xl border border-[#233b6e] bg-[#091229] hover:bg-[#102045] text-xs font-bold text-white inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingReport ? 'animate-spin' : ''}`} />
            <span>Refresh Stats</span>
          </button>
          <button
            type="submit"
            className="h-10 px-4 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] text-xs font-extrabold text-white inline-flex items-center gap-2 shadow"
          >
            <Save className="w-4 h-4" />
            <span>Save AdMob Settings</span>
          </button>
        </div>
      </div>

      {/* Performance & Monetization Summary */}
      <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#38bdf8]" />
            <span>Ad Performance &amp; Monetization Summary</span>
          </h3>
          {report?.admobReport?.connected && !report?.admobReport?.error ? (
            <span className="text-[11px] font-bold text-emerald-300 inline-flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Connected (Last {report.admobReport.periodDays || 30} Days)</span>
            </span>
          ) : report?.admobReport?.requiresReauth || report?.admobReport?.authStatus === 'reauth_required' ? (
            <span className="text-[11px] font-bold text-amber-300 inline-flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Reauthorization Required</span>
            </span>
          ) : report?.admobReport?.configured ? (
            <span className="text-[11px] font-bold text-rose-300 inline-flex items-center gap-1">
              <XCircle className="w-3.5 h-3.5" />
              <span>Connection Error</span>
            </span>
          ) : (
            <span className="text-[11px] font-semibold text-[#94a3b8]">
              Not Connected · In-App Summary Only
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
          <div className="rounded-xl border border-[#1a2f5c] bg-[#081024] p-3">
            <div className="text-[10.5px] text-[#94a3b8] font-bold flex items-center gap-1">
              <DollarSign className="w-3.5 h-3.5 text-emerald-400" />
              <span>Est. Revenue (30d)</span>
            </div>
            <p className="text-lg font-black text-emerald-400 mt-1 tabular-nums">
              ${(report?.admobReport?.estimatedEarningsUsd ?? 0).toFixed(2)}
            </p>
          </div>
          <div className="rounded-xl border border-[#1a2f5c] bg-[#081024] p-3">
            <div className="text-[10.5px] text-[#94a3b8] font-bold flex items-center gap-1">
              <Eye className="w-3.5 h-3.5 text-sky-400" />
              <span>Impressions</span>
            </div>
            <p className="text-lg font-black text-white mt-1 tabular-nums">
              {Math.max(
                report?.admobReport?.impressions ?? 0,
                report?.tracked?.impressions ?? 0
              ).toLocaleString('en-IN')}
            </p>
          </div>
          <div className="rounded-xl border border-[#1a2f5c] bg-[#081024] p-3">
            <div className="text-[10.5px] text-[#94a3b8] font-bold flex items-center gap-1">
              <MousePointerClick className="w-3.5 h-3.5 text-purple-400" />
              <span>Clicks (CTR {trackedCtr}%)</span>
            </div>
            <p className="text-lg font-black text-white mt-1 tabular-nums">
              {Math.max(
                report?.admobReport?.clicks ?? 0,
                report?.tracked?.clicks ?? 0
              ).toLocaleString('en-IN')}
            </p>
          </div>
          <div className="rounded-xl border border-[#1a2f5c] bg-[#081024] p-3">
            <div className="text-[10.5px] text-[#94a3b8] font-bold flex items-center gap-1">
              <Activity className="w-3.5 h-3.5 text-amber-400" />
              <span>Observed eCPM</span>
            </div>
            <p className="text-lg font-black text-amber-300 mt-1 tabular-nums">
              ${(report?.admobReport?.observedEcpmUsd ?? 0).toFixed(2)}
            </p>
          </div>
          <div className="rounded-xl border border-[#1a2f5c] bg-[#081024] p-3">
            <div className="text-[10.5px] text-[#94a3b8] font-bold flex items-center gap-1">
              <Tv className="w-3.5 h-3.5 text-sky-300" />
              <span>Rewarded Watched</span>
            </div>
            <p className="text-lg font-black text-white mt-1 tabular-nums">
              {(report?.tracked?.rewardedCompletions ?? 0).toLocaleString('en-IN')}
            </p>
          </div>
          <div className="rounded-xl border border-[#1a2f5c] bg-[#081024] p-3">
            <div className="text-[10.5px] text-[#94a3b8] font-bold flex items-center gap-1">
              <Coins className="w-3.5 h-3.5 text-[#f5b727]" />
              <span>Coins Rewarded</span>
            </div>
            <p className="text-lg font-black text-[#f5b727] mt-1 tabular-nums">
              {(report?.tracked?.coinsDistributed ?? 0).toLocaleString('en-IN')}
            </p>
          </div>
          <div className="rounded-xl border border-[#1a2f5c] bg-[#081024] p-3">
            <div className="text-[10.5px] text-[#94a3b8] font-bold flex items-center gap-1">
              <Activity className="w-3.5 h-3.5 text-orange-400" />
              <span>No-Fill Count</span>
            </div>
            <p className="text-lg font-black text-orange-300 mt-1 tabular-nums">
              {(report?.tracked?.noFillCount ?? 0).toLocaleString('en-IN')}
            </p>
          </div>
          <div className="rounded-xl border border-[#1a2f5c] bg-[#081024] p-3">
            <div className="text-[10.5px] text-[#94a3b8] font-bold flex items-center gap-1">
              <Activity className="w-3.5 h-3.5 text-rose-400" />
              <span>Failed Reward Req</span>
            </div>
            <p className="text-lg font-black text-rose-300 mt-1 tabular-nums">
              {(report?.tracked?.failedRewardRequests ?? report?.tracked?.failed ?? 0).toLocaleString('en-IN')}
            </p>
          </div>
          <div className="rounded-xl border border-[#1a2f5c] bg-[#081024] p-3">
            <div className="text-[10.5px] text-[#94a3b8] font-bold flex items-center gap-1">
              <RefreshCw className="w-3.5 h-3.5 text-sky-400" />
              <span>Pending Verif</span>
            </div>
            <p className="text-lg font-black text-sky-300 mt-1 tabular-nums">
              {(report?.tracked?.pendingVerificationCount ?? 0).toLocaleString('en-IN')}
            </p>
          </div>
        </div>

        {reportError ? (
          <p className="text-[11px] text-rose-200 bg-rose-950/35 border border-rose-500/35 rounded-xl px-3 py-2">
            {reportError}
          </p>
        ) : null}

        {/* AdMob Reporting API & Reward Verification Status Bar (kept strictly separate) */}
        <div className="rounded-xl border border-[#1a2f5c] bg-[#081024] p-3 space-y-2.5 text-[11px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 min-w-0">
              <span className="text-[#94a3b8]">
                <strong className="text-slate-200">AdMob API:</strong>{' '}
                {report?.admobReport?.connected && !report?.admobReport?.error ? (
                  <span className="text-emerald-300 font-bold">Connected</span>
                ) : report?.admobReport?.requiresReauth ? (
                  <span className="text-amber-300 font-bold">Reauth Required</span>
                ) : report?.admobReport?.configured ? (
                  <span className="text-rose-300 font-bold">Disconnected</span>
                ) : (
                  <span className="text-slate-400 font-semibold">Not Configured</span>
                )}
              </span>
              <span className="text-[#94a3b8]">
                <strong className="text-slate-200">Last Sync:</strong>{' '}
                {report?.admobReport?.lastSuccessAtMs
                  ? new Date(report.admobReport.lastSuccessAtMs).toLocaleString('en-IN')
                  : 'Never'}
              </span>
              <span className="text-[#94a3b8]">
                <strong className="text-slate-200">Reward Verification:</strong>{' '}
                <span className="text-sky-300 font-bold">
                  {report?.rewardVerification?.ssvRequired
                    ? 'Strict Google SSV'
                    : 'Active (SSV + Signed Session)'}
                </span>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={testingConnection || loadingReport}
                onClick={() => void handleTestConnection()}
                className="h-8 px-2.5 rounded-lg border border-[#243d75] bg-[#0f1d3e] hover:bg-[#162957] text-[11px] font-bold text-sky-200 inline-flex items-center gap-1.5 transition-colors disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${testingConnection ? 'animate-spin' : ''}`} />
                <span>{testingConnection ? 'Testing...' : 'Test Connection'}</span>
              </button>
              <button
                type="button"
                disabled={reconnecting}
                onClick={() => void handleReconnectAdMob()}
                className="h-8 px-3 rounded-lg bg-[#1ea1ff] hover:bg-[#168ce0] text-[11px] font-extrabold text-white inline-flex items-center gap-1.5 transition-colors disabled:opacity-60"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>{reconnecting ? 'Authorizing...' : 'Reconnect AdMob'}</span>
              </button>
            </div>
          </div>

          {report?.admobReport?.envStatus ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-[#94a3b8] pt-1 border-t border-[#16274d]">
              {[
                ['Publisher ID', report.admobReport.envStatus.publisherId],
                ['Client ID', report.admobReport.envStatus.clientId],
                ['Client Secret', report.admobReport.envStatus.clientSecret],
                ['Refresh Token', report.admobReport.envStatus.refreshToken],
              ].map(([label, ok]) => (
                <span key={String(label)} className="inline-flex items-center gap-1">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${ok ? 'bg-emerald-400' : 'bg-rose-400'}`}
                  />
                  <span>{label}</span>
                </span>
              ))}
              {report.admobReport.clientMatchHint === 'mismatch_possible' ? (
                <span className="text-amber-300 font-semibold">
                  · OAuth Client mismatch detected
                </span>
              ) : null}
              {report.admobReport.tokenSource === 'oauth_reconnect' ? (
                <span className="text-sky-300">· Active token from OAuth Reconnect</span>
              ) : null}
            </div>
          ) : null}

          {report?.admobReport?.redirectUri &&
          (!report.admobReport.connected || report.admobReport.requiresReauth) ? (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#16274d] text-[10.5px] text-slate-300">
              <span className="min-w-0 break-all">
                OAuth Callback URI:{' '}
                <code className="font-mono text-sky-300">{report.admobReport.redirectUri}</code>
              </span>
              <button
                type="button"
                onClick={() => {
                  const uri = report.admobReport.redirectUri || `${window.location.origin}/api/admob/oauth/callback`;
                  void navigator.clipboard?.writeText(uri);
                  showToast('OAuth Callback URI copied.');
                }}
                className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded border border-[#243d75] bg-[#0f1d3e] hover:bg-[#162957] text-[10px] font-bold text-sky-200"
              >
                <Copy className="w-3 h-3" />
                <span>Copy</span>
              </button>
            </div>
          ) : null}

          {oauthNotice ? (
            <p className="text-[11px] text-sky-200 bg-sky-950/40 border border-sky-500/30 rounded-lg px-2.5 py-1.5 break-words">
              {oauthNotice}
            </p>
          ) : null}
        </div>

        {report?.admobReport?.error ? (
          <div className="text-[11px] leading-relaxed text-amber-200 bg-amber-950/35 border border-amber-500/35 rounded-xl px-3 py-2.5 flex items-start gap-2 break-words">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <span className="font-bold text-amber-300">Last API Error: </span>
              <span>{report.admobReport.error}</span>
            </div>
          </div>
        ) : null}

        {report?.tracked?.byFormat && Object.keys(report.tracked.byFormat).length > 0 ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2 pt-1">
            {Object.entries(report.tracked.byFormat).map(([fmt, st]) => (
              <div
                key={fmt}
                className="rounded-lg border border-[#18294f] bg-[#060d1f] px-3 py-2 text-[11px]"
              >
                <div className="font-extrabold uppercase text-[#38bdf8]">{fmt.replace('_', ' ')}</div>
                <div className="text-[#cbd5e1] mt-0.5 tabular-nums">
                  {st.impressions} imp · {st.clicks} clk
                  {st.rewarded > 0 ? ` · ${st.rewarded} rew` : ''}
                  {(st.failed ?? 0) > 0 ? ` · ${st.failed} fail` : ''}
                  {(st.noFill ?? 0) > 0 ? ` · ${st.noFill} nf` : ''}
                </div>
              </div>
            ))}
          </div>
        ) : null}

        {report?.tracked?.byPlacement && Object.keys(report.tracked.byPlacement).length > 0 ? (
          <div className="space-y-1.5 pt-1">
            <p className="text-[11px] font-bold text-[#94a3b8] uppercase tracking-wider">
              Performance by Placement
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
              {Object.entries(report.tracked.byPlacement).map(([pl, st]) => (
                <div
                  key={pl}
                  className="rounded-lg border border-[#18294f] bg-[#060d1f] px-3 py-2 text-[11px]"
                >
                  <div className="font-extrabold uppercase text-amber-300 truncate">
                    {pl.replace(/_/g, ' ')}
                  </div>
                  <div className="text-[#cbd5e1] mt-0.5 tabular-nums">
                    {st.impressions} imp · {st.rewarded} comp
                    {st.failed > 0 ? ` · ${st.failed} fail` : ''}
                    {(st.noFill ?? 0) > 0 ? ` · ${st.noFill} nf` : ''}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {report?.tracked?.dailyStats && report.tracked.dailyStats.length > 0 ? (
          <div className="space-y-1.5 pt-1">
            <p className="text-[11px] font-bold text-[#94a3b8] uppercase tracking-wider">
              Daily Reward Statistics (Last 7 Days)
            </p>
            <div className="overflow-x-auto rounded-xl border border-[#1a2f5c] bg-[#060d1f]">
              <table className="w-full text-left text-[11px]">
                <thead className="border-b border-[#18294f] text-[#94a3b8] uppercase">
                  <tr>
                    <th className="px-3 py-2 font-bold">Date</th>
                    <th className="px-3 py-2 font-bold">Completed</th>
                    <th className="px-3 py-2 font-bold">Coins</th>
                    <th className="px-3 py-2 font-bold">Failed</th>
                    <th className="px-3 py-2 font-bold">No-Fill</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#18294f] tabular-nums">
                  {report.tracked.dailyStats.map((day) => (
                    <tr key={day.dayKey}>
                      <td className="px-3 py-2 font-mono text-white">{day.dayKey}</td>
                      <td className="px-3 py-2 text-emerald-300 font-bold">
                        {day.rewardedCompletions}
                      </td>
                      <td className="px-3 py-2 text-[#f5b727] font-bold">
                        +{day.coinsDistributed}
                      </td>
                      <td className="px-3 py-2 text-rose-300">{day.failed}</td>
                      <td className="px-3 py-2 text-orange-300">{day.noFill}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        <div className="space-y-1.5 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] font-bold text-[#94a3b8] uppercase tracking-wider">
              Recent Verified Reward Transactions
            </p>
            <input
              type="text"
              value={rewardFilterUid}
              onChange={(e) => setRewardFilterUid(e.target.value)}
              placeholder="Filter by User ID or TX ID..."
              className="h-7 px-2.5 rounded-lg border border-[#1d315c] bg-[#060d1f] text-[11px] text-white placeholder:text-slate-500 outline-none focus:border-[#38bdf8] w-52"
            />
          </div>
          {(() => {
            const q = rewardFilterUid.trim().toLowerCase();
            const rows = (report?.tracked?.recentRewards || []).filter((r) =>
              q
                ? r.userId.toLowerCase().includes(q) ||
                  r.txId.toLowerCase().includes(q) ||
                  (r.placement || '').toLowerCase().includes(q)
                : true
            );
            if (rows.length === 0) {
              return (
                <div className="rounded-xl border border-[#1a2f5c] bg-[#060d1f] px-3 py-2.5 text-[11px] text-slate-400">
                  {q
                    ? 'No matching verified reward transactions found.'
                    : 'No verified reward transactions recorded yet.'}
                </div>
              );
            }
            return (
              <div className="max-h-56 overflow-y-auto overflow-x-auto rounded-xl border border-[#1a2f5c] bg-[#060d1f]">
                <table className="w-full text-left text-[11px]">
                  <thead className="border-b border-[#18294f] text-[#94a3b8] uppercase sticky top-0 bg-[#060d1f]">
                    <tr>
                      <th className="px-3 py-2 font-bold">TX ID</th>
                      <th className="px-3 py-2 font-bold">User</th>
                      <th className="px-3 py-2 font-bold">Coins</th>
                      <th className="px-3 py-2 font-bold">Status</th>
                      <th className="px-3 py-2 font-bold">Date &amp; Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#18294f]">
                    {rows.map((row) => (
                      <tr key={row.txId}>
                        <td className="px-3 py-2 font-mono text-sky-300 truncate max-w-[140px]" title={row.txId}>
                          {row.txId}
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-200 truncate max-w-[120px]" title={row.userId}>
                          {row.userId || '—'}
                        </td>
                        <td className="px-3 py-2 font-extrabold text-[#f5b727] tabular-nums">
                          +{row.coins}
                        </td>
                        <td className="px-3 py-2 font-extrabold text-emerald-400">
                          {row.status || 'SUCCESS'}
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-400 text-[10px] whitespace-nowrap">
                          {row.atMs > 0 ? new Date(row.atMs).toLocaleString('en-IN') : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })()}
        </div>

        <div className="space-y-1.5 pt-1">
          <p className="text-[11px] font-bold text-[#94a3b8] uppercase tracking-wider">
            Ad Loading, No-Fill &amp; Failure Error Logs
          </p>
          {report?.tracked?.recentErrors && report.tracked.recentErrors.length > 0 ? (
            <div className="max-h-56 overflow-y-auto divide-y divide-[#18294f] rounded-xl border border-[#1a2f5c] bg-[#060d1f]">
              {report.tracked.recentErrors.slice(0, 25).map((err, idx) => {
                const ts = Number(err.atMs || err.createdAtMs || 0);
                return (
                  <div
                    key={`${ts}_${err.format}_${idx}`}
                    className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-extrabold uppercase text-sky-300">
                          {(err.format || 'rewarded').replace(/_/g, ' ')}
                        </span>
                        <span className="text-slate-500">·</span>
                        <span className="text-amber-300 font-semibold uppercase">
                          {(err.placement || 'unknown').replace(/_/g, ' ')}
                        </span>
                        {err.isNoFill ? (
                          <span className="px-1.5 py-0.5 rounded bg-orange-500/20 text-orange-300 font-extrabold uppercase text-[9.5px]">
                            No-Fill
                          </span>
                        ) : null}
                        {err.errorCode !== undefined && err.errorCode !== '' ? (
                          <span className="font-mono text-rose-300 font-bold">
                            [{err.errorCode}]
                          </span>
                        ) : null}
                      </div>
                      <p className="text-slate-300 break-words">
                        {err.errorMessage || 'Ad failed to load'}
                      </p>
                    </div>
                    <span className="text-[10px] font-mono text-slate-400 shrink-0">
                      {ts > 0 ? new Date(ts).toLocaleString('en-IN') : ''}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-xl border border-[#1a2f5c] bg-[#060d1f] px-3 py-2.5 text-[11px] text-slate-400">
              No recent AdMob load failures or no-fill events recorded.
            </div>
          )}
        </div>
      </div>

      {/* Rewarded-Only Simple Controls vs Full Controls */}
      {ADMOB_REWARDED_ONLY_MODE ? (
        <div className="space-y-4">
          <div className="rounded-2xl border border-emerald-500/40 bg-emerald-950/25 p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-emerald-200 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span>Live Rewarded-Only Mode Active</span>
              </h3>
              <span className="text-[11px] font-extrabold text-emerald-300 uppercase tracking-wide">
                Production · Real Ads
              </span>
            </div>
            <p className="text-xs text-emerald-100/90">
              Banner, Interstitial, Rewarded Interstitial, Native, App Promo, and App Open ads are turned off. Only your real Rewarded Ad is active right now. Whenever you want to add another ad format later, send its Ad Unit ID.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-2.5">
              <h3 className="text-sm font-extrabold text-white flex items-center gap-2 mb-1">
                <Tv className="w-4 h-4 text-[#38bdf8]" />
                <span>Rewarded Ad Switches</span>
              </h3>
              {renderToggle(
                'admobEnabled',
                'Master Ad Switch',
                'Turn Rewarded Ads ON or pause them globally.'
              )}
              {renderToggle(
                'admobRewardedEnabled',
                'Rewarded Video Ads',
                'Play your live Rewarded Video Ad in Watch & Earn and Watch & Join.'
              )}
              {renderToggle(
                'admobWatchJoinEnabled',
                'Watch & Join Match Ads',
                'Master toggle for Watch Ad & Join before match registration.'
              )}
              {renderToggle(
                'admobWatchJoinFreeEnabled',
                'Free Match: Watch Ad & Join',
                'Show WATCH AD & JOIN button on free match cards.'
              )}
              {renderToggle(
                'admobWatchJoinPaidEnabled',
                'Paid Match: Watch Ad & Join',
                'Offer WATCH AD & JOIN option on paid match cards.'
              )}
            </div>

            <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-4">
              <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                <Coins className="w-4 h-4 text-[#f5b727]" />
                <span>Active Rewarded Ad IDs &amp; Coins</span>
              </h3>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  AdMob App ID (Live)
                </span>
                <input
                  className="ag-input font-mono text-xs"
                  value={setDraft.admobAppId || ADMOB_PROD_APP_ID}
                  onChange={(e) => setSetDraft((s) => ({ ...s, admobAppId: e.target.value }))}
                  placeholder={ADMOB_PROD_APP_ID}
                />
              </div>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Rewarded Video Ad Unit ID (Live)
                </span>
                <input
                  className="ag-input font-mono text-xs"
                  value={setDraft.admobRewardedUnitId || ADMOB_PROD_REWARDED_UNIT_ID}
                  onChange={(e) =>
                    setSetDraft((s) => ({ ...s, admobRewardedUnitId: e.target.value }))
                  }
                  placeholder={ADMOB_PROD_REWARDED_UNIT_ID}
                />
              </div>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  AG Coins per Completed Watch &amp; Earn Video
                </span>
                <input
                  type="number"
                  min={0}
                  max={500}
                  className="ag-input font-mono text-xs"
                  value={setDraft.admobRewardedCoins ?? 10}
                  onChange={(e) =>
                    setSetDraft((s) => ({
                      ...s,
                      admobRewardedCoins: Math.max(
                        0,
                        Math.min(500, Number(e.target.value) || 0)
                      ),
                    }))
                  }
                />
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4">
            <div className="rounded-xl border border-[#19305c] bg-[#071024] p-3 text-[11px] text-[#94a3b8] space-y-2">
              <div>
                <p className="font-bold text-emerald-300">
                  Verified app-ads.txt Publisher Authorization Live
                </p>
                <p className="mt-0.5">
                  Hosted at{' '}
                  <a
                    href="/app-ads.txt"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono text-[#38bdf8] hover:underline"
                  >
                    {typeof window !== 'undefined' ? window.location.origin : ''}/app-ads.txt
                  </a>
                  {': '}
                  <span className="font-mono text-white">
                    google.com, pub-1024293863647092, DIRECT, f08c47fec0942fa0
                  </span>
                </p>
              </div>
              <div>
                <p className="font-bold text-[#38bdf8]">
                  Server-Side Verification (SSV) Callback
                </p>
                <p className="mt-0.5">
                  Set your AdMob SSV callback URL to{' '}
                  <span className="font-mono text-white">
                    {typeof window !== 'undefined' ? window.location.origin : ''}/api/admob/ssv
                  </span>
                  .
                </p>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Master Switches & Individual Format Toggles */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-2.5">
              <h3 className="text-sm font-extrabold text-white flex items-center gap-2 mb-2">
                <ShieldCheck className="w-4 h-4 text-[#38bdf8]" />
                <span>Global Ad &amp; Format Controls</span>
              </h3>
              {renderToggle(
                'admobEnabled',
                'Master Advertising Switch',
                'Enable or pause all Google AdMob advertisements globally across AG BATTLE.'
              )}
              {renderToggle(
                'admobTestMode',
                'Google Official Test Ad Mode',
                'When ON, serves official Google Test Ad Units safely during QA before publishing.'
              )}
              {renderToggle(
                'admobBannerEnabled',
                'Adaptive Banner Ads',
                'Small anchored banners placed safely on enabled non-gameplay tabs.'
              )}
              {renderToggle(
                'admobInterstitialEnabled',
                'Interstitial Full-Screen Ads',
                'Full-screen transitions shown strictly between navigation steps (never in gameplay).'
              )}
              {renderToggle(
                'admobRewardedEnabled',
                'Rewarded Video Ads',
                'Players voluntarily watch AdMob video ads in Watch & Earn for AG Coins.'
              )}
              {renderToggle(
                'admobRewardedInterstitialEnabled',
                'Rewarded Interstitial Ads',
                'Optional quick-reward interstitial ads inside the Watch & Earn center.'
              )}
              {renderToggle(
                'admobNativeEnabled',
                'Native UI Ads',
                'NativeAdView cards styled to blend cleanly inside Home & Tournament sections.'
              )}
              {renderToggle(
                'admobAppPromoEnabled',
                'Google Play App Promotion Ads',
                'Play Store app discovery cards placed in Match Results & Earn screens.'
              )}
              <div className="rounded-xl border border-[#1d315c] bg-[#081024] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-white">App Open Ads (Cold Start &amp; Resume)</div>
                    <div className="text-[11px] text-[#94a3b8] mt-0.5">
                      Shown safely on app launch/resume with cooldown — never during matches or payments. Defaults OFF until your live App Open Unit ID is set.
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={setDraft.admobAppOpenEnabled === true}
                    onClick={() =>
                      setSetDraft((s) => ({
                        ...s,
                        admobAppOpenEnabled: s.admobAppOpenEnabled !== true,
                      }))
                    }
                    className={`w-12 h-7 rounded-full p-1 transition-colors shrink-0 ${
                      setDraft.admobAppOpenEnabled === true ? 'bg-[#2563eb]' : 'bg-[#1a294d]'
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                        setDraft.admobAppOpenEnabled === true ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
                <div>
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    App Open Cooldown (1–120 Minutes)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={120}
                    className="ag-input font-mono text-xs"
                    value={setDraft.admobAppOpenCooldownMinutes ?? 10}
                    onChange={(e) =>
                      setSetDraft((s) => ({
                        ...s,
                        admobAppOpenCooldownMinutes: Math.max(
                          1,
                          Math.min(120, Math.floor(Number(e.target.value) || 10))
                        ),
                      }))
                    }
                  />
                </div>
              </div>
            </div>

            {/* Placements, Frequency & Reward Economics */}
            <div className="space-y-4">
              <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
                <h3 className="text-sm font-extrabold text-white">Safe Ad Placements</h3>
                <p className="text-[11px] text-[#94a3b8]">
                  Ads are automatically suppressed during live gameplay, ongoing matches, screen sharing, camera recording, and slot booking modals.
                </p>
                <div className="space-y-2">
                  {PLACEMENT_OPTIONS.map((opt) => {
                    const checked = activePlacements.has(opt.id);
                    return (
                      <label
                        key={opt.id}
                        className="flex items-start gap-3 rounded-xl border border-[#1a2f5c] bg-[#081024] p-3 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => togglePlacement(opt.id)}
                          className="mt-0.5 accent-[#2563eb]"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-extrabold text-white">{opt.label}</div>
                          <div className="text-[11px] text-[#94a3b8]">{opt.desc}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
                <h3 className="text-sm font-extrabold text-white">Smart Automatic Ad Timer</h3>
                <p className="text-[11px] text-[#94a3b8]">
                  Tracks active foreground usage only (pauses automatically in background or when idle) and triggers one Interstitial Ad at natural screen transitions without ever interrupting matches, payments, or forms.
                </p>
                {renderToggle(
                  'admobAutoTimerEnabled',
                  'Enable Smart Auto Timer',
                  'Automatically schedule time-based interstitial ads between screens.'
                )}
                <div className="space-y-2">
                  <span className="ag-lbl" style={{ marginTop: 0 }}>
                    Timer Interval Presets (Minutes)
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {[1, 2, 3, 5, 10].map((mins) => {
                      const selected = Number(setDraft.admobAutoTimerMinutes ?? 5) === mins;
                      return (
                        <button
                          key={mins}
                          type="button"
                          onClick={() =>
                            setSetDraft((s) => ({ ...s, admobAutoTimerMinutes: mins }))
                          }
                          className={`h-9 px-3 rounded-lg text-xs font-extrabold transition-colors border ${
                            selected
                              ? 'bg-[#2563eb] border-[#60a5fa] text-white'
                              : 'bg-[#081024] border-[#1d315c] text-[#cbd5e1] hover:border-[#3b82f6]'
                          }`}
                        >
                          {mins} min{mins === 5 ? ' (Default)' : ''}
                        </button>
                      );
                    })}
                  </div>
                  <div>
                    <span className="ag-lbl" style={{ marginTop: 4 }}>
                      Custom Interval (1–60 Minutes)
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={60}
                      className="ag-input font-mono text-xs"
                      value={setDraft.admobAutoTimerMinutes ?? 5}
                      onChange={(e) =>
                        setSetDraft((s) => ({
                          ...s,
                          admobAutoTimerMinutes: Math.max(
                            1,
                            Math.min(60, Math.floor(Number(e.target.value) || 5))
                          ),
                        }))
                      }
                    />
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-2.5">
                <h3 className="text-sm font-extrabold text-white">Watch &amp; Join Match Ads</h3>
                <p className="text-[11px] text-[#94a3b8]">
                  Show official Google AdMob Rewarded Ads before opening Free or Paid tournament join forms (paid entry fees still apply cleanly in full).
                </p>
                {renderToggle(
                  'admobWatchJoinEnabled',
                  'Enable Watch & Join System',
                  'Master toggle for Watch Ad & Join flow across tournaments.'
                )}
                {renderToggle(
                  'admobWatchJoinFreeEnabled',
                  'Free Match: Watch Ad & Join',
                  'Free entry tournament cards show WATCH AD & JOIN before registration.'
                )}
                {renderToggle(
                  'admobWatchJoinPaidEnabled',
                  'Paid Match: Watch Ad & Join',
                  'Paid matches offer WATCH AD & JOIN alongside regular JOIN NOW.'
                )}
              </div>

              <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-3">
                <h3 className="text-sm font-extrabold text-white">Frequency &amp; Reward Values</h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <span className="ag-lbl" style={{ marginTop: 0 }}>
                      Interstitial Every N Steps
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      className="ag-input font-mono text-xs"
                      value={setDraft.admobInterstitialFrequency ?? 3}
                      onChange={(e) =>
                        setSetDraft((s) => ({
                          ...s,
                          admobInterstitialFrequency: Math.max(
                            1,
                            Math.min(20, Number(e.target.value) || 3)
                          ),
                        }))
                      }
                    />
                  </div>
                  <div>
                    <span className="ag-lbl" style={{ marginTop: 0 }}>
                      Rewarded Video (AG Coins)
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={500}
                      className="ag-input font-mono text-xs"
                      value={setDraft.admobRewardedCoins ?? 10}
                      onChange={(e) =>
                        setSetDraft((s) => ({
                          ...s,
                          admobRewardedCoins: Math.max(
                            0,
                            Math.min(500, Number(e.target.value) || 0)
                          ),
                        }))
                      }
                    />
                  </div>
                  <div>
                    <span className="ag-lbl" style={{ marginTop: 0 }}>
                      Rewarded Interstitial Coins
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={500}
                      className="ag-input font-mono text-xs"
                      value={setDraft.admobRewardedInterstitialCoins ?? 15}
                      onChange={(e) =>
                        setSetDraft((s) => ({
                          ...s,
                          admobRewardedInterstitialCoins: Math.max(
                            0,
                            Math.min(500, Number(e.target.value) || 0)
                          ),
                        }))
                      }
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* AdMob App ID & Ad Unit IDs */}
          <div className="rounded-2xl border border-[#1d315c] bg-[#0b1530] p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-extrabold text-white">
                  AdMob App ID &amp; Ad Unit IDs
                </h3>
                <p className="text-[11px] text-[#94a3b8]">
                  Set your live Google AdMob publisher IDs when ready for production APK builds (turn off Test Ad Mode above to activate live units).
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSetDraft((s) => ({
                    ...s,
                    admobTestMode: true,
                    admobAppId: ADMOB_TEST_APP_ID,
                    admobBannerUnitId: ADMOB_TEST_UNIT_IDS.banner,
                    admobInterstitialUnitId: ADMOB_TEST_UNIT_IDS.interstitial,
                    admobRewardedUnitId: ADMOB_TEST_UNIT_IDS.rewarded,
                    admobRewardedInterstitialUnitId: ADMOB_TEST_UNIT_IDS.rewarded_interstitial,
                    admobNativeUnitId: ADMOB_TEST_UNIT_IDS.native,
                    admobAppPromoUnitId: ADMOB_TEST_UNIT_IDS.app_promo,
                    admobAppOpenUnitId: ADMOB_TEST_UNIT_IDS.app_open,
                  }));
                  showToast('Official Google AdMob Test IDs filled — click Save AdMob Settings');
                }}
                className="ag-btn sm ghost"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Load Official Google Test IDs</span>
              </button>
            </div>

            {setDraft.admobTestMode !== false ? (
              <div className="rounded-xl border border-amber-500/40 bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-100">
                <p className="font-extrabold text-amber-200">Test Ad Mode Is Active</p>
                <p className="text-[11px] text-amber-100/90 mt-0.5">
                  Players currently see Google Test Ads. To switch to live production ads for publisher{' '}
                  <span className="font-mono font-bold text-white">pub-1024293863647092</span>, paste your live AdMob App ID and Ad Unit IDs below, turn OFF{' '}
                  <span className="font-bold">Google Official Test Ad Mode</span>, and click Save AdMob Settings.
                </p>
              </div>
            ) : null}

            {setDraft.admobTestMode === false &&
            (isGoogleTestAdId(setDraft.admobAppId) ||
              !setDraft.admobAppId?.trim() ||
              (setDraft.admobBannerEnabled !== false &&
                (!setDraft.admobBannerUnitId?.trim() || isGoogleTestAdId(setDraft.admobBannerUnitId))) ||
              (setDraft.admobInterstitialEnabled !== false &&
                (!setDraft.admobInterstitialUnitId?.trim() ||
                  isGoogleTestAdId(setDraft.admobInterstitialUnitId))) ||
              (setDraft.admobRewardedEnabled !== false &&
                (!setDraft.admobRewardedUnitId?.trim() ||
                  isGoogleTestAdId(setDraft.admobRewardedUnitId))) ||
              (setDraft.admobRewardedInterstitialEnabled !== false &&
                (!setDraft.admobRewardedInterstitialUnitId?.trim() ||
                  isGoogleTestAdId(setDraft.admobRewardedInterstitialUnitId))) ||
              (setDraft.admobNativeEnabled !== false &&
                (!setDraft.admobNativeUnitId?.trim() || isGoogleTestAdId(setDraft.admobNativeUnitId))) ||
              (setDraft.admobAppPromoEnabled !== false &&
                (!setDraft.admobAppPromoUnitId?.trim() ||
                  isGoogleTestAdId(setDraft.admobAppPromoUnitId))) ||
              (setDraft.admobAppOpenEnabled === true &&
                (!setDraft.admobAppOpenUnitId?.trim() ||
                  isGoogleTestAdId(setDraft.admobAppOpenUnitId)))) ? (
              <div className="rounded-xl border border-rose-500/45 bg-rose-950/35 px-3.5 py-2.5 text-xs text-rose-200">
                <p className="font-extrabold">Production AdMob IDs Required</p>
                <p className="text-[11px] text-rose-200/90 mt-0.5">
                  Live Production Mode is active. Sample test IDs (<span className="font-mono">3940256099942544</span>) and blank units are strictly blocked so real users never see test ads. Paste your real <span className="font-mono">ca-app-pub-1024293863647092</span> App ID and Ad Unit IDs below, save settings, and set <span className="font-mono">ADMOB_ANDROID_APP_ID</span> in your APK build secrets.
                </p>
              </div>
            ) : null}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  AdMob App ID (Android Manifest / Build Secret: ADMOB_ANDROID_APP_ID)
                </span>
                <input
                  className="ag-input font-mono text-xs"
                  value={setDraft.admobAppId || ''}
                  onChange={(e) => setSetDraft((s) => ({ ...s, admobAppId: e.target.value }))}
                  placeholder={ADMOB_TEST_APP_ID}
                />
              </div>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Banner Ad Unit ID
                </span>
                <input
                  className="ag-input font-mono text-xs"
                  value={setDraft.admobBannerUnitId || ''}
                  onChange={(e) =>
                    setSetDraft((s) => ({ ...s, admobBannerUnitId: e.target.value }))
                  }
                  placeholder={ADMOB_TEST_UNIT_IDS.banner}
                />
              </div>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Interstitial Ad Unit ID
                </span>
                <input
                  className="ag-input font-mono text-xs"
                  value={setDraft.admobInterstitialUnitId || ''}
                  onChange={(e) =>
                    setSetDraft((s) => ({ ...s, admobInterstitialUnitId: e.target.value }))
                  }
                  placeholder={ADMOB_TEST_UNIT_IDS.interstitial}
                />
              </div>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Rewarded Video Ad Unit ID
                </span>
                <input
                  className="ag-input font-mono text-xs"
                  value={setDraft.admobRewardedUnitId || ''}
                  onChange={(e) =>
                    setSetDraft((s) => ({ ...s, admobRewardedUnitId: e.target.value }))
                  }
                  placeholder={ADMOB_TEST_UNIT_IDS.rewarded}
                />
              </div>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Rewarded Interstitial Ad Unit ID
                </span>
                <input
                  className="ag-input font-mono text-xs"
                  value={setDraft.admobRewardedInterstitialUnitId || ''}
                  onChange={(e) =>
                    setSetDraft((s) => ({
                      ...s,
                      admobRewardedInterstitialUnitId: e.target.value,
                    }))
                  }
                  placeholder={ADMOB_TEST_UNIT_IDS.rewarded_interstitial}
                />
              </div>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  Native Ad Unit ID
                </span>
                <input
                  className="ag-input font-mono text-xs"
                  value={setDraft.admobNativeUnitId || ''}
                  onChange={(e) =>
                    setSetDraft((s) => ({ ...s, admobNativeUnitId: e.target.value }))
                  }
                  placeholder={ADMOB_TEST_UNIT_IDS.native}
                />
              </div>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  App Promotion (Google Play Native) Ad Unit ID
                </span>
                <input
                  className="ag-input font-mono text-xs"
                  value={setDraft.admobAppPromoUnitId || ''}
                  onChange={(e) =>
                    setSetDraft((s) => ({ ...s, admobAppPromoUnitId: e.target.value }))
                  }
                  placeholder={ADMOB_TEST_UNIT_IDS.app_promo}
                />
              </div>
              <div>
                <span className="ag-lbl" style={{ marginTop: 0 }}>
                  App Open Ad Unit ID
                </span>
                <input
                  className="ag-input font-mono text-xs"
                  value={setDraft.admobAppOpenUnitId || ''}
                  onChange={(e) =>
                    setSetDraft((s) => ({ ...s, admobAppOpenUnitId: e.target.value }))
                  }
                  placeholder={ADMOB_TEST_UNIT_IDS.app_open}
                />
              </div>
            </div>

        <div className="rounded-xl border border-[#19305c] bg-[#071024] p-3 text-[11px] text-[#94a3b8] space-y-2">
          <div>
            <p className="font-bold text-emerald-300">
              Verified app-ads.txt Publisher Authorization Live
            </p>
            <p className="mt-0.5">
              Hosted at{' '}
              <a
                href="/app-ads.txt"
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-[#38bdf8] hover:underline"
              >
                {typeof window !== 'undefined' ? window.location.origin : ''}/app-ads.txt
              </a>
              {': '}
              <span className="font-mono text-white">
                google.com, pub-1024293863647092, DIRECT, f08c47fec0942fa0
              </span>
            </p>
          </div>
          <div>
            <p className="font-bold text-[#38bdf8]">
              Server-Side Verification (SSV) Callback
            </p>
            <p className="mt-0.5">
              Set your AdMob SSV callback URL to{' '}
              <span className="font-mono text-white">
                {typeof window !== 'undefined' ? window.location.origin : ''}/api/admob/ssv
              </span>
              .
            </p>
          </div>
        </div>
      </div>
        </>
      )}
    </form>
  );
}
