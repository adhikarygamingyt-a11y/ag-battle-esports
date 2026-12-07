import {
  AlertTriangle,
  Camera,
  Eye,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { useEffect } from 'react';
import { PlayerCameraController } from '../hooks/usePlayerCameraSharing';
import { CameraSharingStatus } from '../types/ag';

interface CameraConsentModalProps {
  open: boolean;
  camera: PlayerCameraController;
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

export function CameraConsentModal({
  open,
  camera,
  onClose,
}: CameraConsentModalProps) {
  useEffect(() => {
    if (open) {
      camera.clearError();
      void camera.refreshPermissionState();
    }
  }, [open]);

  if (!open) return null;

  const statusUi = getStatusAppearance(camera.sharingStatus);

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
              <Camera className="w-5 h-5" />
            </span>
            <div>
              <h3 className="text-sm font-extrabold text-white">
                Fair-Play Camera &amp; Screen Sharing
              </h3>
              <p className="text-[11px] text-[#94a3b8]">
                Admin-only live preview · User-controlled consent
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-[#122047] text-slate-300 hover:text-white flex items-center justify-center"
            aria-label="Close camera settings"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Status Bar */}
        <div className="rounded-xl border border-[#1d315c] bg-[#081024] px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#7d8db0]">
              Sharing Status
            </p>
            <p className="text-xs font-semibold text-slate-200 mt-0.5">
              {camera.cameraType === 'screen' ? (
                <>
                  Screen Share:{' '}
                  <span className="font-mono text-[#38bdf8]">
                    {camera.screenSupported ? 'Supported' : 'Unsupported'}
                  </span>
                </>
              ) : (
                <>
                  Permission:{' '}
                  <span className="font-mono text-[#38bdf8]">{camera.permissionState}</span>
                </>
              )}
            </p>
          </div>
          <span
            className={`px-2.5 py-1 rounded-md border text-[11px] font-extrabold whitespace-nowrap ${statusUi.badgeClass}`}
          >
            {statusUi.label}
          </span>
        </div>

        {/* Permission & Privacy Explanation */}
        <div className="rounded-xl border border-[#1d315c] bg-[#081024] p-3.5 space-y-2 text-xs text-[#cbd5e1]">
          <div className="flex items-center gap-2 font-bold text-emerald-300">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>Why AG BATTLE Requests Camera or Screen Access</span>
          </div>
          <p className="leading-relaxed text-[11.5px] text-[#94a3b8]">
            Camera (<span className="font-mono text-sky-300">android.permission.CAMERA</span>) and Screen Sharing are optional and used only when you voluntarily choose to verify Fair Gameplay with authorized AG BATTLE administrators. Granting permission alone never starts streaming. Only authorized admins can view the live preview in the Admin Panel—never other players. No footage is recorded or stored, and you can stop sharing anytime.
          </p>
        </div>

        {/* Step 1: Enable Camera / Fair-Play Sharing Toggle */}
        <div className="rounded-xl border border-[#1d315c] bg-[#0e1938] p-3.5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-extrabold text-white">
              1. Enable Fair-Play Sharing
            </p>
            <p className="text-[11px] text-[#94a3b8] mt-0.5">
              {camera.sharingEnabled
                ? `Enabled. Ready when you tap ${
                    camera.cameraType === 'screen' ? 'Start Screen Share' : 'Start Camera Sharing'
                  }.`
                : camera.cameraType === 'screen'
                ? 'Enables Fair-Play screen sharing without starting stream.'
                : 'Requests android.permission.CAMERA without starting stream.'}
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

        {/* Source Selection */}
        <div className="rounded-xl border border-[#1d315c] bg-[#0e1938] p-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-extrabold text-white flex items-center gap-1.5">
              <Smartphone className="w-3.5 h-3.5 text-[#38bdf8]" />
              <span>Sharing Source</span>
            </p>
            <span className="text-[10.5px] font-semibold text-[#94a3b8]">
              {camera.cameraType === 'screen'
                ? 'Screen Share (Fair-Play)'
                : camera.cameraType === 'front'
                ? 'Front Camera'
                : 'Back Camera'}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {(['front', 'back', 'screen'] as const).map((lens) => {
              const selected = camera.cameraType === lens;
              const disabledLens = lens === 'screen' && !camera.screenSupported;
              return (
                <button
                  key={lens}
                  type="button"
                  disabled={camera.busy || disabledLens}
                  onClick={() => void camera.switchCameraType(lens)}
                  className={`h-9 rounded-lg border text-[11px] font-bold flex items-center justify-center gap-1 transition-colors px-1.5 ${
                    disabledLens
                      ? 'border-[#18274a] bg-[#070d1e] text-slate-600 cursor-not-allowed'
                      : selected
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
          {!camera.screenSupported ? (
            <p className="text-[10.5px] text-amber-300/80">
              Screen capture API is unavailable in this browser or WebView; Front &amp; Back cameras remain available.
            </p>
          ) : null}
        </div>

        {/* Error Alert */}
        {camera.errorMsg ? (
          <div className="rounded-xl border border-red-500/40 bg-red-950/40 p-3 flex items-start gap-2 text-xs text-red-200">
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{camera.errorMsg}</span>
          </div>
        ) : null}

        {/* Step 2: Active Sharing Indicator (No user-facing video preview window; admin-only view) */}
        {camera.streaming ? (
          <div className="space-y-3">
            <div className="rounded-xl border border-emerald-500/50 bg-emerald-950/25 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="px-2.5 py-1 rounded bg-red-600/95 text-[10px] font-black uppercase tracking-wider text-white inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                  <span>
                    {camera.cameraType === 'screen' ? 'Screen Share Active' : 'Camera Active'}
                  </span>
                </span>
                <span className="text-[11px] font-bold text-emerald-300">
                  {camera.cameraType === 'screen'
                    ? 'Screen Share (Fair-Play)'
                    : camera.cameraType === 'back'
                    ? 'Back Camera'
                    : 'Front Camera'}
                </span>
              </div>
              <p className="text-xs text-emerald-100 leading-relaxed flex items-start gap-2">
                <Eye className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>
                  Live fair-play preview is restricted to authorized AG BATTLE admins only. Tap Stop Sharing anytime to disconnect immediately.
                </span>
              </p>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 h-11 rounded-xl border border-[#243966] bg-[#101c3d] text-xs font-bold text-slate-200"
              >
                Keep Active &amp; Close
              </button>
              <button
                type="button"
                disabled={camera.busy}
                onClick={() => void camera.stopCameraSharing('stopped')}
                className="flex-1 h-11 rounded-xl bg-red-600 hover:bg-red-500 text-xs font-extrabold text-white flex items-center justify-center gap-2"
              >
                <VideoOff className="w-4 h-4" />
                <span>
                  {camera.cameraType === 'screen' ? 'Stop Screen Share' : 'Stop Camera Sharing'}
                </span>
              </button>
            </div>
          </div>
        ) : (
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
                camera.busy ||
                (camera.cameraType === 'screen' ? !camera.screenSupported : !camera.supported)
              }
              onClick={() => void camera.startCameraPreview()}
              className={`flex-1 h-11 rounded-xl text-xs font-extrabold text-white flex items-center justify-center gap-2 transition-colors ${
                camera.sharingEnabled &&
                (camera.cameraType === 'screen' ? camera.screenSupported : camera.supported)
                  ? 'bg-[#1ea1ff] hover:bg-[#0d8ce6]'
                  : 'bg-[#18294f] text-slate-400 cursor-not-allowed'
              }`}
            >
              {camera.cameraType === 'screen' ? (
                <Monitor className="w-4 h-4" />
              ) : (
                <Video className="w-4 h-4" />
              )}
              <span>
                {camera.busy
                  ? 'Starting...'
                  : camera.cameraType === 'screen'
                  ? 'Start Screen Share'
                  : 'Start Camera Sharing'}
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

interface FloatingCameraPreviewBarProps {
  camera: PlayerCameraController;
  onOpenControls: () => void;
}

export function FloatingCameraPreviewBar({
  camera,
  onOpenControls,
}: FloatingCameraPreviewBarProps) {
  if (!camera.streaming || !camera.localStream) return null;

  return (
    <div className="fixed bottom-20 right-3 z-40 w-[224px] rounded-2xl border border-emerald-500/60 bg-[#091229]/95 backdrop-blur-md p-2.5 shadow-2xl space-y-2">
      <button
        type="button"
        onClick={onOpenControls}
        className="w-full flex items-center justify-between gap-2 text-left"
        title="Open fair-play sharing controls"
      >
        <span className="px-2 py-0.5 rounded bg-red-600/95 text-[9.5px] font-black uppercase tracking-wider text-white inline-flex items-center gap-1">
          <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
          <span>{camera.cameraType === 'screen' ? 'Screen Active' : 'Camera Active'}</span>
        </span>
        <span className="text-[10px] font-bold text-[#94a3b8]">
          {camera.cameraType === 'screen'
            ? 'Screen'
            : camera.cameraType === 'back'
            ? 'Back'
            : 'Front'}
        </span>
      </button>
      <p className="text-[10.5px] leading-snug text-emerald-200 px-0.5">
        Shared with authorized Admin only.
      </p>
      <button
        type="button"
        disabled={camera.busy}
        onClick={() => void camera.stopCameraSharing('stopped')}
        className="w-full h-8 rounded-lg bg-red-600 hover:bg-red-500 text-[11px] font-extrabold text-white flex items-center justify-center gap-1.5"
      >
        <VideoOff className="w-3.5 h-3.5" />
        <span>{camera.cameraType === 'screen' ? 'Stop Screen Share' : 'Stop Camera Sharing'}</span>
      </button>
    </div>
  );
}
