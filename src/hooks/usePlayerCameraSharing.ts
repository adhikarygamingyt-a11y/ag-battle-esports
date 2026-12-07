import { User } from 'firebase/auth';
import { useCallback, useEffect, useRef, useState } from 'react';
import { updateCameraSessionState } from '../services/agBattleService';
import {
  BrowserCameraPermissionState,
  CameraPublisherClient,
  isCameraHardwareSupported,
  isScreenShareSupported,
  openCameraLocalStream,
  openScreenShareStream,
  queryCameraPermissionState,
  requestCameraPermissionOnly,
} from '../services/cameraStreamService';
import { CameraFacingType, CameraSharingStatus, UserProfile } from '../types/ag';

export interface PlayerCameraController {
  supported: boolean;
  screenSupported: boolean;
  permissionState: BrowserCameraPermissionState;
  sharingEnabled: boolean;
  sharingStatus: CameraSharingStatus;
  cameraType: CameraFacingType;
  streaming: boolean;
  busy: boolean;
  errorMsg: string | null;
  localStream: MediaStream | null;
  lastConnectedAtMs: number;
  enableCameraSharing: (enabled: boolean) => Promise<void>;
  startCameraPreview: () => Promise<void>;
  stopCameraSharing: (reason?: 'stopped' | 'permission_denied' | 'offline' | 'disconnected') => Promise<void>;
  switchCameraType: (nextType: CameraFacingType) => Promise<void>;
  refreshPermissionState: () => Promise<void>;
  clearError: () => void;
}

