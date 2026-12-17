import { User } from 'firebase/auth';
import { useCallback, useEffect, useRef, useState } from 'react';
import { recordUserActivity, updateCameraSessionState } from '../services/agBattleService';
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
  createScreenRecordingId,
  recoverPendingScreenRecordings,
  ScreenRecorderController,
  uploadManualScreenRecording,
  upsertRecordingMetadata,
} from '../services/screenRecordingService';
import {
  CameraFacingType,
  CameraSharingStatus,
  MonitoringRecordingType,
  ScreenRecordingStatus,
  UserProfile,
} from '../types/ag';
import {
  addNativeScreenStopListener,
  isNativeAndroidScreenCaptureAvailable,
  NativeScreenRecordingStopResult,
  startNativeAndroidScreenRecording,
  stopNativeAndroidScreenRecording,
  uploadNativeAndroidRecordingChunked,
} from '../utils/nativeScreenCapture';

export interface PlayerCameraController {
  supported: boolean;
  screenSupported: boolean;
  nativeScreenSupported: boolean;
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
  activeRecordingType: MonitoringRecordingType | null;
  uploadProgressPct: number;
  uploadChunksInfo: { uploaded: number; total: number } | null;
  recordCameraSession: boolean;
  setRecordCameraSession: (enabled: boolean) => void;
  includeAudio: boolean;
  setIncludeAudio: (enabled: boolean) => void;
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
  stopCameraSharing: (
    reason?: 'stopped' | 'permission_denied' | 'offline' | 'disconnected'
  ) => Promise<void>;
  switchCameraType: (nextType: CameraFacingType) => Promise<void>;
  refreshPermissionState: () => Promise<void>;
  clearError: () => void;
}

interface NativeScreenSessionMeta {
  recordingId: string;
  startedAtMs: number;
  username: string;
  userEmail: string;
  matchId: string;
  matchTitle: string;
  roomId: string;
}

