import { User } from 'firebase/auth';
import { useCallback, useEffect, useRef, useState } from 'react';
import { updateCameraSessionState } from '../services/agBattleService';
import {
  BrowserCameraPermissionState,
  CameraPublisherClient,
  isAndroidDevice,
  isCameraHardwareSupported,
  isDisplayCapturePolicyAllowed,
  isDisplayCapturePolicyBlockedError,
  isEmbeddedIframe,
  isScreenShareSupported,
  openCameraLocalStream,
  openScreenShareStream,
  queryCameraPermissionState,
  requestCameraPermissionOnly,
} from '../services/cameraStreamService';
import {
  recoverPendingScreenRecordings,
  ScreenRecorderController,
  uploadManualScreenRecording,
} from '../services/screenRecordingService';
import {
  CameraFacingType,
  CameraSharingStatus,
  ScreenRecordingStatus,
  UserProfile,
} from '../types/ag';

export interface PlayerCameraController {
  supported: boolean;
  screenSupported: boolean;
  displayCaptureBlocked: boolean;
  isEmbedded: boolean;
  isAndroid: boolean;
  permissionState: BrowserCameraPermissionState;
  sharingEnabled: boolean;
  sharingStatus: CameraSharingStatus;
  cameraType: CameraFacingType;
  streaming: boolean;
  busy: boolean;
  uploadingManualRecording: boolean;
  errorMsg: string | null;
  localStream: MediaStream | null;
  lastConnectedAtMs: number;
  recordingStatus: ScreenRecordingStatus;
  recordingDurationSec: number;
  activeRecordingId: string | null;
  lastRecordingError: string | null;
  selectedMatchId: string;
  selectedMatchTitle: string;
  selectedRoomId: string;
  setMatchContext: (matchId: string, matchTitle: string, roomId: string) => void;
  enableCameraSharing: (enabled: boolean) => Promise<void>;
  startCameraPreview: () => Promise<void>;
  startScreenSharing: (matchCtx?: {
    matchId?: string;
    matchTitle?: string;
    roomId?: string;
  }) => Promise<void>;
  stopScreenSharing: () => Promise<void>;
  uploadManualRecording: (file: File) => Promise<void>;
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
  const [isEmbedded] = useState(() => isEmbeddedIframe());
  const [isAndroid] = useState(() => isAndroidDevice());
  const [displayCaptureBlocked, setDisplayCaptureBlocked] = useState(
    () => isEmbeddedIframe() && !isDisplayCapturePolicyAllowed()
  );
  const [permissionState, setPermissionState] = useState<BrowserCameraPermissionState>('unknown');
  const [sharingEnabled, setSharingEnabled] = useState(false);
  const [sharingStatus, setSharingStatus] = useState<CameraSharingStatus>('Sharing Stopped');
  const [cameraType, setCameraType] = useState<CameraFacingType>('front');
  const [streaming, setStreaming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploadingManualRecording, setUploadingManualRecording] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [lastConnectedAtMs, setLastConnectedAtMs] = useState<number>(0);

  const [recordingStatus, setRecordingStatus] = useState<ScreenRecordingStatus>('Stopped');
  const [recordingDurationSec, setRecordingDurationSec] = useState(0);
  const [activeRecordingId, setActiveRecordingId] = useState<string | null>(null);
  const [lastRecordingError, setLastRecordingError] = useState<string | null>(null);
  const [selectedMatchId, setSelectedMatchId] = useState('');
  const [selectedMatchTitle, setSelectedMatchTitle] = useState('');
  const [selectedRoomId, setSelectedRoomId] = useState('');

  const streamRef = useRef<MediaStream | null>(null);
  const publisherRef = useRef<CameraPublisherClient | null>(null);
  const recorderRef = useRef<ScreenRecorderController | null>(null);
  const durationTimerRef = useRef<number | null>(null);
  const fbUserRef = useRef(fbUser);
  const profileRef = useRef(profile);
  const cameraTypeRef = useRef(cameraType);
  const sharingEnabledRef = useRef(sharingEnabled);
  const streamingRef = useRef(streaming);
  const matchContextRef = useRef({
    matchId: selectedMatchId,
    matchTitle: selectedMatchTitle,
    roomId: selectedRoomId,
  });

