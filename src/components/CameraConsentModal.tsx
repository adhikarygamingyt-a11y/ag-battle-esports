import { Camera, ShieldCheck, VideoOff, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { updateCameraSessionState } from '../services/agBattleService';
import { UserProfile } from '../types/ag';

interface CameraConsentModalProps {
  open: boolean;
  uid: string;
  profile: UserProfile;
  onClose: () => void;
  showToast: (msg: string) => void;
}

export function CameraConsentModal({
  open,
  uid,
  profile,
  onClose,
  showToast,
}: CameraConsentModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [purpose] = useState('Optional Player Fair-Play Identity & Handcam Check');

  const stopCameraStream = useCallback(
    (logStop = true) => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      setCameraActive((prev) => {
        if (prev && logStop) {
          void updateCameraSessionState(uid, profile, false, purpose);
        }
        return false;
      });
    },
    [uid, profile, purpose]
  );

  useEffect(() => {
    if (!open) {
      stopCameraStream(true);
      setErrorMsg(null);
    }
    return () => {
      stopCameraStream(true);
    };
  }, [open, stopCameraStream]);

  const handleRequestAndStartCamera = async () => {
    setErrorMsg(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setErrorMsg('Camera API is not supported on this browser or device.');
      return;
    }
    setRequesting(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      await updateCameraSessionState(uid, profile, true, purpose);
      showToast('Camera preview active — tap Stop Camera anytime.');
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Camera permission was denied. Allow Camera permission in browser/app settings to use this optional check.'
          : err instanceof Error
          ? err.message
          : 'Could not access camera.';
      setErrorMsg(msg);
    } finally {
      setRequesting(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          stopCameraStream(true);
          onClose();
        }
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-[#22396e] bg-[#0b142b] p-5 space-y-4 text-white shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-10 h-10 rounded-xl bg-sky-500/15 text-[#38bdf8] flex items-center justify-center shrink-0">
              <Camera className="w-5 h-5" />
            </span>
            <div>
              <h3 className="text-sm font-extrabold text-white">Camera Verification Check</h3>
              <p className="text-[11px] text-[#94a3b8]">Explicit permission · Local preview only</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCameraStream(true);
              onClose();
            }}
            className="w-8 h-8 rounded-lg bg-[#122047] text-slate-300 flex items-center justify-center"
            aria-label="Close camera check"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-xl border border-[#1d315c] bg-[#081024] p-3.5 space-y-2 text-xs text-[#cbd5e1]">
          <div className="flex items-center gap-2 font-bold text-emerald-300">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>Why AG BATTLE Requests Camera Permission</span>
          </div>
          <p className="leading-relaxed text-[11.5px] text-[#94a3b8]">
            Camera access is optional and only used when you voluntarily start a live Fair-Play Identity or Handcam Check. Your video preview runs locally on your device, displays a visible live indicator, and stops immediately when you close this screen or press Stop Camera. Admins cannot activate your camera remotely.
          </p>
        </div>

        {cameraActive ? (
          <div className="space-y-3">
            <div className="relative rounded-xl overflow-hidden border border-emerald-500/50 bg-black aspect-video">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover"
              />
              <div className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded bg-red-600/90 text-[10px] font-black uppercase tracking-wider text-white flex items-center gap-1.5 shadow">
                <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                <span>Camera Live · Local Preview</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                stopCameraStream(true);
                showToast('Camera access stopped');
              }}
              className="w-full h-11 rounded-xl bg-red-600 hover:bg-red-500 text-xs font-extrabold text-white flex items-center justify-center gap-2"
            >
              <VideoOff className="w-4 h-4" />
              <span>Stop Camera Access</span>
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {errorMsg ? (
              <div className="rounded-xl border border-red-500/40 bg-red-950/40 p-3 text-xs text-red-200">
                {errorMsg}
              </div>
            ) : null}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  stopCameraStream(true);
                  onClose();
                }}
                className="flex-1 h-11 rounded-xl border border-[#243966] text-xs font-bold text-slate-300"
              >
                Not Now
              </button>
              <button
                type="button"
                disabled={requesting}
                onClick={() => void handleRequestAndStartCamera()}
                className="flex-1 h-11 rounded-xl bg-[#1ea1ff] hover:bg-[#0d8ce6] text-xs font-extrabold text-white flex items-center justify-center gap-2"
              >
                <Camera className="w-4 h-4" />
                <span>{requesting ? 'Requesting Permission...' : 'Allow & Start Camera'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