export function usePlayerCameraSharing(
  fbUser: User | null,
  profile: UserProfile | null,
  showToast: (msg: string) => void
): PlayerCameraController {
  const [supported, setSupported] = useState(() => isCameraHardwareSupported());
  const [nativeScreenSupported, setNativeScreenSupported] = useState(() =>
    isNativeAndroidScreenCaptureAvailable()
  );
  const [screenSupported, setScreenSupported] = useState(() => isScreenShareSupported());
  const [isEmbedded, setIsEmbedded] = useState(() => isEmbeddedIframe());
  const [isAndroid] = useState(() => isAndroidDevice());
  const [displayCaptureBlocked, setDisplayCaptureBlocked] = useState(
    () =>
      !isNativeAndroidScreenCaptureAvailable() &&
      isEmbeddedIframe() &&
      !isDisplayCapturePolicyAllowed()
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
  const [activeRecordingType, setActiveRecordingType] = useState<MonitoringRecordingType | null>(null);
  const [uploadProgressPct, setUploadProgressPct] = useState(0);
  const [uploadChunksInfo, setUploadChunksInfo] = useState<{ uploaded: number; total: number } | null>(
    null
  );
  const [recordCameraSession, setRecordCameraSession] = useState(true);
  const [includeAudio, setIncludeAudio] = useState(true);
  const [lastRecordingError, setLastRecordingError] = useState<string | null>(null);
  const [selectedMatchId, setSelectedMatchId] = useState('');
  const [selectedMatchTitle, setSelectedMatchTitle] = useState('');
  const [selectedRoomId, setSelectedRoomId] = useState('');

  const streamRef = useRef<MediaStream | null>(null);
  const publisherRef = useRef<CameraPublisherClient | null>(null);
  const recorderRef = useRef<ScreenRecorderController | null>(null);
  const nativeSessionRef = useRef<NativeScreenSessionMeta | null>(null);
  const finalizingNativeRef = useRef(false);
  const durationTimerRef = useRef<number | null>(null);
  const fbUserRef = useRef(fbUser);
  const profileRef = useRef(profile);
  const cameraTypeRef = useRef(cameraType);
  const sharingEnabledRef = useRef(sharingEnabled);
  const streamingRef = useRef(streaming);
  const recordCameraRef = useRef(recordCameraSession);
  const includeAudioRef = useRef(includeAudio);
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
  recordCameraRef.current = recordCameraSession;
  includeAudioRef.current = includeAudio;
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
    const nextNativeScreen = isNativeAndroidScreenCaptureAvailable();
    const nextEmbedded = isEmbeddedIframe();
    setSupported(isCameraHardwareSupported());
    setNativeScreenSupported(nextNativeScreen);
    setScreenSupported(isScreenShareSupported());
    setIsEmbedded(nextEmbedded);
    setDisplayCaptureBlocked(
      !nextNativeScreen && nextEmbedded && !isDisplayCapturePolicyAllowed()
    );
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

  const persistFinalizedNativeRecording = useCallback(
    async (
      meta: NativeScreenSessionMeta,
      stopResult: NativeScreenRecordingStopResult
    ): Promise<void> => {
      const user = fbUserRef.current;
      const endedAtMs = Date.now();
      const durationSec = Math.max(1, Math.round((endedAtMs - meta.startedAtMs) / 1000));

      if (!stopResult.sizeBytes || stopResult.sizeBytes <= 0) {
        setRecordingStatus('Stopped');
        setLastRecordingError('Stopped before gameplay frames were captured.');
        await upsertRecordingMetadata(
          meta.recordingId,
          {
            endedAtMs,
            durationSec,
            status: 'Stopped',
            sizeBytes: 0,
            errorNote: 'Stopped before gameplay frames were captured.',
          },
          false
        );
        return;
      }

      if (!user) {
        setRecordingStatus('Failed');
        setLastRecordingError('Session signed out before upload completed.');
        return;
      }

      setRecordingStatus('Uploading');
      setUploadProgressPct(0);
      setUploadChunksInfo({ uploaded: 0, total: stopResult.totalChunks || 1 });

      await upsertRecordingMetadata(
        meta.recordingId,
        {
          endedAtMs,
          durationSec,
          status: 'Uploading',
          mimeType: stopResult.mimeType || 'video/mp4',
          sizeBytes: stopResult.sizeBytes,
          chunksTotal: stopResult.totalChunks || 1,
          chunksUploaded: 0,
        },
        false
      );

      try {
        const uploaded = await uploadNativeAndroidRecordingChunked({
          fbUser: user,
          recordingId: meta.recordingId,
          sizeBytes: stopResult.sizeBytes,
          mimeType: stopResult.mimeType || 'video/mp4',
          chunkSizeBytes: stopResult.chunkSizeBytes || 1024 * 1024,
          onProgress: (pct, uploadedCount, total) => {
            setUploadProgressPct(pct);
            setUploadChunksInfo({ uploaded: uploadedCount, total });
            if (uploadedCount % 2 === 0 || uploadedCount === total) {
              void upsertRecordingMetadata(
                meta.recordingId,
                { chunksTotal: total, chunksUploaded: uploadedCount },
                false
              );
            }
          },
        });

        await upsertRecordingMetadata(
          meta.recordingId,
          {
            endedAtMs,
            durationSec,
            status: 'Saved',
            storageProvider: uploaded.storageProvider,
            storagePath: uploaded.storagePath.slice(0, 300),
            mimeType: stopResult.mimeType || 'video/mp4',
            sizeBytes: stopResult.sizeBytes,
            chunksTotal: uploaded.totalChunks,
            chunksUploaded: uploaded.totalChunks,
            errorNote: '',
          },
          false
        );
        setRecordingStatus('Saved');
        setLastRecordingError(null);
        showToast('Android gameplay screen recording saved securely.');

        void recordUserActivity({
          userId: user.uid,
          username: meta.username,
          email: meta.userEmail,
          eventType: 'screen_recording_saved',
          title: 'Android Gameplay Screen Recording Saved',
          details: `${durationSec}s · ${Math.max(1, Math.round(stopResult.sizeBytes / 1024))} KB${
            meta.matchTitle ? ` · ${meta.matchTitle}` : ''
          }`,
        });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Android recording upload failed.';
        setRecordingStatus('Failed');
        setLastRecordingError(errMsg);
        await upsertRecordingMetadata(
          meta.recordingId,
          {
            endedAtMs,
            durationSec,
            status: 'Failed',
            sizeBytes: stopResult.sizeBytes,
            errorNote: errMsg.slice(0, 240),
          },
          false
        );
        showToast(errMsg);
      } finally {
        setUploadProgressPct(0);
        setUploadChunksInfo(null);
      }
    },
    [showToast]
  );

  const finalizeNativeScreenSession = useCallback(
    async (preStopResult?: NativeScreenRecordingStopResult) => {
      if (finalizingNativeRef.current) return;
      const meta = nativeSessionRef.current;
      if (!meta) return;
      finalizingNativeRef.current = true;
      nativeSessionRef.current = null;
      clearDurationTimer();

      try {
        const stopRes = preStopResult || (await stopNativeAndroidScreenRecording());
        await persistFinalizedNativeRecording(meta, stopRes);
      } finally {
        setActiveRecordingId(null);
        setActiveRecordingType(null);
        setRecordingDurationSec(0);
        finalizingNativeRef.current = false;
      }
    },
    [clearDurationTimer, persistFinalizedNativeRecording]
  );

  const finalizeActiveRecorder = useCallback(
    async (reason: 'stopped' | 'offline' | 'disconnected' = 'stopped') => {
      clearDurationTimer();
      if (nativeSessionRef.current) {
        await finalizeNativeScreenSession();
      }
      const rec = recorderRef.current;
      if (!rec) return;
      recorderRef.current = null;
      await rec.stopAndPersist(reason);
      setActiveRecordingId(null);
      setActiveRecordingType(null);
      setRecordingDurationSec(0);
      setUploadProgressPct(0);
      setUploadChunksInfo(null);
    },
    [clearDurationTimer, finalizeNativeScreenSession]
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

      // Finalize screen or camera recording BEFORE releasing tracks so buffers flush cleanly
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

  // Listen for OS-level stop from Android notification bar or system Screen Cast revocation
  useEffect(() => {
    if (!nativeScreenSupported) return;
    let disposed = false;
    let handleRef: { remove: () => Promise<void> } | null = null;

    void addNativeScreenStopListener((event) => {
      if (disposed || !nativeSessionRef.current) return;
      streamingRef.current = false;
      setStreaming(false);
      setSharingStatus('Sharing Stopped');
      showToast('Screen recording stopped from Android bar. Uploading footage...');
      void finalizeNativeScreenSession(event).then(() => {
        const uid = fbUserRef.current?.uid || profileRef.current?.uid;
        if (uid) {
          void updateCameraSessionState(uid, profileRef.current, {
            active: false,
            sharingEnabled: sharingEnabledRef.current,
            sharingStatus: 'Sharing Stopped',
            cameraType: 'screen',
            lastConnectedAtMs: Date.now(),
          });
        }
      });
    }).then((h) => {
      if (disposed) {
        void h?.remove();
      } else {
        handleRef = h;
      }
    });

    return () => {
      disposed = true;
      void handleRef?.remove();
    };
  }, [finalizeNativeScreenSession, nativeScreenSupported, showToast]);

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
      void recoverPendingScreenRecordings(
        fbUserRef.current,
        recorderRef.current?.recordingId || null
      );
    }
  }, [profile?.uid, refreshPermissionState]);

  // Stop sharing immediately on logout or auth clear (never keep recording in background)
  useEffect(() => {
    if (!fbUser) {
      void stopCameraSharing('stopped', false);
    }
  }, [fbUser, stopCameraSharing]);

  // Stop sharing cleanly on offline/pagehide; auto-resume pending chunked uploads when back online
  useEffect(() => {
    const handleOffline = () => {
      if (streamingRef.current) {
        void stopCameraSharing('offline');
        showToast('Device went offline. Recording stopped and buffered locally for auto-resume.');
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
            showToast(`Resumed and saved ${count} pending recording(s) to cloud storage.`);
          }
        });
      }
    };

    const handlePageHide = () => {
      if (nativeSessionRef.current) {
        // Keep native Android foreground service running only if user is switching into the game!
        return;
      }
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
      if (nativeSessionRef.current) {
        void stopNativeAndroidScreenRecording();
        nativeSessionRef.current = null;
      }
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
        showToast('Camera permission granted. Tap Start Camera Sharing when ready.');
      } finally {
        setBusy(false);
      }
    },
    [showToast, stopCameraSharing]
  );

  const beginRecordingForStream = useCallback(
    async (
      stream: MediaStream,
      user: User,
      prof: UserProfile,
      recType: MonitoringRecordingType
    ) => {
      setLastRecordingError(null);
      setUploadProgressPct(0);
      setUploadChunksInfo(null);
      const ctx = matchContextRef.current;
      const recorder = new ScreenRecorderController({
        fbUser: user,
        stream,
        username: prof.username || prof.ign || prof.name || 'Player',
        userEmail: prof.email || user.email || `${user.uid}@player.agbattle`,
        recordingType: recType,
        captureSource: recType === 'screen' ? 'web_display' : 'web_camera',
        includeAudio: includeAudioRef.current,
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
        onUploadProgress: (pct, uploaded, total) => {
          setUploadProgressPct(pct);
          setUploadChunksInfo({ uploaded, total });
        },
      });
      await recorder.start(stream);
      recorderRef.current = recorder;
      setActiveRecordingId(recorder.recordingId);
      setActiveRecordingType(recType);
      setRecordingStatus('Recording');
      setRecordingDurationSec(0);
      clearDurationTimer();
      durationTimerRef.current = window.setInterval(() => {
        setRecordingDurationSec((prev) => prev + 1);
      }, 1000);
    },
    [clearDurationTimer]
  );

  const startNativeAndroidScreenSession = useCallback(
    async (user: User, prof: UserProfile) => {
      const ctx = matchContextRef.current;
      const recordingId = createScreenRecordingId(user.uid);
      const username = (prof.username || prof.ign || prof.name || 'Player').trim().slice(0, 60);
      const userEmail = (prof.email || user.email || `${user.uid}@player.agbattle`)
        .trim()
        .slice(0, 120);

      const started = await startNativeAndroidScreenRecording(recordingId, includeAudioRef.current);
      const startedAtMs = started.startedAtMs || Date.now();

      nativeSessionRef.current = {
        recordingId,
        startedAtMs,
        username,
        userEmail,
        matchId: ctx.matchId,
        matchTitle: ctx.matchTitle,
        roomId: ctx.roomId,
      };

      await upsertRecordingMetadata(
        recordingId,
        {
          userId: user.uid,
          username,
          userEmail,
          recordingType: 'screen',
          captureSource: 'android_mediaprojection',
          ...(ctx.matchId ? { matchId: ctx.matchId } : {}),
          ...(ctx.matchTitle ? { matchTitle: ctx.matchTitle } : {}),
          ...(ctx.roomId ? { roomId: ctx.roomId } : {}),
          startedAtMs,
          durationSec: 0,
          status: 'Recording',
          mimeType: started.mimeType || 'video/mp4',
          sizeBytes: 0,
        },
        true
      );

      streamingRef.current = true;
      setCameraType('screen');
      setSharingEnabled(true);
      setStreaming(true);
      setSharingStatus('Sharing Active');
      setLastConnectedAtMs(startedAtMs);
      setActiveRecordingId(recordingId);
      setActiveRecordingType('screen');
      setRecordingStatus('Recording');
      setRecordingDurationSec(0);
      clearDurationTimer();
      durationTimerRef.current = window.setInterval(() => {
        setRecordingDurationSec((prev) => prev + 1);
      }, 1000);

      await updateCameraSessionState(user.uid, prof, {
        active: true,
        consentGranted: true,
        sharingEnabled: true,
        sharingStatus: 'Sharing Active',
        cameraType: 'screen',
        lastConnectedAtMs: startedAtMs,
      });

      void recordUserActivity({
        userId: user.uid,
        username,
        email: userEmail,
        eventType: 'screen_share_started',
        title: 'Android Gameplay Screen Recording Started',
        details: `${ctx.matchTitle ? `Match: ${ctx.matchTitle}` : 'Fair-Play Verification'}${
          ctx.roomId ? ` · Room ${ctx.roomId}` : ''
        }`,
      });

      showToast('Android gameplay screen recording active. Switch to your game & stop when done.');
    },
    [clearDurationTimer, showToast]
  );

  const startCaptureInternal = useCallback(
    async (activeType: CameraFacingType, requirePreEnable: boolean) => {
      const user = fbUserRef.current;
      const prof = profileRef.current;
      if (!user || !prof) return;
      if (requirePreEnable && !sharingEnabledRef.current) {
        setErrorMsg('Please turn on "Optional Camera Sharing Opt-In" first.');
        return;
      }
      if (activeType === 'screen' && !screenSupported) {
        const msg =
          'Live screen capture is unavailable in this browser. Install the AG BATTLE Android APK or upload a recorded clip below.';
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
        if (streamingRef.current) {
          await stopCameraSharing('stopped', true);
        }

        // Native Android APK MediaProjection path for real full-device gameplay capture
        if (activeType === 'screen' && nativeScreenSupported) {
          await startNativeAndroidScreenSession(user, prof);
          return;
        }

        const stream =
          activeType === 'screen'
            ? await openScreenShareStream(includeAudioRef.current)
            : await openCameraLocalStream(activeType, recordCameraRef.current && includeAudioRef.current);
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
                : 'Camera session ended. Saving recording...'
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

        const shouldRecord = activeType === 'screen' || recordCameraRef.current;
        if (shouldRecord) {
          const recType: MonitoringRecordingType =
            activeType === 'screen'
              ? 'screen'
              : activeType === 'back'
              ? 'back_camera'
              : 'front_camera';
          try {
            await beginRecordingForStream(stream, user, prof, recType);
          } catch (recErr) {
            const recMsg =
              recErr instanceof Error ? recErr.message : 'Recording failed to start.';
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
            ? 'Gameplay screen sharing & secure recording active.'
            : shouldRecord
            ? `${activeType === 'back' ? 'Back' : 'Front'} camera live preview & recording active.`
            : `${activeType === 'back' ? 'Back' : 'Front'} camera live preview active for admins.`
        );
      } catch (err) {
        await finalizeActiveRecorder('stopped');
        releaseLocalTracks();
        if (publisherRef.current) {
          publisherRef.current.stop('stopped');
          publisherRef.current = null;
        }
        const errMsg = err instanceof Error ? err.message : '';
        const isPolicyBlocked =
          activeType === 'screen' && !nativeScreenSupported && isDisplayCapturePolicyBlockedError(err);
        const isDenied =
          !isPolicyBlocked &&
          ((err instanceof Error &&
            (err.name === 'NotAllowedError' ||
              err.name === 'PermissionDeniedError' ||
              err.name === 'SecurityError')) ||
            errMsg.toLowerCase().includes('denied') ||
            errMsg.toLowerCase().includes('canceled'));

        if (isPolicyBlocked) {
          setDisplayCaptureBlocked(true);
          setSharingStatus('Sharing Stopped');
          setRecordingStatus('Stopped');
          setErrorMsg(
            'Screen sharing is blocked inside an embedded preview frame. Open AG BATTLE in a standalone tab, then tap Start Screen Sharing.'
          );
        } else if (isDenied) {
          if (activeType === 'screen') {
            setSharingStatus('Permission Denied');
            setRecordingStatus('Stopped');
            setErrorMsg('Screen capture permission was canceled or denied.');
          } else {
            setPermissionState('denied');
            setSharingEnabled(false);
            setSharingStatus('Permission Denied');
            setErrorMsg(
              'Camera permission (android.permission.CAMERA) was denied. Grant camera permission in device settings.'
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
          setErrorMsg(errMsg || 'Unable to start sharing session.');
        }
      } finally {
        setBusy(false);
      }
    },
    [
      beginRecordingForStream,
      finalizeActiveRecorder,
      nativeScreenSupported,
      releaseLocalTracks,
      screenSupported,
      showToast,
      startNativeAndroidScreenSession,
      stopCameraSharing,
    ]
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
    showToast('Screen recording stopped.');
  }, [showToast, stopCameraSharing]);

  const uploadManualRecording = useCallback(
    async (file: File) => {
      const user = fbUserRef.current;
      const prof = profileRef.current;
      if (!user || !prof) return;

      setErrorMsg(null);
      setLastRecordingError(null);
      setUploadProgressPct(0);
      setUploadChunksInfo(null);
      setUploadingManualRecording(true);
      try {
        const ctx = matchContextRef.current;
        const recId = await uploadManualScreenRecording({
          fbUser: user,
          file,
          username: prof.username || prof.ign || prof.name || 'Player',
          userEmail: prof.email || user.email || `${user.uid}@player.agbattle`,
          recordingType: 'screen',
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
          onUploadProgress: (pct, uploaded, total) => {
            setUploadProgressPct(pct);
            setUploadChunksInfo({ uploaded, total });
          },
        });
        setActiveRecordingId(recId);
        showToast('Match recording uploaded securely to User Monitoring Storage.');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Recording upload failed.';
        setLastRecordingError(msg);
        setRecordingStatus('Failed');
        showToast(msg);
      } finally {
        setUploadingManualRecording(false);
        setUploadProgressPct(0);
        setUploadChunksInfo(null);
      }
    },
    [showToast]
  );

  const switchCameraType = useCallback(
    async (nextType: CameraFacingType) => {
      if (nextType === cameraTypeRef.current) return;
      setErrorMsg(null);
      const previousType = cameraTypeRef.current;
      setCameraType(nextType);
      cameraTypeRef.current = nextType;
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

      // If switching to or from native Android MediaProjection screen capture, restart cleanly
      if (nativeScreenSupported && (nextType === 'screen' || previousType === 'screen')) {
        await startCaptureInternal(nextType, false);
        return;
      }

      // Finalize current recording clip before switching lens/source so each feed is properly labeled
      if (recorderRef.current) {
        await finalizeActiveRecorder('stopped');
      }

      setBusy(true);
      try {
        const nextStream =
          nextType === 'screen'
            ? await openScreenShareStream(includeAudioRef.current)
            : await openCameraLocalStream(nextType, recordCameraRef.current && includeAudioRef.current);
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

        const shouldRecord = nextType === 'screen' || recordCameraRef.current;
        if (shouldRecord && user && prof) {
          const recType: MonitoringRecordingType =
            nextType === 'screen'
              ? 'screen'
              : nextType === 'back'
              ? 'back_camera'
              : 'front_camera';
          await beginRecordingForStream(nextStream, user, prof, recType).catch(() => {});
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
            ? 'Switched to Gameplay Screen Share & Recording.'
            : `Switched to ${nextType === 'front' ? 'Front' : 'Back'} camera${
                shouldRecord ? ' (Recording Active)' : ''
              }.`
        );
      } catch (err) {
        setCameraType(previousType);
        cameraTypeRef.current = previousType;
        setErrorMsg(err instanceof Error ? err.message : 'Failed to switch sharing source.');
      } finally {
        setBusy(false);
      }
    },
    [
      beginRecordingForStream,
      finalizeActiveRecorder,
      nativeScreenSupported,
      sharingStatus,
      showToast,
      startCaptureInternal,
      stopCameraSharing,
    ]
  );

  return {
    supported,
    screenSupported,
    nativeScreenSupported,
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
    activeRecordingType,
    uploadProgressPct,
    uploadChunksInfo,
    recordCameraSession,
    setRecordCameraSession,
    includeAudio,
    setIncludeAudio,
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