  fbUserRef.current = fbUser;
  profileRef.current = profile;
  cameraTypeRef.current = cameraType;
  sharingEnabledRef.current = sharingEnabled;
  streamingRef.current = streaming;
  matchContextRef.current = {
    matchId: selectedMatchId,
    matchTitle: selectedMatchTitle,
    roomId: selectedRoomId,
  };

  const clearDurationTimer = useCallback(() => {
    if (durationTimerRef.current !== null) {
      window.clearInterval(durationTimerRef.current);
      durationTimerRef.current = null;
    }
  }, []);

  const setMatchContext = useCallback((matchId: string, matchTitle: string, roomId: string) => {
    setSelectedMatchId(matchId);
    setSelectedMatchTitle(matchTitle);
    setSelectedRoomId(roomId);
  }, []);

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

  const finalizeActiveRecorder = useCallback(
    async (reason: 'stopped' | 'offline' | 'disconnected' = 'stopped') => {
      clearDurationTimer();
      const rec = recorderRef.current;
      if (!rec) return;
      recorderRef.current = null;
      await rec.stopAndPersist(reason);
      setActiveRecordingId(null);
      setRecordingDurationSec(0);
    },
    [clearDurationTimer]
  );

  const stopCameraSharing = useCallback(
    async (
      reason: 'stopped' | 'permission_denied' | 'offline' | 'disconnected' = 'stopped',
      keepSharingEnabled = true
    ) => {
      const wasStreaming = streamingRef.current;
      const activeType = cameraTypeRef.current;
      streamingRef.current = false;
      setStreaming(false);

      // Finalize screen recording BEFORE releasing tracks so remaining buffers flush cleanly
      await finalizeActiveRecorder(
        reason === 'offline' ? 'offline' : reason === 'disconnected' ? 'disconnected' : 'stopped'
      );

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

      if (reason === 'permission_denied' && activeType !== 'screen') {
        setPermissionState('denied');
        setSharingEnabled(false);
      }

      const uid = fbUserRef.current?.uid || profileRef.current?.uid;
      if (uid && (wasStreaming || reason !== 'stopped' || !keepSharingEnabled)) {
        await updateCameraSessionState(uid, profileRef.current, {
          active: false,
          sharingEnabled:
            reason === 'permission_denied' && activeType !== 'screen'
              ? false
              : keepSharingEnabled
              ? sharingEnabledRef.current
              : false,
          sharingStatus: nextStatus,
          cameraType: activeType,
          lastConnectedAtMs: Date.now(),
        });
      }
    },
    [finalizeActiveRecorder, releaseLocalTracks]
  );

