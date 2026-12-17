import {
  AlertTriangle,
  Camera,
  CheckSquare,
  Eye,
  Mic,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Square,
  Upload,
  UploadCloud,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { PlayerCameraController } from '../hooks/usePlayerCameraSharing';
import {
  CameraSharingStatus,
  ScreenRecordingStatus,
  Tournament,
  TournamentCredentials,
} from '../types/ag';

interface CameraConsentModalProps {
  open: boolean;
  camera: PlayerCameraController;
  joinedTournaments?: Tournament[];
  myCredentials?: Record<string, TournamentCredentials | null>;
  onClose: () => void;
}

function getStatusAppearance(status: CameraSharingStatus): {
  label: CameraSharingStatus;
  badgeClass: string;
} {
  switch (status) {
    case 'Sharing Active':
      return {
        label: 'Sharing Active',
        badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
      };
    case 'Permission Denied':
      return {
        label: 'Permission Denied',
        badgeClass: 'bg-red-500/15 text-red-300 border-red-500/40',
      };
    case 'Device Offline':
      return {
        label: 'Device Offline',
        badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
      };
    case 'Stream Disconnected':
      return {
        label: 'Stream Disconnected',
        badgeClass: 'bg-orange-500/15 text-orange-300 border-orange-500/40',
      };
    default:
      return {
        label: 'Sharing Stopped',
        badgeClass: 'bg-slate-700/40 text-slate-300 border-slate-600/50',
      };
  }
}

function getRecordingStatusBadge(status: ScreenRecordingStatus): {
  label: ScreenRecordingStatus;
  badgeClass: string;
} {
  switch (status) {
    case 'Recording':
      return {
        label: 'Recording',
        badgeClass: 'bg-red-600/90 text-white border-red-400/50',
      };
    case 'Uploading':
      return {
        label: 'Uploading',
        badgeClass: 'bg-amber-500/20 text-amber-200 border-amber-500/40',
      };
    case 'Saved':
      return {
        label: 'Saved',
        badgeClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
      };
    case 'Failed':
      return {
        label: 'Failed',
        badgeClass: 'bg-red-500/20 text-red-300 border-red-500/40',
      };
    default:
      return {
        label: 'Stopped',
        badgeClass: 'bg-slate-700/40 text-slate-300 border-slate-600/50',
      };
  }
}

function formatDurationClock(totalSec: number): string {
  const m = Math.floor(Math.max(0, totalSec) / 60);
  const s = Math.max(0, totalSec) % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function getActiveModeLabel(camera: PlayerCameraController): string {
  if (camera.activeRecordingType === 'front_camera') return 'Front Camera';
  if (camera.activeRecordingType === 'back_camera') return 'Back Camera';
  if (camera.activeRecordingType === 'screen') return 'Gameplay Screen';
  if (camera.cameraType === 'back') return 'Back Camera';
  if (camera.cameraType === 'front') return 'Front Camera';
  return 'Gameplay Screen';
}

export function CameraConsentModal({
  open,
  camera,
  joinedTournaments = [],
  myCredentials = {},
  onClose,
}: CameraConsentModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [explicitConsent, setExplicitConsent] = useState(false);
  const [consentWarning, setConsentWarning] = useState(false);

  useEffect(() => {
    if (open) {
      camera.clearError();
      setConsentWarning(false);
      void camera.refreshPermissionState();
      // Require fresh explicit consent before starting a new session
      if (!camera.streaming) {
        setExplicitConsent(false);
      }
    }
  }, [open]);

  if (!open) return null;

  const statusUi = getStatusAppearance(camera.sharingStatus);
  const recBadge = getRecordingStatusBadge(camera.recordingStatus);
  const isScreenActive = camera.streaming && camera.cameraType === 'screen';
  const isCameraActive = camera.streaming && camera.cameraType !== 'screen';
  const isRecordingActive = camera.recordingStatus === 'Recording';
  const isUploading = camera.recordingStatus === 'Uploading' || camera.uploadingManualRecording;
  const isDesktopEmbedded = camera.isEmbedded && !camera.isAndroid;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-[#22396e] bg-[#0b142b] p-5 space-y-4 text-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-10 h-10 rounded-xl bg-sky-500/15 text-[#38bdf8] flex items-center justify-center shrink-0">
              {camera.cameraType === 'screen' ? (
                <Monitor className="w-5 h-5" />
              ) : (
                <Camera className="w-5 h-5" />
              )}
            </span>
            <div>
              <h3 className="text-sm font-extrabold text-white">
                Fair-Play Screen &amp; Camera Recording
              </h3>
              <p className="text-[11px] text-[#94a3b8]">
                Explicit consent required · Admin-only secure vault
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-[#122047] text-slate-300 hover:text-white flex items-center justify-center"
            aria-label="Close fair-play sharing settings"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Status Bar */}
        <div className="rounded-xl border border-[#1d315c] bg-[#081024] px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#7d8db0]">
              Sharing &amp; Recording Status
            </p>
            <p className="text-xs font-semibold text-slate-200 mt-0.5">
              {camera.cameraType === 'screen' ? (
                <>
                  Screen Capture:{' '}
                  <span className="font-mono text-[#38bdf8]">
                    {camera.nativeScreenSupported
                      ? 'Android Native Ready'
                      : camera.screenSupported && !camera.displayCaptureBlocked
                      ? 'Browser Supported'
                      : 'Upload / App Mode'}
                  </span>
                </>
              ) : (
                <>
                  Camera Permission:{' '}
                  <span className="font-mono text-[#38bdf8]">{camera.permissionState}</span>
                </>
              )}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {camera.recordingStatus !== 'Stopped' ? (
              <span
                className={`px-2 py-1 rounded-md border text-[10px] font-extrabold whitespace-nowrap ${recBadge.badgeClass}`}
              >
                {recBadge.label}
                {isRecordingActive ? ` ${formatDurationClock(camera.recordingDurationSec)}` : ''}
              </span>
            ) : null}
            <span
              className={`px-2.5 py-1 rounded-md border text-[10.5px] font-extrabold whitespace-nowrap ${statusUi.badgeClass}`}
            >
              {statusUi.label}
            </span>
          </div>
        </div>

        {/* Explicit Consent Confirmation (Mandatory before starting any recording) */}
        {!camera.streaming ? (
          <div className="space-y-1.5">
            <button
              type="button"
              onClick={() => {
                setExplicitConsent((prev) => {
                  const next = !prev;
                  if (next) setConsentWarning(false);
                  return next;
                });
              }}
              className={`w-full text-left rounded-xl border p-3 flex items-start gap-2.5 transition-colors ${
                explicitConsent
                  ? 'border-emerald-500/55 bg-emerald-950/25'
                  : consentWarning
                  ? 'border-red-500/70 bg-red-950/30'
                  : 'border-amber-500/45 bg-amber-950/20'
              }`}
            >
              {explicitConsent ? (
                <CheckSquare className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <Square className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
              )}
              <span className="text-[11.5px] leading-relaxed text-slate-200">
                <strong className="text-white">Explicit Recording Consent:</strong> I voluntarily agree to share and record my selected screen or camera feed for AG BATTLE Fair-Play verification. I can tap <strong>Stop Recording</strong> anytime; AG BATTLE never records secretly.
              </span>
            </button>
            {consentWarning && !explicitConsent ? (
              <p className="text-[11px] font-bold text-amber-300 px-1">
                Please tick the Explicit Recording Consent box above before starting or uploading.
              </p>
            ) : null}
          </div>
        ) : null}

        {/* Dedicated Match / Room Association & Screen Sharing Controls */}
        <div className="rounded-xl border border-[#233c74] bg-[#0d1936] p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-extrabold text-white flex items-center gap-1.5">
              <Monitor className="w-3.5 h-3.5 text-[#38bdf8]" />
              <span>Gameplay Screen Sharing &amp; Recording</span>
            </p>
            {isScreenActive ? (
              <span className="px-2 py-0.5 rounded bg-red-600 text-[10px] font-black uppercase text-white inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                REC {formatDurationClock(camera.recordingDurationSec)}
              </span>
            ) : null}
          </div>

          {joinedTournaments.length > 0 ? (
            <div>
              <label className="block text-[10.5px] font-bold text-[#94a3b8] mb-1">
                Associate Match / Room (Optional)
              </label>
              <select
                disabled={camera.streaming}
                value={camera.selectedMatchId}
                onChange={(e) => {
                  const id = e.target.value;
                  const trn = joinedTournaments.find((t) => t.id === id);
                  const room = id ? myCredentials[id]?.room || '' : '';
                  camera.setMatchContext(id, trn?.title || '', room);
                }}
                className="w-full h-9 rounded-lg border border-[#243d73] bg-[#070f23] px-2.5 text-xs text-white"
              >
                <option value="">General Match Verification (No specific match)</option>
                {joinedTournaments.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title} ({t.shortId || t.id.slice(0, 6)})
                    {myCredentials[t.id]?.room ? ` · Room ${myCredentials[t.id]?.room}` : ''}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {/* Audio Sync Toggle */}
          <div className="flex items-center justify-between gap-2 rounded-lg border border-[#1d315c] bg-[#081024] px-3 py-2">
            <div className="flex items-center gap-2 min-w-0">
              <Mic className="w-3.5 h-3.5 text-[#38bdf8] shrink-0" />
              <div className="min-w-0">
                <p className="text-[11px] font-bold text-slate-200">Include Synchronized Audio</p>
                <p className="text-[10px] text-[#7d8db0]">Records audio when permitted by device</p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={camera.includeAudio}
              disabled={camera.streaming}
              onClick={() => camera.setIncludeAudio(!camera.includeAudio)}
              className={`w-10 h-6 rounded-full p-0.5 transition-colors shrink-0 ${
                camera.includeAudio ? 'bg-[#1ea1ff]' : 'bg-slate-600'
              } ${camera.streaming ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              <span
                className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                  camera.includeAudio ? 'translate-x-4' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="video/mp4,video/webm,video/quicktime,video/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) {
                void camera.uploadManualRecording(file);
              }
            }}
          />

          {!camera.screenSupported ? (
            <div className="rounded-lg border border-sky-500/35 bg-sky-950/25 p-3 text-[11px] text-slate-200 space-y-2.5">
              <div className="flex items-start gap-2">
                <Smartphone className="w-4 h-4 text-[#38bdf8] shrink-0 mt-0.5" />
                <span>
                  {camera.isAndroid
                    ? 'Android mobile web browsers (Chrome / in-app browser) do not support live tab screen sharing natively. Use the official AG BATTLE Android APK for live MediaProjection screen recording, upload your match screen recording below, or switch to Front/Back Camera below.'
                    : isDesktopEmbedded
                    ? 'Screen sharing requires a standalone HTTPS browser tab outside preview frames.'
                    : 'Live screen capture is unavailable in this browser. Upload a recorded match video below or use Live Camera Recording.'}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {isDesktopEmbedded && typeof window !== 'undefined' ? (
                  <a
                    href={window.location.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 min-w-[150px] h-10 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1ea1ff] hover:bg-[#0d8ce6] px-3 text-[11.5px] font-extrabold text-white transition-colors"
                  >
                    <Monitor className="w-3.5 h-3.5" />
                    <span>Open App in New Tab</span>
                  </a>
                ) : null}
                <button
                  type="button"
                  disabled={isUploading || camera.busy}
                  onClick={() => {
                    if (!explicitConsent) {
                      setConsentWarning(true);
                      return;
                    }
                    fileInputRef.current?.click();
                  }}
                  className={`flex-1 min-w-[180px] h-10 inline-flex items-center justify-center gap-1.5 rounded-xl px-3 text-[11.5px] font-extrabold text-white transition-colors ${
                    explicitConsent && !isUploading && !camera.busy
                      ? 'bg-[#1ea1ff] hover:bg-[#0d8ce6]'
                      : 'bg-[#18294f] text-slate-300'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>
                    {isUploading
                      ? `Uploading ${camera.uploadProgressPct}%...`
                      : 'Upload Match Screen Recording'}
                  </span>
                </button>
              </div>
            </div>
          ) : camera.displayCaptureBlocked ? (
            <div className="rounded-lg border border-amber-500/40 bg-amber-950/30 p-2.5 text-[11px] text-amber-200 space-y-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <span>
                  Browser security policy blocks screen sharing inside embedded preview frames. Open AG BATTLE in a standalone tab, then tap Start Screen Recording, or upload your match recording below.
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {typeof window !== 'undefined' ? (
                  <a
                    href={window.location.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 min-w-[150px] h-10 rounded-xl bg-[#1ea1ff] hover:bg-[#0d8ce6] px-3 text-xs font-extrabold text-white flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Monitor className="w-4 h-4" />
                    <span>Open App in New Tab</span>
                  </a>
                ) : null}
                <button
                  type="button"
                  disabled={isUploading || camera.busy}
                  onClick={() => {
                    if (!explicitConsent) {
                      setConsentWarning(true);
                      return;
                    }
                    fileInputRef.current?.click();
                  }}
                  className="flex-1 min-w-[150px] h-10 rounded-xl border border-sky-400/50 bg-[#0d1d42] px-3 text-xs font-extrabold text-sky-200 flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload Recording</span>
                </button>
              </div>
            </div>
          ) : isScreenActive ? (
            <button
              type="button"
              disabled={camera.busy}
              onClick={() => void camera.stopScreenSharing()}
              className="w-full h-11 rounded-xl bg-red-600 hover:bg-red-500 text-xs font-extrabold text-white flex items-center justify-center gap-2 transition-colors"
            >
              <VideoOff className="w-4 h-4" />
              <span>Stop Screen Recording &amp; Save</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={camera.busy}
              onClick={() => {
                if (!explicitConsent) {
                  setConsentWarning(true);
                  return;
                }
                void camera.startScreenSharing();
              }}
              className={`w-full h-11 rounded-xl text-xs font-extrabold text-white flex items-center justify-center gap-2 transition-colors ${
                explicitConsent && !camera.busy
                  ? 'bg-[#1ea1ff] hover:bg-[#0d8ce6]'
                  : 'bg-[#18294f] text-slate-300'
              }`}
            >
              <Monitor className="w-4 h-4" />
              <span>
                {camera.busy
                  ? 'Requesting Screen Permission...'
                  : camera.nativeScreenSupported
                  ? 'Start Android Gameplay Recording'
                  : 'Start Screen Sharing & Recording'}
              </span>
            </button>
          )}

          {/* Chunked Upload Progress Bar */}
          {isUploading ? (
            <div className="rounded-lg border border-amber-500/35 bg-amber-950/25 p-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-amber-200">
                <span className="flex items-center gap-1.5 font-bold">
                  <UploadCloud className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>Uploading securely in chunks...</span>
                </span>
                <span className="font-mono font-bold">
                  {camera.uploadProgressPct}%
                  {camera.uploadChunksInfo
                    ? ` (${camera.uploadChunksInfo.uploaded}/${camera.uploadChunksInfo.total})`
                    : ''}
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-[#1ea1ff] transition-all duration-300"
                  style={{ width: `${Math.max(4, camera.uploadProgressPct)}%` }}
                />
              </div>
            </div>
          ) : camera.recordingStatus === 'Saved' ? (
            <p className="text-[11px] text-emerald-300">
              Latest recording saved securely to Admin User Monitoring Storage.
            </p>
          ) : null}
        </div>

        {/* Live Front & Back Camera Preview + Recording Controls */}
        <div className="rounded-xl border border-[#1d315c] bg-[#0e1938] p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-white">
                Optional Camera Sharing Opt-In
              </p>
              <p className="text-[11px] text-[#94a3b8] mt-0.5">
                {camera.sharingEnabled
                  ? 'Camera permission ready. Choose Front or Back Camera below.'
                  : 'Requests android.permission.CAMERA only when you enable it.'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={camera.sharingEnabled}
              disabled={camera.busy}
              onClick={() => void camera.enableCameraSharing(!camera.sharingEnabled)}
              className={`w-12 h-7 rounded-full p-1 transition-colors shrink-0 ${
                camera.sharingEnabled ? 'bg-[#1ea1ff]' : 'bg-slate-600'
              } ${camera.busy ? 'opacity-60 cursor-wait' : ''}`}
            >
              <span
                className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                  camera.sharingEnabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* Record Camera Session Toggle */}
          <div className="flex items-center justify-between gap-3 rounded-lg border border-[#1d315c] bg-[#081024] px-3 py-2">
            <div className="min-w-0">
              <p className="text-[11.5px] font-bold text-slate-100">
                Record &amp; Save Front/Back Camera Feed
              </p>
              <p className="text-[10px] text-[#7d8db0]">
                Saves full authorized camera session to secure User Monitoring Storage
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={camera.recordCameraSession}
              disabled={camera.streaming}
              onClick={() => camera.setRecordCameraSession(!camera.recordCameraSession)}
              className={`w-10 h-6 rounded-full p-0.5 transition-colors shrink-0 ${
                camera.recordCameraSession ? 'bg-emerald-500' : 'bg-slate-600'
              } ${camera.streaming ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              <span
                className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                  camera.recordCameraSession ? 'translate-x-4' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <div className="flex items-center justify-between">
            <p className="text-xs font-bold text-[#cbd5e1] flex items-center gap-1.5">
              <Smartphone className="w-3.5 h-3.5 text-[#38bdf8]" />
              <span>Select Camera / Source</span>
            </p>
            <span className="text-[10.5px] font-semibold text-[#94a3b8]">
              {camera.cameraType === 'screen'
                ? 'Gameplay Screen'
                : camera.cameraType === 'front'
                ? 'Front Camera'
                : 'Back Camera'}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {(['front', 'back', 'screen'] as const).map((lens) => {
              const selected = camera.cameraType === lens;
              return (
                <button
                  key={lens}
                  type="button"
                  disabled={camera.busy}
                  onClick={() => void camera.switchCameraType(lens)}
                  className={`h-9 rounded-lg border text-[11px] font-bold flex items-center justify-center gap-1 transition-colors px-1.5 ${
                    selected
                      ? 'border-[#1ea1ff] bg-[#1ea1ff]/20 text-white'
                      : 'border-[#233a6b] bg-[#081024] text-[#94a3b8] hover:text-white'
                  }`}
                >
                  {lens === 'screen' ? (
                    <Monitor className="w-3 h-3 shrink-0" />
                  ) : (
                    <RefreshCw className="w-3 h-3 shrink-0" />
                  )}
                  <span className="truncate">
                    {lens === 'front' ? 'Front Cam' : lens === 'back' ? 'Back Cam' : 'Screen'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Fair-Play Privacy Notice */}
        <div className="rounded-xl border border-[#1d315c] bg-[#081024] p-3 space-y-1.5 text-[11px] text-[#94a3b8]">
          <div className="flex items-center gap-2 font-bold text-emerald-300 text-xs">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>Privacy &amp; Permission Guarantees</span>
          </div>
          <p className="leading-relaxed">
            Android OS permissions are always respected. Recording only runs while visibly indicated, uploads securely in resumable chunks, and can only be reviewed by authorized AG BATTLE administrators.
          </p>
        </div>

        {/* Error Alert */}
        {camera.errorMsg || camera.lastRecordingError ? (
          <div className="rounded-xl border border-red-500/40 bg-red-950/40 p-3 flex items-start gap-2 text-xs text-red-200">
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{camera.errorMsg || camera.lastRecordingError}</span>
          </div>
        ) : null}

        {/* Active Camera Footer Controls */}
        {isCameraActive ? (
          <div className="space-y-3">
            <div className="rounded-xl border border-emerald-500/50 bg-emerald-950/25 p-3 space-y-1">
              <p className="text-xs text-emerald-100 leading-relaxed flex items-start gap-2">
                <Eye className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>
                  {camera.cameraType === 'back' ? 'Back Camera' : 'Front Camera'} live preview
                  {isRecordingActive
                    ? ` & recording (${formatDurationClock(camera.recordingDurationSec)})`
                    : ''}{' '}
                  active for authorized AG BATTLE admins.
                </span>
              </p>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 h-11 rounded-xl border border-[#243966] bg-[#101c3d] text-xs font-bold text-slate-200"
              >
                Minimize
              </button>
              <button
                type="button"
                disabled={camera.busy}
                onClick={() => void camera.stopCameraSharing('stopped')}
                className="flex-1 h-11 rounded-xl bg-red-600 hover:bg-red-500 text-xs font-extrabold text-white flex items-center justify-center gap-2"
              >
                <VideoOff className="w-4 h-4" />
                <span>Stop Recording</span>
              </button>
            </div>
          </div>
        ) : !camera.streaming && camera.cameraType !== 'screen' ? (
          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 h-11 rounded-xl border border-[#243966] text-xs font-bold text-slate-300"
            >
              Close
            </button>
            <button
              type="button"
              disabled={
                !camera.sharingEnabled ||
                !explicitConsent ||
                camera.busy ||
                !camera.supported
              }
              onClick={() => void camera.startCameraPreview()}
              className={`flex-1 h-11 rounded-xl text-xs font-extrabold text-white flex items-center justify-center gap-2 transition-colors ${
                camera.sharingEnabled && explicitConsent && camera.supported
                  ? 'bg-[#1ea1ff] hover:bg-[#0d8ce6]'
                  : 'bg-[#18294f] text-slate-400 cursor-not-allowed'
              }`}
            >
              <Video className="w-4 h-4" />
              <span>
                {camera.busy
                  ? 'Starting...'
                  : camera.recordCameraSession
                  ? 'Start Camera Recording'
                  : 'Start Live Camera'}
              </span>
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onClose}
            className="w-full h-11 rounded-xl border border-[#243966] text-xs font-bold text-slate-300"
          >
            Close
          </button>
        )}
      </div>
    </div>
  );
}

interface FloatingCameraPreviewBarProps {
  camera: PlayerCameraController;
  onOpenControls: () => void;
}

/**
 * Displays a clear, unmistakable visible recording indicator whenever ANY authorized
 * Screen, Front Camera, or Back Camera recording or chunked upload is active.
 */
export function FloatingCameraPreviewBar({
  camera,
  onOpenControls,
}: FloatingCameraPreviewBarProps) {
  const showIndicator =
    camera.recordingStatus === 'Recording' ||
    camera.recordingStatus === 'Uploading' ||
    camera.uploadingManualRecording ||
    (camera.streaming && camera.cameraType === 'screen');

  if (!showIndicator) return null;

  const isUploading = camera.recordingStatus === 'Uploading' || camera.uploadingManualRecording;
  const modeLabel = getActiveModeLabel(camera);

  return (
    <div className="fixed bottom-20 right-3 z-40 w-[250px] rounded-2xl border border-red-500/65 bg-[#091229]/95 backdrop-blur-md p-2.5 shadow-2xl space-y-2">
      <button
        type="button"
        onClick={onOpenControls}
        className="w-full flex items-center justify-between gap-2 text-left"
        title="Open Fair-Play Recording controls"
      >
        <span className="px-2 py-0.5 rounded bg-red-600/95 text-[9.5px] font-black uppercase tracking-wider text-white inline-flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
          <span>
            {isUploading
              ? `Uploading ${camera.uploadProgressPct}%`
              : `REC ${formatDurationClock(camera.recordingDurationSec)}`}
          </span>
        </span>
        <span className="text-[10px] font-bold text-emerald-300 truncate">{modeLabel}</span>
      </button>
      {isUploading ? (
        <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
          <div
            className="h-full bg-[#1ea1ff] transition-all duration-300"
            style={{ width: `${Math.max(6, camera.uploadProgressPct)}%` }}
          />
        </div>
      ) : camera.selectedMatchTitle ? (
        <p className="text-[10.5px] leading-snug text-slate-200 px-0.5 truncate">
          Match: {camera.selectedMatchTitle}
        </p>
      ) : (
        <p className="text-[10.5px] leading-snug text-emerald-200 px-0.5">
          Authorized recording active · Admin vault only
        </p>
      )}
      {camera.streaming ? (
        <button
          type="button"
          disabled={camera.busy}
          onClick={() =>
            void (camera.cameraType === 'screen'
              ? camera.stopScreenSharing()
              : camera.stopCameraSharing('stopped'))
          }
          className="w-full h-8 rounded-lg bg-red-600 hover:bg-red-500 text-[11px] font-extrabold text-white flex items-center justify-center gap-1.5"
        >
          <VideoOff className="w-3.5 h-3.5" />
          <span>Stop Recording</span>
        </button>
      ) : null}
    </div>
  );
}