export function usePlayerCameraSharing(
  fbUser: User | null,
  profile: UserProfile | null,
  showToast: (msg: string) => void
): PlayerCameraController {
  const [supported] = useState(() => isCameraHardwareSupported());
  const [screenSupported] = useState(() => isScreenShareSupported());
  const [permissionState, setPermissionState] = useState<BrowserCameraPermissionState>('unknown');
  const [sharingEnabled, setSharingEnabled] = useState(false);
  const [sharingStatus, setSharingStatus] = useState<CameraSharingStatus>('Sharing Stopped');
  const [cameraType, setCameraType] = useState<CameraFacingType>('front');
  const [streaming, setStreaming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [lastConnectedAtMs, setLastConnectedAtMs] = useState<number>(0);

  const streamRef = useRef<MediaStream | null>(null);
  const publisherRef = useRef<CameraPublisherClient | null>(null);
  const fbUserRef = useRef(fbUser);
  const profileRef = useRef(profile);
  const cameraTypeRef = useRef(cameraType);
  const sharingEnabledRef = useRef(sharingEnabled);
  const streamingRef = useRef(streaming);

  fbUserRef.current = fbUser;
  profileRef.current = profile;
  cameraTypeRef.current = cameraType;
  sharingEnabledRef.current = sharingEnabled;
  streamingRef.current = streaming;

  const refreshPermissionState = useCallback(async () => {
    const state = await queryCameraPermissionState();
    setPermissionState(state);
    if (state === 'denied') {
      setSharingStatus((prev) => (prev === 'Sharing Active' ? prev : 'Permission Denied'));
    }
  }, []);

  const releaseLocalTracks = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        track.onended = null;
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      streamRef.current = null;
    }
    setLocalStream(null);
  }, []);

  const stopCameraSharing = useCallback(
    async (
      reason: 'stopped' | 'permission_denied' | 'offline' | 'disconnected' = 'stopped',
      keepSharingEnabled = true
    ) => {
      const wasStreaming = streamingRef.current;
      streamingRef.current = false;
      setStreaming(false);
      releaseLocalTracks();

      if (publisherRef.current) {
        const wsReason =
          reason === 'permission_denied'
            ? 'permission_denied'
            : reason === 'offline'
            ? 'offline'
            : 'stopped';
        publisherRef.current.stop(wsReason);
        publisherRef.current = null;
      }

      const nextStatus: CameraSharingStatus =
        reason === 'permission_denied'
          ? 'Permission Denied'
          : reason === 'offline'
          ? 'Device Offline'
          : reason === 'disconnected'
          ? 'Stream Disconnected'
          : 'Sharing Stopped';
      setSharingStatus(nextStatus);

      if (reason === 'permission_denied') {
        setPermissionState('denied');
        setSharingEnabled(false);
      }

      const uid = fbUserRef.current?.uid || profileRef.current?.uid;
      if (uid && (wasStreaming || reason !== 'stopped' || !keepSharingEnabled)) {
        await updateCameraSessionState(uid, profileRef.current, {
          active: false,
          sharingEnabled:
            reason === 'permission_denied'
              ? false
              : keepSharingEnabled
              ? sharingEnabledRef.current
              : false,
          sharingStatus: nextStatus,
          cameraType: cameraTypeRef.current,
          lastConnectedAtMs: Date.now(),
        });
      }
    },
    [releaseLocalTracks]
  );

  // Hydrate opt-in preference and camera facing choice from profile without EVER auto-starting streaming
  useEffect(() => {
    if (!profile) {
      setSharingEnabled(false);
      setSharingStatus('Sharing Stopped');
      setCameraType('front');
      setLastConnectedAtMs(0);
      return;
    }
    setSharingEnabled(Boolean(profile.cameraSharingEnabled));
    setCameraType(
      profile.cameraType === 'screen'
        ? 'screen'
        : profile.cameraType === 'back'
        ? 'back'
        : 'front'
    );
    if (profile.cameraLastConnectedAtMs) {
      setLastConnectedAtMs(profile.cameraLastConnectedAtMs);
    }
    if (!streamingRef.current) {
      if (profile.cameraSharingStatus === 'Permission Denied') {
        setSharingStatus('Permission Denied');
      } else if (profile.cameraSharingStatus === 'Stream Disconnected') {
        setSharingStatus('Stream Disconnected');
      } else if (profile.cameraSharingStatus === 'Device Offline') {
        setSharingStatus('Device Offline');
      } else {
        setSharingStatus('Sharing Stopped');
      }
    }
    void refreshPermissionState();
  }, [profile?.uid, refreshPermissionState]);

  // Stop camera immediately on logout or auth clear
  useEffect(() => {
    if (!fbUser) {
      void stopCameraSharing('stopped', false);
    }
  }, [fbUser, stopCameraSharing]);

  // Stop camera immediately if device goes offline or page unloads (never auto-restart on online)
  useEffect(() => {
    const handleOffline = () => {
      if (streamingRef.current) {
        void stopCameraSharing('offline');
        showToast('Device went offline. Camera sharing stopped automatically.');
      } else if (sharingEnabledRef.current) {
        setSharingStatus('Device Offline');
      }
    };

    const handleOnline = () => {
      // Do NOT auto-restart camera streaming on reconnect; only update idle status if previously offline
      setSharingStatus((prev) => (prev === 'Device Offline' ? 'Sharing Stopped' : prev));
    };

    const handlePageHide = () => {
      if (streamingRef.current || publisherRef.current || streamRef.current) {
        if (publisherRef.current) {
          publisherRef.current.stop('offline');
          publisherRef.current = null;
        }
        releaseLocalTracks();
        streamingRef.current = false;
        setStreaming(false);
      }
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
    };
  }, [releaseLocalTracks, showToast, stopCameraSharing]);

  // Unmount cleanup
  useEffect(() => {
    return () => {
      if (publisherRef.current) {
        publisherRef.current.stop('stopped');
        publisherRef.current = null;
      }
      releaseLocalTracks();
    };
  }, [releaseLocalTracks]);

  const enableCameraSharing = useCallback(
    async (enabled: boolean) => {
      const user = fbUserRef.current;
      const prof = profileRef.current;
      if (!user || !prof) return;

      setErrorMsg(null);
      if (!enabled) {
        setSharingEnabled(false);
        await stopCameraSharing('stopped', false);
        await updateCameraSessionState(user.uid, prof, {
          active: false,
          sharingEnabled: false,
          sharingStatus: 'Sharing Stopped',
          cameraType: cameraTypeRef.current,
        });
        showToast('Camera sharing disabled.');
        return;
      }

      setBusy(true);
      try {
        if (cameraTypeRef.current === 'screen') {
          setSharingEnabled(true);
          setSharingStatus('Sharing Stopped');
          await updateCameraSessionState(user.uid, prof, {
            active: false,
            consentGranted: true,
            sharingEnabled: true,
            sharingStatus: 'Sharing Stopped',
            cameraType: 'screen',
          });
          showToast('Fair-Play Screen Sharing enabled. Tap Start Screen Share when ready.');
          return;
        }
        const perm = await requestCameraPermissionOnly();
        if (!perm.granted) {
          const deniedMsg =
            perm.message ||
            'Camera permission is required before enabling optional camera sharing.';
          setErrorMsg(deniedMsg);
          setSharingEnabled(false);
          if (perm.denied) {
            setPermissionState('denied');
            setSharingStatus('Permission Denied');
            await updateCameraSessionState(user.uid, prof, {
              active: false,
              consentGranted: false,
              sharingEnabled: false,
              sharingStatus: 'Permission Denied',
              cameraType: cameraTypeRef.current,
            });
          }
          return;
        }

        // Permission granted: DO NOT auto-start streaming! Only mark opt-in enabled.
        setPermissionState('granted');
        setSharingEnabled(true);
        setSharingStatus('Sharing Stopped');
        await updateCameraSessionState(user.uid, prof, {
          active: false,
          consentGranted: true,
          sharingEnabled: true,
          sharingStatus: 'Sharing Stopped',
          cameraType: cameraTypeRef.current,
        });
        showToast('Camera sharing enabled. Tap Start Camera Sharing when ready.');
      } finally {
        setBusy(false);
      }
    },
    [showToast, stopCameraSharing]
  );

  const startCameraPreview = useCallback(async () => {
    const user = fbUserRef.current;
    const prof = profileRef.current;
    if (!user || !prof) return;
    if (!sharingEnabledRef.current) {
      setErrorMsg('Please turn on "Enable Camera Sharing" first.');
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setSharingStatus('Device Offline');
      setErrorMsg('Your device is offline. Reconnect to start live camera sharing.');
      return;
    }

    setErrorMsg(null);
    setBusy(true);
    const activeType = cameraTypeRef.current;
    try {
      const stream =
        activeType === 'screen'
          ? await openScreenShareStream()
          : await openCameraLocalStream(activeType);
      const videoTrack = stream.getVideoTracks()[0];
      if (!videoTrack) {
        stream.getTracks().forEach((t) => t.stop());
        throw new Error('No video feed returned by device.');
      }

      videoTrack.onended = () => {
        if (streamingRef.current) {
          void stopCameraSharing(activeType === 'screen' ? 'stopped' : 'permission_denied');
          showToast(
            activeType === 'screen'
              ? 'Screen sharing stopped.'
              : 'Camera permission or hardware feed ended.'
          );
        }
      };

      const publisher = new CameraPublisherClient(() => {
        if (streamingRef.current) {
          void stopCameraSharing('disconnected');
          showToast('Live fair-play stream disconnected.');
        }
      });

      const username = prof.username || prof.ign || prof.name || 'Player';
      await publisher.start({
        getToken: () => user.getIdToken(),
        stream,
        username,
        cameraType: activeType,
      });

      streamRef.current = stream;
      publisherRef.current = publisher;
      streamingRef.current = true;
      const nowMs = Date.now();
      setLocalStream(stream);
      setStreaming(true);
      if (activeType !== 'screen') {
        setPermissionState('granted');
      }
      setSharingStatus('Sharing Active');
      setLastConnectedAtMs(nowMs);

      await updateCameraSessionState(user.uid, prof, {
        active: true,
        consentGranted: true,
        sharingEnabled: true,
        sharingStatus: 'Sharing Active',
        cameraType: activeType,
        lastConnectedAtMs: nowMs,
      });
      showToast(
        activeType === 'screen'
          ? 'Fair-Play screen sharing active — visible only to authorized admins.'
          : 'Camera sharing active — live preview is visible only to authorized admins.'
      );
    } catch (err) {
      releaseLocalTracks();
      if (publisherRef.current) {
        publisherRef.current.stop('stopped');
        publisherRef.current = null;
      }
      const isDenied =
        err instanceof Error &&
        (err.name === 'NotAllowedError' ||
          err.name === 'PermissionDeniedError' ||
          err.name === 'SecurityError');
      if (isDenied) {
        if (activeType === 'screen') {
          setSharingStatus('Permission Denied');
          setErrorMsg('Screen sharing permission was canceled or denied.');
        } else {
          setPermissionState('denied');
          setSharingEnabled(false);
          setSharingStatus('Permission Denied');
          setErrorMsg(
            'Camera permission (android.permission.CAMERA) was denied. Grant camera permission in device settings to start preview.'
          );
        }
        await updateCameraSessionState(user.uid, prof, {
          active: false,
          consentGranted: activeType === 'screen' ? sharingEnabledRef.current : false,
          sharingEnabled: activeType === 'screen' ? sharingEnabledRef.current : false,
          sharingStatus: 'Permission Denied',
          cameraType: activeType,
        });
      } else {
        setSharingStatus('Stream Disconnected');
        setErrorMsg(err instanceof Error ? err.message : 'Unable to start sharing preview.');
      }
    } finally {
      setBusy(false);
    }
  }, [releaseLocalTracks, showToast, stopCameraSharing]);

  const switchCameraType = useCallback(
    async (nextType: CameraFacingType) => {
      if (nextType === cameraTypeRef.current) return;
      setErrorMsg(null);
      setCameraType(nextType);
      const user = fbUserRef.current;
      const prof = profileRef.current;

      if (!streamingRef.current) {
        if (user && prof) {
          await updateCameraSessionState(user.uid, prof, {
            active: false,
            sharingEnabled: sharingEnabledRef.current,
            sharingStatus: sharingStatus,
            cameraType: nextType,
          });
        }
        return;
      }

      setBusy(true);
      const previousType = cameraTypeRef.current;
      try {
        const nextStream =
          nextType === 'screen'
            ? await openScreenShareStream()
            : await openCameraLocalStream(nextType);
        const videoTrack = nextStream.getVideoTracks()[0];
        if (!videoTrack) {
          nextStream.getTracks().forEach((t) => t.stop());
          throw new Error('Selected feed failed to initialize.');
        }
        videoTrack.onended = () => {
          if (streamingRef.current) {
            void stopCameraSharing(nextType === 'screen' ? 'stopped' : 'permission_denied');
          }
        };

        const oldStream = streamRef.current;
        streamRef.current = nextStream;
        setLocalStream(nextStream);

        if (publisherRef.current) {
          await publisherRef.current.replaceStream(nextStream, nextType);
        }
        if (oldStream) {
          oldStream.getTracks().forEach((t) => {
            t.onended = null;
            try {
              t.stop();
            } catch {
              // Ignore
            }
          });
        }
        if (user && prof) {
          await updateCameraSessionState(user.uid, prof, {
            active: true,
            sharingEnabled: true,
            sharingStatus: 'Sharing Active',
            cameraType: nextType,
            lastConnectedAtMs: Date.now(),
          });
        }
        showToast(
          nextType === 'screen'
            ? 'Switched to Fair-Play Screen Share.'
            : `Switched to ${nextType === 'front' ? 'Front' : 'Back'} camera.`
        );
      } catch (err) {
        setCameraType(previousType);
        setErrorMsg(err instanceof Error ? err.message : 'Failed to switch sharing source.');
      } finally {
        setBusy(false);
      }
    },
    [sharingStatus, showToast, stopCameraSharing]
  );

  return {
    supported,
    screenSupported,
    permissionState,
    sharingEnabled,
    sharingStatus,
    cameraType,
    streaming,
    busy,
    errorMsg,
    localStream,
    lastConnectedAtMs,
    enableCameraSharing,
    startCameraPreview,
    stopCameraSharing: (reason = 'stopped') => stopCameraSharing(reason),
    switchCameraType,
    refreshPermissionState,
    clearError: () => setErrorMsg(null),
  };
}