  // Hydrate opt-in preference and camera choice + recover interrupted recordings on load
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
    if (fbUserRef.current) {
      void recoverPendingScreenRecordings(fbUserRef.current, recorderRef.current?.recordingId || null);
    }
  }, [profile?.uid, refreshPermissionState]);

  // Stop sharing immediately on logout or auth clear
  useEffect(() => {
    if (!fbUser) {
      void stopCameraSharing('stopped', false);
    }
  }, [fbUser, stopCameraSharing]);

  // Stop sharing cleanly on offline/pagehide; recover pending recordings when back online
  useEffect(() => {
    const handleOffline = () => {
      if (streamingRef.current) {
        void stopCameraSharing('offline');
        showToast('Device went offline. Screen/camera sharing stopped and buffered locally.');
      } else if (sharingEnabledRef.current) {
        setSharingStatus('Device Offline');
      }
    };

    const handleOnline = () => {
      setSharingStatus((prev) => (prev === 'Device Offline' ? 'Sharing Stopped' : prev));
      if (fbUserRef.current) {
        void recoverPendingScreenRecordings(
          fbUserRef.current,
          recorderRef.current?.recordingId || null
        ).then((count) => {
          if (count > 0) {
            showToast(`Recovered and saved ${count} pending screen recording(s).`);
          }
        });
      }
    };

    const handlePageHide = () => {
      if (recorderRef.current) {
        void recorderRef.current.stopAndPersist('offline');
        recorderRef.current = null;
      }
      clearDurationTimer();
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
  }, [clearDurationTimer, releaseLocalTracks, showToast, stopCameraSharing]);

  useEffect(() => {
    return () => {
      clearDurationTimer();
      if (recorderRef.current) {
        void recorderRef.current.stopAndPersist('stopped');
        recorderRef.current = null;
      }
      if (publisherRef.current) {
        publisherRef.current.stop('stopped');
        publisherRef.current = null;
      }
      releaseLocalTracks();
    };
  }, [clearDurationTimer, releaseLocalTracks]);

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
        showToast('Fair-play sharing disabled.');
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
          showToast('Screen sharing enabled. Tap Start Screen Sharing when ready.');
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

  const beginRecordingIfScreen = useCallback(
    async (stream: MediaStream, user: User, prof: UserProfile) => {
      setLastRecordingError(null);
      const ctx = matchContextRef.current;
      const recorder = new ScreenRecorderController({
        fbUser: user,
        stream,
        username: prof.username || prof.ign || prof.name || 'Player',
        userEmail: prof.email || user.email || `${user.uid}@player.agbattle`,
        matchId: ctx.matchId,
        matchTitle: ctx.matchTitle,
        roomId: ctx.roomId,
        onStatusChange: (status, note) => {
          setRecordingStatus(status);
          if (note && (status === 'Failed' || status === 'Stopped')) {
            setLastRecordingError(note);
          } else if (status === 'Saved' || status === 'Recording') {
            setLastRecordingError(null);
          }
        },
      });
      await recorder.start(stream);
      recorderRef.current = recorder;
      setActiveRecordingId(recorder.recordingId);
      setRecordingStatus('Recording');
      setRecordingDurationSec(0);
      clearDurationTimer();
      durationTimerRef.current = window.setInterval(() => {
        setRecordingDurationSec((prev) => prev + 1);
      }, 1000);
    },
    [clearDurationTimer]
  );

  const startCaptureInternal = useCallback(
    async (activeType: CameraFacingType, requirePreEnable: boolean) => {
      const user = fbUserRef.current;
      const prof = profileRef.current;
      if (!user || !prof) return;
      if (requirePreEnable && !sharingEnabledRef.current) {
        setErrorMsg('Please turn on "Enable Fair-Play Sharing" first.');
        return;
      }
      if (activeType === 'screen' && !screenSupported) {
        const msg =
          'Screen sharing (MediaProjection / getDisplayMedia) is not supported on this device or WebView.';
        setErrorMsg(msg);
        setLastRecordingError(msg);
        setRecordingStatus('Failed');
        return;
      }
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setSharingStatus('Device Offline');
        setErrorMsg('Your device is offline. Reconnect before starting live sharing.');
        return;
      }

      setErrorMsg(null);
      setLastRecordingError(null);
      setBusy(true);
      try {
        // If another sharing mode is active, clean it up cleanly first
        if (streamingRef.current) {
          await stopCameraSharing('stopped', true);
        }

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
                ? 'Screen sharing stopped. Saving recording...'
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
          getToken: (forceRefresh) => user.getIdToken(Boolean(forceRefresh)),
          stream,
          username,
          cameraType: activeType,
        });

        if (activeType === 'screen') {
          try {
            await beginRecordingIfScreen(stream, user, prof);
          } catch (recErr) {
            const recMsg =
              recErr instanceof Error ? recErr.message : 'Screen recording failed to start.';
            setLastRecordingError(recMsg);
            setRecordingStatus('Failed');
            showToast(recMsg);
          }
        }

        streamRef.current = stream;
        publisherRef.current = publisher;
        streamingRef.current = true;
        const nowMs = Date.now();
        setCameraType(activeType);
        setSharingEnabled(true);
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
            ? 'Screen sharing & secure recording active.'
            : 'Camera sharing active — live preview is visible only to authorized admins.'
        );
      } catch (err) {
        await finalizeActiveRecorder('stopped');
        releaseLocalTracks();
        if (publisherRef.current) {
          publisherRef.current.stop('stopped');
          publisherRef.current = null;
        }
        const isPolicyBlocked =
          activeType === 'screen' && isDisplayCapturePolicyBlockedError(err);
        const isDenied =
          !isPolicyBlocked &&
          err instanceof Error &&
          (err.name === 'NotAllowedError' ||
            err.name === 'PermissionDeniedError' ||
            err.name === 'SecurityError');
        if (isPolicyBlocked) {
          setDisplayCaptureBlocked(true);
          setSharingStatus('Sharing Stopped');
          setRecordingStatus('Stopped');
          setErrorMsg(
            'Screen sharing is blocked inside an embedded preview frame (Permissions-Policy: display-capture). Tap "Open App in New Browser Tab" below, then tap Start Screen Sharing.'
          );
        } else if (isDenied) {
          if (activeType === 'screen') {
            setSharingStatus('Permission Denied');
            setRecordingStatus('Stopped');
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
    },
    [beginRecordingIfScreen, finalizeActiveRecorder, releaseLocalTracks, screenSupported, showToast, stopCameraSharing]
  );

  const startCameraPreview = useCallback(async () => {
    await startCaptureInternal(cameraTypeRef.current, cameraTypeRef.current !== 'screen');
  }, [startCaptureInternal]);

  const startScreenSharing = useCallback(
    async (matchCtx?: { matchId?: string; matchTitle?: string; roomId?: string }) => {
      if (matchCtx) {
        setMatchContext(
          matchCtx.matchId || '',
          matchCtx.matchTitle || '',
          matchCtx.roomId || ''
        );
        matchContextRef.current = {
          matchId: matchCtx.matchId || '',
          matchTitle: matchCtx.matchTitle || '',
          roomId: matchCtx.roomId || '',
        };
      }
      setCameraType('screen');
      cameraTypeRef.current = 'screen';
      await startCaptureInternal('screen', false);
    },
    [setMatchContext, startCaptureInternal]
  );

  const stopScreenSharing = useCallback(async () => {
    await stopCameraSharing('stopped', true);
    showToast('Screen sharing stopped.');
  }, [showToast, stopCameraSharing]);

  const uploadManualRecording = useCallback(
    async (file: File) => {
      const user = fbUserRef.current;
      const prof = profileRef.current;
      if (!user || !prof) return;

      setErrorMsg(null);
      setLastRecordingError(null);
      setUploadingManualRecording(true);
      try {
        const ctx = matchContextRef.current;
        const recId = await uploadManualScreenRecording({
          fbUser: user,
          file,
          username: prof.username || prof.ign || prof.name || 'Player',
          userEmail: prof.email || user.email || `${user.uid}@player.agbattle`,
          matchId: ctx.matchId,
          matchTitle: ctx.matchTitle,
          roomId: ctx.roomId,
          onStatusChange: (status, note) => {
            setRecordingStatus(status);
            if (note && (status === 'Failed' || status === 'Stopped')) {
              setLastRecordingError(note);
            } else if (status === 'Saved' || status === 'Uploading') {
              setLastRecordingError(null);
            }
          },
        });
        setActiveRecordingId(recId);
        showToast('Match screen recording uploaded securely for Admin verification.');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Screen recording upload failed.';
        setLastRecordingError(msg);
        setRecordingStatus('Failed');
        showToast(msg);
      } finally {
        setUploadingManualRecording(false);
      }
    },
    [showToast]
  );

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
            sharingStatus,
            cameraType: nextType,
          });
        }
        return;
      }

      if (nextType !== 'screen' && recorderRef.current) {
        await finalizeActiveRecorder('stopped');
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
        if (nextType === 'screen' && user && prof) {
          await beginRecordingIfScreen(nextStream, user, prof).catch(() => {});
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
            ? 'Switched to Fair-Play Screen Share & Recording.'
            : `Switched to ${nextType === 'front' ? 'Front' : 'Back'} camera.`
        );
      } catch (err) {
        setCameraType(previousType);
        setErrorMsg(err instanceof Error ? err.message : 'Failed to switch sharing source.');
      } finally {
        setBusy(false);
      }
    },
    [beginRecordingIfScreen, finalizeActiveRecorder, sharingStatus, showToast, stopCameraSharing]
  );

  return {
    supported,
    screenSupported,
    displayCaptureBlocked,
    isEmbedded,
    isAndroid,
    permissionState,
    sharingEnabled,
    sharingStatus,
    cameraType,
    streaming,
    busy,
    uploadingManualRecording,
    errorMsg,
    localStream,
    lastConnectedAtMs,
    recordingStatus,
    recordingDurationSec,
    activeRecordingId,
    lastRecordingError,
    selectedMatchId,
    selectedMatchTitle,
    selectedRoomId,
    setMatchContext,
    enableCameraSharing,
    startCameraPreview,
    startScreenSharing,
    stopScreenSharing,
    uploadManualRecording,
    stopCameraSharing: (reason = 'stopped') => stopCameraSharing(reason),
    switchCameraType,
    refreshPermissionState,
    clearError: () => {
      setErrorMsg(null);
      setLastRecordingError(null);
    },
  };
}
