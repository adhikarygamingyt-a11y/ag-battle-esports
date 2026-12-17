import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, db } from '../firebase';
import { CameraFacingType, CameraSharingStatus } from '../types/ag';
import { isNativeAndroidScreenCaptureAvailable } from '../utils/nativeScreenCapture';

export interface CameraSessionSummary {
  uid: string;
  username: string;
  cameraType: CameraFacingType;
  sharingStatus: CameraSharingStatus;
  connectionStatus: 'Connected' | 'Disconnected';
  active: boolean;
  startedAtMs: number;
  lastConnectedAtMs: number;
}

export type BrowserCameraPermissionState =
  | 'granted'
  | 'prompt'
  | 'denied'
  | 'unsupported'
  | 'unknown';

interface AndroidCameraBridge {
  requestCameraPermission?: () => boolean | Promise<boolean> | void;
  hasCameraPermission?: () => boolean;
  requestScreenCapture?: () => boolean | Promise<boolean> | void;
  openExternalUrl?: (url: string) => void;
}

declare global {
  interface Window {
    Android?: AndroidCameraBridge;
    AndroidBridge?: AndroidCameraBridge;
    AGBattleAndroid?: AndroidCameraBridge;
  }
}

export const CAMERA_RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

type TokenGetter = (forceRefresh?: boolean) => Promise<string>;

interface FirestoreSignalSessionDoc {
  uid: string;
  username: string;
  cameraType: CameraFacingType;
  sharingStatus: CameraSharingStatus;
  active: boolean;
  sessionId: string;
  updatedAtMs: number;
}

interface FirestoreRtcDesc {
  type: RTCSdpType;
  sdp: string;
}

interface FirestoreIceCandidate {
  candidate?: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
}

interface FirestorePeerDoc {
  viewerId: string;
  adminUid: string;
  targetUid: string;
  sessionId?: string;
  watchRequested: boolean;
  offer?: FirestoreRtcDesc;
  answer?: FirestoreRtcDesc;
  pubIce?: FirestoreIceCandidate[];
  viewIce?: FirestoreIceCandidate[];
  updatedAtMs: number;
}

function sanitizeRtcDesc(sdp: RTCSessionDescription | RTCSessionDescriptionInit | null | undefined): FirestoreRtcDesc | null {
  if (!sdp || typeof sdp.type !== 'string' || typeof sdp.sdp !== 'string' || !sdp.sdp) {
    return null;
  }
  return {
    type: sdp.type.slice(0, 32) as RTCSdpType,
    sdp: sdp.sdp.slice(0, 16384),
  };
}

function sanitizeIceCandidate(cand: RTCIceCandidateInit): FirestoreIceCandidate {
  const out: FirestoreIceCandidate = {};
  if (typeof cand.candidate === 'string') out.candidate = cand.candidate;
  if (typeof cand.sdpMid === 'string' || cand.sdpMid === null) out.sdpMid = cand.sdpMid;
  if (typeof cand.sdpMLineIndex === 'number' || cand.sdpMLineIndex === null) {
    out.sdpMLineIndex = cand.sdpMLineIndex;
  }
  if (typeof cand.usernameFragment === 'string' || cand.usernameFragment === null) {
    out.usernameFragment = cand.usernameFragment;
  }
  return out;
}

function toSafeSignalId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120) || 'peer';
}

function getCameraWsUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/api/camera/ws`;
}

export function isAndroidDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android/i.test(navigator.userAgent || '');
}

export function isAndroidWebView(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /; wv\)/i.test(ua) || (/Android/i.test(ua) && /Version\/[0-9.]+\s+Chrome\//i.test(ua));
}

function getAndroidBridge(): AndroidCameraBridge | null {
  if (typeof window === 'undefined') return null;
  return window.AGBattleAndroid || window.AndroidBridge || window.Android || null;
}

export function isCameraHardwareSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function')
  );
}

export async function queryCameraPermissionState(): Promise<BrowserCameraPermissionState> {
  const bridge = getAndroidBridge();
  try {
    if (bridge?.hasCameraPermission && bridge.hasCameraPermission()) {
      return 'granted';
    }
  } catch {
    // Ignore native bridge exceptions
  }

  if (!isCameraHardwareSupported()) {
    return 'unsupported';
  }

  try {
    if (navigator.permissions && typeof navigator.permissions.query === 'function') {
      const status = await navigator.permissions.query({
        name: 'camera' as PermissionName,
      });
      if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
        return status.state;
      }
    }
  } catch {
    // Some WebViews/Safari do not support permissions.query({ name: 'camera' })
  }
  return 'unknown';
}

/**
 * Requests Android / Browser camera permission without leaving any camera stream running.
 * Immediately stops all hardware tracks after permission check so streaming never auto-starts.
 */
export async function requestCameraPermissionOnly(): Promise<{
  granted: boolean;
  denied: boolean;
  message?: string;
}> {
  const bridge = getAndroidBridge();
  if (bridge?.requestCameraPermission) {
    try {
      const bridgeRes = await Promise.resolve(bridge.requestCameraPermission());
      if (bridgeRes === false) {
        return {
          granted: false,
          denied: true,
          message:
            'Android camera permission (android.permission.CAMERA) was denied. Allow camera access in App Settings to enable sharing.',
        };
      }
    } catch {
      // Fall through to WebView getUserMedia permission prompt
    }
  }

  if (!isCameraHardwareSupported()) {
    return {
      granted: false,
      denied: false,
      message: 'Camera access is not available in this browser or device.',
    };
  }

  try {
    const probeStream = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: false,
    });
    probeStream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // Ignore stop errors
      }
    });
    return { granted: true, denied: false };
  } catch (err) {
    const isDenied =
      err instanceof Error &&
      (err.name === 'NotAllowedError' ||
        err.name === 'PermissionDeniedError' ||
        err.name === 'SecurityError');
    return {
      granted: false,
      denied: isDenied,
      message: isDenied
        ? 'Camera permission was denied. Enable camera access (android.permission.CAMERA) in device or browser settings.'
        : err instanceof Error
        ? err.message
        : 'Unable to access device camera.',
    };
  }
}

export function isEmbeddedIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function isDisplayCapturePolicyAllowed(): boolean {
  if (typeof document === 'undefined') return true;
  const docWithPolicy = document as Document & {
    permissionsPolicy?: { allowsFeature?: (feature: string) => boolean };
    featurePolicy?: { allowsFeature?: (feature: string) => boolean };
  };
  try {
    const policy = docWithPolicy.permissionsPolicy || docWithPolicy.featurePolicy;
    if (policy && typeof policy.allowsFeature === 'function') {
      return Boolean(policy.allowsFeature('display-capture'));
    }
  } catch {
    // Fallback to true when Permissions-Policy inspection is unsupported
  }
  return true;
}

export function isDisplayCapturePolicyBlockedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err || '').toLowerCase();
  if (
    msg.includes('permissions policy') ||
    msg.includes('feature policy') ||
    msg.includes('display-capture') ||
    msg.includes('disallowed by')
  ) {
    return true;
  }
  if (
    err instanceof Error &&
    (err.name === 'NotAllowedError' || err.name === 'SecurityError') &&
    isEmbeddedIframe() &&
    !isDisplayCapturePolicyAllowed()
  ) {
    return true;
  }
  return false;
}

export function isScreenShareSupported(): boolean {
  if (isNativeAndroidScreenCaptureAvailable()) {
    return true;
  }
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function')
  );
}

export async function openScreenShareStream(includeAudio = true): Promise<MediaStream> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getDisplayMedia !== 'function'
  ) {
    throw new Error('Browser display capture is unavailable on this browser.');
  }
  if (isEmbeddedIframe() && !isDisplayCapturePolicyAllowed()) {
    throw new Error(
      'Screen sharing is blocked inside an embedded preview frame (Permissions-Policy: display-capture). Open this app in a standalone browser tab to share your screen.'
    );
  }
  if (includeAudio) {
    try {
      return await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 24, max: 30 },
        },
        audio: true,
      });
    } catch (err) {
      if (isDisplayCapturePolicyBlockedError(err)) {
        throw err;
      }
      if (
        err instanceof Error &&
        (err.name === 'NotAllowedError' ||
          err.name === 'PermissionDeniedError' ||
          err.name === 'AbortError')
      ) {
        throw err;
      }
      // Fallback cleanly to video-only display capture if system/tab audio isn't supported
    }
  }
  return navigator.mediaDevices.getDisplayMedia({
    video: {
      frameRate: { ideal: 24, max: 30 },
    },
    audio: false,
  });
}

export async function openCameraLocalStream(
  cameraType: CameraFacingType,
  includeAudio = false
): Promise<MediaStream> {
  if (cameraType === 'screen') {
    return openScreenShareStream(includeAudio);
  }
  if (!isCameraHardwareSupported()) {
    throw new Error('Camera hardware API is unavailable on this device.');
  }
  const preferredFacing = cameraType === 'back' ? 'environment' : 'user';
  const tryOpen = async (audio: boolean): Promise<MediaStream> => {
    try {
      return await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: preferredFacing },
          width: { ideal: 1280, max: 1280 },
          height: { ideal: 720, max: 720 },
          frameRate: { ideal: 24, max: 30 },
        },
        audio,
      });
    } catch (firstErr) {
      if (
        firstErr instanceof Error &&
        (firstErr.name === 'OverconstrainedError' || firstErr.name === 'NotFoundError')
      ) {
        return navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: 640 },
            height: { ideal: 480 },
          },
          audio,
        });
      }
      throw firstErr;
    }
  };

  if (includeAudio) {
    try {
      return await tryOpen(true);
    } catch {
      // Fall back cleanly to video-only camera stream if mic is unavailable/declined
      return tryOpen(false);
    }
  }
  return tryOpen(false);
}

export async function fetchAdminCameraSessions(
  idToken: string
): Promise<{ sessions: CameraSessionSummary[]; serverTimeMs: number }> {
  const res = await fetch('/api/camera/sessions', {
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
    cache: 'no-store',
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error((errBody as { error?: string }).error || 'Failed to load camera sessions');
  }
  return (await res.json()) as { sessions: CameraSessionSummary[]; serverTimeMs: number };
}

export class CameraPublisherClient {
  private ws: WebSocket | null = null;
  private transport: 'ws' | 'http' | 'firestore' | null = null;
  private httpSessionId = '';
  private firestoreSessionId = '';
  private firestoreUid = '';
  private firestorePeersUnsub: (() => void) | null = null;
  private firestorePeerState = new Map<
    string,
    {
      sessionId?: string;
      appliedAnswerSdp?: string;
      viewIceCount: number;
      pubIceList: FirestoreIceCandidate[];
    }
  >();
  private getTokenFn: TokenGetter | null = null;
  private pollAbortController: AbortController | null = null;
  private peerMap = new Map<string, RTCPeerConnection>();
  private pendingIceMap = new Map<string, RTCIceCandidateInit[]>();
  private stream: MediaStream | null = null;
  private username = 'Player';
  private cameraType: CameraFacingType = 'front';
  private disposed = false;
  private pingTimer: number | null = null;
  private onUnexpectedDisconnect?: (reason: string) => void;

  constructor(onUnexpectedDisconnect?: (reason: string) => void) {
    this.onUnexpectedDisconnect = onUnexpectedDisconnect;
  }

  async start(params: {
    getToken: TokenGetter;
    stream: MediaStream;
    username: string;
    cameraType: CameraFacingType;
  }): Promise<void> {
    this.disposed = false;
    this.stream = params.stream;
    this.username = params.username;
    this.cameraType = params.cameraType;
    this.getTokenFn = params.getToken;
    this.transport = null;
    this.httpSessionId = '';
    this.firestoreSessionId = '';

    const token = await params.getToken(false);

    try {
      await this.connectWebSocket(token);
      this.transport = 'ws';
      return;
    } catch (wsErr) {
      if (this.disposed) throw wsErr;
    }

    try {
      await this.connectHttpFallback();
      this.transport = 'http';
      return;
    } catch (httpErr) {
      if (this.disposed) throw httpErr;
    }

    // Resilient Firestore WebRTC signaling fallback when direct WS/HTTP relay is blocked or unavailable
    await this.connectFirestoreFallback();
    this.transport = 'firestore';
  }

  private connectWebSocket(token: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let ws: WebSocket;
      try {
        ws = new WebSocket(getCameraWsUrl());
      } catch (err) {
        reject(err instanceof Error ? err : new Error('WebSocket unavailable'));
        return;
      }

      this.ws = ws;
      let settled = false;

      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            ws.close();
          } catch {
            // Ignore
          }
          if (this.ws === ws) this.ws = null;
          reject(new Error('WebSocket handshake timed out.'));
        }
      }, 3500);

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'auth',
            role: 'publisher',
            token,
          })
        );
      };

      ws.onmessage = (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }
        if (!msg || typeof msg.type !== 'string') return;

        if (msg.type === 'auth:ok') {
          window.clearTimeout(timer);
          if (!settled) {
            settled = true;
            this.sendJson({
              type: 'publisher:start',
              username: this.username,
              cameraType: this.cameraType,
            });
            this.startHeartbeat();
            resolve();
          }
          return;
        }

        this.handleInboundSignal(msg);
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          if (this.ws === ws) this.ws = null;
          reject(new Error('WebSocket signaling unavailable.'));
        }
      };

      ws.onclose = (ev) => {
        window.clearTimeout(timer);
        if (this.ws === ws) this.ws = null;
        if (!settled) {
          settled = true;
          reject(new Error(ev.reason || 'WebSocket signaling closed.'));
          return;
        }
        if (this.transport === 'ws') {
          this.clearHeartbeat();
          this.closeAllPeers();
          if (!this.disposed) {
            this.disposed = true;
            this.onUnexpectedDisconnect?.(ev.reason || 'Stream connection closed');
          }
        }
      };
    });
  }

  private async connectHttpFallback(): Promise<void> {
    if (!this.getTokenFn) {
      throw new Error('Authentication token provider missing.');
    }

    const startWithToken = (t: string) =>
      fetch('/api/camera/http/publisher/start', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${t}`,
        },
        body: JSON.stringify({
          username: this.username,
          cameraType: this.cameraType,
        }),
      });

    let token = await this.getTokenFn(false);
    let res = await startWithToken(token);
    if (res.status === 401) {
      token = await this.getTokenFn(true);
      res = await startWithToken(token);
    }

    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(
        errBody.error ||
          (res.status === 401
            ? 'Authentication expired. Please sign in again to start sharing.'
            : 'Unable to reach HTTP stream relay.')
      );
    }

    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; sessionId?: string };
    if (!data.ok || !data.sessionId) {
      throw new Error('Invalid signaling session response from server.');
    }
    this.httpSessionId = data.sessionId;
    this.transport = 'http';
    void this.runHttpPollLoop();
  }

  private async connectFirestoreFallback(): Promise<void> {
    const uid = auth.currentUser?.uid;
    if (!uid) {
      throw new Error('Sign in required to start live Fair-Play sharing.');
    }
    this.firestoreUid = uid;
    this.firestoreSessionId = `fs_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    this.firestorePeerState.clear();

    const sessionRef = doc(db, 'cameraSignals', uid);
    await setDoc(sessionRef, {
      uid,
      username: (this.username || 'Player').trim().slice(0, 60) || 'Player',
      cameraType: this.cameraType,
      sharingStatus: 'Sharing Active',
      active: true,
      sessionId: this.firestoreSessionId,
      updatedAtMs: Date.now(),
    });

    if (this.firestorePeersUnsub) {
      this.firestorePeersUnsub();
      this.firestorePeersUnsub = null;
    }

    this.firestorePeersUnsub = onSnapshot(
      collection(db, 'cameraSignals', uid, 'peers'),
      (snap) => {
        if (this.disposed || this.transport !== 'firestore') return;
        const presentIds = new Set<string>();
        snap.docs.forEach((d) => {
          const data = d.data() as FirestorePeerDoc;
          const viewerId = d.id;
          presentIds.add(viewerId);

          if (!data.watchRequested) {
            this.closeViewerPeer(viewerId);
            this.firestorePeerState.delete(viewerId);
            return;
          }

          let state = this.firestorePeerState.get(viewerId);
          const peerSessionChanged = Boolean(state && data.sessionId && state.sessionId !== data.sessionId);
          if (!state || peerSessionChanged || !this.peerMap.has(viewerId)) {
            state = {
              sessionId: data.sessionId || this.firestoreSessionId,
              appliedAnswerSdp: undefined,
              viewIceCount: 0,
              pubIceList: [],
            };
            this.firestorePeerState.set(viewerId, state);
            void this.createOfferForViewer(viewerId);
            return;
          }

          if (data.answer?.sdp && state.appliedAnswerSdp !== data.answer.sdp) {
            state.appliedAnswerSdp = data.answer.sdp;
            void this.handleViewerAnswer(viewerId, data.answer);
          }

          const viewIce = Array.isArray(data.viewIce) ? data.viewIce : [];
          while (state.viewIceCount < viewIce.length) {
            const cand = viewIce[state.viewIceCount];
            state.viewIceCount += 1;
            if (cand) {
              void this.handleViewerIce(viewerId, cand);
            }
          }
        });

        Array.from(this.peerMap.keys()).forEach((existingId) => {
          if (!presentIds.has(existingId)) {
            this.closeViewerPeer(existingId);
            this.firestorePeerState.delete(existingId);
          }
        });
      },
      (err) => {
        if (!this.disposed && this.transport === 'firestore') {
          this.disposed = true;
          this.closeAllPeers();
          this.onUnexpectedDisconnect?.(
            err instanceof Error ? err.message : 'Lost connection to live Fair-Play signaling'
          );
        }
      }
    );

    this.startHeartbeat();
  }

  private async runHttpPollLoop(): Promise<void> {
    let consecutiveFailures = 0;
    while (!this.disposed && this.transport === 'http' && this.httpSessionId && this.getTokenFn) {
      const ac = new AbortController();
      this.pollAbortController = ac;
      try {
        const token = await this.getTokenFn(consecutiveFailures > 0);
        const res = await fetch(
          `/api/camera/http/publisher/poll?sessionId=${encodeURIComponent(this.httpSessionId)}`,
          {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${token}`,
            },
            cache: 'no-store',
            signal: ac.signal,
          }
        );

        if (res.status === 409) {
          if (!this.disposed) {
            this.disposed = true;
            this.closeAllPeers();
            this.onUnexpectedDisconnect?.('Stream session replaced or closed');
          }
          return;
        }

        if (!res.ok) {
          consecutiveFailures += 1;
          if (consecutiveFailures >= 4) {
            if (!this.disposed) {
              this.disposed = true;
              this.closeAllPeers();
              this.onUnexpectedDisconnect?.('Stream signaling connection interrupted');
            }
            return;
          }
          await new Promise((r) => setTimeout(r, 1200));
          continue;
        }

        consecutiveFailures = 0;
        const data = (await res.json()) as {
          active?: boolean;
          messages?: Array<Record<string, unknown>>;
        };
        if (Array.isArray(data.messages)) {
          for (const msg of data.messages) {
            this.handleInboundSignal(msg);
          }
        }
      } catch (err) {
        if (this.disposed || (err instanceof Error && err.name === 'AbortError')) {
          return;
        }
        consecutiveFailures += 1;
        if (consecutiveFailures >= 4) {
          if (!this.disposed) {
            this.disposed = true;
            this.closeAllPeers();
            this.onUnexpectedDisconnect?.('Lost connection to Fair-Play signaling server');
          }
          return;
        }
        await new Promise((r) => setTimeout(r, 1200));
      } finally {
        if (this.pollAbortController === ac) {
          this.pollAbortController = null;
        }
      }
    }
  }

  private handleInboundSignal(msg: Record<string, unknown>): void {
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'publisher:viewer_joined' && typeof msg.viewerId === 'string') {
      void this.createOfferForViewer(msg.viewerId);
      return;
    }

    if (msg.type === 'publisher:viewer_left' && typeof msg.viewerId === 'string') {
      this.closeViewerPeer(msg.viewerId);
      return;
    }

    if (
      msg.type === 'signal:answer' &&
      typeof msg.viewerId === 'string' &&
      msg.sdp &&
      typeof msg.sdp === 'object'
    ) {
      void this.handleViewerAnswer(
        msg.viewerId,
        msg.sdp as RTCSessionDescriptionInit
      );
      return;
    }

    if (
      msg.type === 'signal:ice' &&
      typeof msg.viewerId === 'string' &&
      msg.candidate &&
      typeof msg.candidate === 'object'
    ) {
      void this.handleViewerIce(msg.viewerId, msg.candidate as RTCIceCandidateInit);
    }
  }

  async replaceStream(nextStream: MediaStream, cameraType: CameraFacingType): Promise<void> {
    this.stream = nextStream;
    this.cameraType = cameraType;
    const nextVideoTrack = nextStream.getVideoTracks()[0] || null;

    const tasks: Promise<void>[] = [];
    this.peerMap.forEach((pc) => {
      const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video' || !s.track);
      if (videoSender && nextVideoTrack) {
        tasks.push(videoSender.replaceTrack(nextVideoTrack));
      }
    });
    await Promise.allSettled(tasks);

    this.sendJson({
      type: 'publisher:update_type',
      cameraType,
    });
  }

  stop(reason: 'stopped' | 'permission_denied' | 'offline' = 'stopped'): void {
    this.disposed = true;
    this.clearHeartbeat();
    this.sendJson({ type: 'publisher:stop', reason }, true);
    if (this.firestorePeersUnsub) {
      this.firestorePeersUnsub();
      this.firestorePeersUnsub = null;
    }
    this.firestorePeerState.clear();
    if (this.pollAbortController) {
      try {
        this.pollAbortController.abort();
      } catch {
        // Ignore
      }
      this.pollAbortController = null;
    }
    this.closeAllPeers();
    if (this.ws) {
      try {
        this.ws.close(1000, reason);
      } catch {
        // Ignore
      }
      this.ws = null;
    }
    this.transport = null;
    this.httpSessionId = '';
    this.firestoreSessionId = '';
    this.firestoreUid = '';
    this.stream = null;
  }

  private async createOfferForViewer(viewerId: string): Promise<void> {
    if (this.disposed || !this.stream) return;
    this.closeViewerPeer(viewerId);

    const pc = new RTCPeerConnection(CAMERA_RTC_CONFIG);
    this.peerMap.set(viewerId, pc);
    this.pendingIceMap.set(viewerId, []);

    this.stream.getTracks().forEach((track) => {
      if (this.stream) {
        pc.addTrack(track, this.stream);
      }
    });

    pc.onicecandidate = (event) => {
      if (event.candidate && !this.disposed) {
        this.sendJson({
          type: 'signal:ice',
          targetViewerId: viewerId,
          candidate: event.candidate.toJSON(),
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.closeViewerPeer(viewerId);
      }
    };

    try {
      const offer = await pc.createOffer({
        offerToReceiveAudio: false,
        offerToReceiveVideo: false,
      });
      await pc.setLocalDescription(offer);
      this.sendJson({
        type: 'signal:offer',
        targetViewerId: viewerId,
        sdp: pc.localDescription,
      });
    } catch {
      this.closeViewerPeer(viewerId);
    }
  }

  private async handleViewerAnswer(
    viewerId: string,
    sdp: RTCSessionDescriptionInit
  ): Promise<void> {
    const pc = this.peerMap.get(viewerId);
    if (!pc) return;
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      const queued = this.pendingIceMap.get(viewerId) || [];
      this.pendingIceMap.set(viewerId, []);
      for (const cand of queued) {
        await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
      }
    } catch {
      this.closeViewerPeer(viewerId);
    }
  }

  private async handleViewerIce(
    viewerId: string,
    candidate: RTCIceCandidateInit
  ): Promise<void> {
    const pc = this.peerMap.get(viewerId);
    if (!pc) return;
    if (!pc.remoteDescription) {
      const queued = this.pendingIceMap.get(viewerId) || [];
      queued.push(candidate);
      this.pendingIceMap.set(viewerId, queued);
      return;
    }
    await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
  }

  private closeViewerPeer(viewerId: string): void {
    const pc = this.peerMap.get(viewerId);
    if (pc) {
      try {
        pc.close();
      } catch {
        // Ignore
      }
      this.peerMap.delete(viewerId);
    }
    this.pendingIceMap.delete(viewerId);
  }

  private closeAllPeers(): void {
    this.peerMap.forEach((pc) => {
      try {
        pc.close();
      } catch {
        // Ignore
      }
    });
    this.peerMap.clear();
    this.pendingIceMap.clear();
  }

  private startHeartbeat(): void {
    this.clearHeartbeat();
    this.pingTimer = window.setInterval(() => {
      this.sendJson({ type: 'ping' });
    }, 12_000);
  }

  private clearHeartbeat(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private sendJson(payload: Record<string, unknown>, keepalive = false): void {
    if (this.transport === 'firestore') {
      const uid = this.firestoreUid;
      if (!uid) return;
      const msgType = typeof payload.type === 'string' ? payload.type : '';
      const sessionRef = doc(db, 'cameraSignals', uid);

      if (msgType === 'ping') {
        void updateDoc(sessionRef, { updatedAtMs: Date.now() }).catch(() => {});
        return;
      }

      if (msgType === 'publisher:update_type') {
        const nextType: CameraFacingType =
          payload.cameraType === 'screen'
            ? 'screen'
            : payload.cameraType === 'back'
            ? 'back'
            : 'front';
        void updateDoc(sessionRef, {
          cameraType: nextType,
          updatedAtMs: Date.now(),
        }).catch(() => {});
        return;
      }

      if (msgType === 'publisher:stop') {
        const reason = payload.reason;
        const nextStatus: CameraSharingStatus =
          reason === 'permission_denied'
            ? 'Permission Denied'
            : reason === 'offline'
            ? 'Device Offline'
            : 'Sharing Stopped';
        void updateDoc(sessionRef, {
          sharingStatus: nextStatus,
          active: false,
          updatedAtMs: Date.now(),
        }).catch(() => {});
        return;
      }

      const targetViewerId = typeof payload.targetViewerId === 'string' ? payload.targetViewerId : '';
      if (!targetViewerId) return;
      const peerRef = doc(db, 'cameraSignals', uid, 'peers', targetViewerId);

      if (msgType === 'signal:offer') {
        const safeSdp = sanitizeRtcDesc(payload.sdp as RTCSessionDescriptionInit);
        if (!safeSdp) return;
        const pState = this.firestorePeerState.get(targetViewerId) || {
          sessionId: this.firestoreSessionId,
          viewIceCount: 0,
          pubIceList: [],
        };
        pState.pubIceList = [];
        this.firestorePeerState.set(targetViewerId, pState);
        void updateDoc(peerRef, {
          sessionId: this.firestoreSessionId,
          offer: safeSdp,
          pubIce: [],
          updatedAtMs: Date.now(),
        }).catch(() => {});
        return;
      }

      if (msgType === 'signal:ice' && payload.candidate) {
        const pState = this.firestorePeerState.get(targetViewerId);
        if (!pState || pState.pubIceList.length >= 40) return;
        pState.pubIceList.push(sanitizeIceCandidate(payload.candidate as RTCIceCandidateInit));
        const listCopy = [...pState.pubIceList];
        void updateDoc(peerRef, {
          pubIce: listCopy,
          updatedAtMs: Date.now(),
        }).catch(() => {});
        return;
      }
      return;
    }

    if (this.transport === 'http') {
      if (!this.httpSessionId || !this.getTokenFn) return;
      const sid = this.httpSessionId;
      void this.getTokenFn(false)
        .then((token) =>
          fetch('/api/camera/http/publisher/signal', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ ...payload, sessionId: sid }),
            keepalive,
          })
        )
        .catch(() => {});
      return;
    }

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }
}

export type AdminViewerPeerState = 'idle' | 'connecting' | 'connected' | 'disconnected';

interface CameraAdminViewerCallbacks {
  onInitialSessions: (sessions: CameraSessionSummary[]) => void;
  onSessionUpdate: (session: CameraSessionSummary) => void;
  onRemoteStream: (uid: string, stream: MediaStream | null) => void;
  onPeerStateChange: (uid: string, state: AdminViewerPeerState) => void;
  onConnectionError?: (message: string) => void;
}

export class CameraAdminViewerClient {
  private ws: WebSocket | null = null;
  private transport: 'ws' | 'http' | 'firestore' | null = null;
  private httpViewerId = '';
  private getTokenFn: TokenGetter | null = null;
  private pollAbortController: AbortController | null = null;
  private peerMap = new Map<string, RTCPeerConnection>();
  private pendingIceMap = new Map<string, RTCIceCandidateInit[]>();
  private watchedUids = new Set<string>();
  private pingTimer: number | null = null;
  private authed = false;
  private disposed = false;
  private callbacks: CameraAdminViewerCallbacks;

  // Dual-path Firestore signaling bridge state (works as fallback AND cross-transport bridge)
  private firestoreViewerId = '';
  private firestoreSessionsUnsub: (() => void) | null = null;
  private firestoreActiveMap = new Map<string, FirestoreSignalSessionDoc>();
  private firestorePeerUnsubs = new Map<string, () => void>();
  private firestorePeerMeta = new Map<
    string,
    {
      appliedOfferKey?: string;
      pubIceCount: number;
      viewIceList: FirestoreIceCandidate[];
    }
  >();

  constructor(callbacks: CameraAdminViewerCallbacks) {
    this.callbacks = callbacks;
  }

  async connect(getToken: TokenGetter): Promise<void> {
    this.disposed = false;
    this.getTokenFn = getToken;
    this.transport = null;
    this.httpViewerId = '';
    const adminUid = auth.currentUser?.uid || 'admin';
    this.firestoreViewerId = toSafeSignalId(
      `adm_${adminUid}_${Math.random().toString(36).slice(2, 8)}`
    );

    const token = await getToken(false);

    try {
      await this.connectWebSocket(token);
      this.transport = 'ws';
      this.startFirestoreBridge(false);
      return;
    } catch (wsErr) {
      if (this.disposed) throw wsErr;
    }

    try {
      await this.connectHttpFallback();
      this.transport = 'http';
      this.startFirestoreBridge(false);
      return;
    } catch (httpErr) {
      if (this.disposed) throw httpErr;
    }

    try {
      await this.connectFirestoreFallback();
      this.transport = 'firestore';
    } catch (fsErr) {
      const msg =
        fsErr instanceof Error ? fsErr.message : 'Unable to connect to live camera preview server.';
      this.callbacks.onConnectionError?.(msg);
      throw fsErr;
    }
  }

  private async connectFirestoreFallback(): Promise<void> {
    if (!auth.currentUser?.uid) {
      throw new Error('Administrator sign-in required for live camera preview.');
    }
    this.authed = true;
    this.transport = 'firestore';
    this.callbacks.onInitialSessions([]);
    this.startFirestoreBridge(true);
  }

  private startFirestoreBridge(isPrimary: boolean): void {
    if (this.firestoreSessionsUnsub || this.disposed) return;

    this.firestoreSessionsUnsub = onSnapshot(
      collection(db, 'cameraSignals'),
      (snap) => {
        if (this.disposed) return;
        const nextList: CameraSessionSummary[] = [];
        const now = Date.now();
        const presentUids = new Set<string>();

        snap.docs.forEach((d) => {
          const data = d.data() as FirestoreSignalSessionDoc;
          const uid = data.uid || d.id;
          const fresh = Boolean(data.active && now - (data.updatedAtMs || 0) < 60_000);
          presentUids.add(uid);

          if (fresh) {
            this.firestoreActiveMap.set(uid, data);
          } else {
            this.firestoreActiveMap.delete(uid);
          }

          const summary: CameraSessionSummary = {
            uid,
            username: data.username || 'Player',
            cameraType: data.cameraType || 'front',
            sharingStatus: fresh ? data.sharingStatus || 'Sharing Active' : data.sharingStatus || 'Device Offline',
            connectionStatus: fresh ? 'Connected' : 'Disconnected',
            active: fresh,
            startedAtMs: data.updatedAtMs || now,
            lastConnectedAtMs: data.updatedAtMs || now,
          };
          nextList.push(summary);

          if (!isPrimary && fresh) {
            // Surface Firestore fallback publishers seamlessly even when Admin connected via WS/HTTP
            this.callbacks.onSessionUpdate(summary);
          } else if (isPrimary) {
            this.callbacks.onSessionUpdate(summary);
            if (!fresh) {
              this.closePeer(uid);
              this.cleanupFirestorePeer(uid);
            }
          }
        });

        this.firestoreActiveMap.forEach((_val, uid) => {
          if (!presentUids.has(uid)) {
            this.firestoreActiveMap.delete(uid);
            if (isPrimary) {
              this.closePeer(uid);
              this.cleanupFirestorePeer(uid);
            }
          }
        });

        if (isPrimary && nextList.length > 0) {
          this.watchedUids.forEach((uid) => {
            if (this.firestoreActiveMap.get(uid)?.active) {
              this.watchViaFirestore(uid);
            }
          });
        }
      },
      (err) => {
        if (isPrimary && !this.disposed) {
          this.callbacks.onConnectionError?.(
            err instanceof Error ? err.message : 'Live Fair-Play camera listener paused.'
          );
        }
      }
    );
  }

  private watchViaFirestore(uid: string): void {
    const adminUid = auth.currentUser?.uid;
    if (!adminUid || !this.firestoreViewerId || this.disposed) return;

    const fsSession = this.firestoreActiveMap.get(uid);
    const peerRef = doc(db, 'cameraSignals', uid, 'peers', this.firestoreViewerId);
    const sessionId = fsSession?.sessionId || `s_${Date.now()}`;
    const currentMeta = this.firestorePeerMeta.get(uid) || {
      appliedOfferKey: undefined,
      pubIceCount: 0,
      viewIceList: [],
    };
    currentMeta.viewIceList = [];
    this.firestorePeerMeta.set(uid, currentMeta);

    void (async () => {
      try {
        const existingSnap = await getDoc(peerRef);
        if (existingSnap.exists()) {
          await updateDoc(peerRef, {
            sessionId,
            watchRequested: true,
            viewIce: [],
            updatedAtMs: Date.now(),
          });
        } else {
          await setDoc(peerRef, {
            viewerId: this.firestoreViewerId,
            adminUid,
            targetUid: uid,
            sessionId,
            watchRequested: true,
            updatedAtMs: Date.now(),
          });
        }
      } catch {
        // Parent session doc might have closed concurrently
      }
    })();

    if (this.firestorePeerUnsubs.has(uid)) return;

    const unsub = onSnapshot(
      peerRef,
      (snap) => {
        if (this.disposed || !snap.exists()) return;
        const data = snap.data() as FirestorePeerDoc;
        const meta = this.firestorePeerMeta.get(uid);
        if (!meta) return;

        if (data.offer?.sdp) {
          const offerKey = `${data.sessionId || ''}:${data.offer.sdp.slice(0, 80)}:${data.offer.sdp.length}`;
          if (meta.appliedOfferKey !== offerKey) {
            meta.appliedOfferKey = offerKey;
            meta.pubIceCount = 0;
            void this.handlePublisherOffer(uid, data.offer);
          }
        }

        const pubIce = Array.isArray(data.pubIce) ? data.pubIce : [];
        while (meta.pubIceCount < pubIce.length) {
          const cand = pubIce[meta.pubIceCount];
          meta.pubIceCount += 1;
          if (cand) {
            void this.handlePublisherIce(uid, cand);
          }
        }
      },
      () => {
        // Ignore transient peer watch errors
      }
    );
    this.firestorePeerUnsubs.set(uid, unsub);
  }

  private cleanupFirestorePeer(uid: string): void {
    const unsub = this.firestorePeerUnsubs.get(uid);
    if (unsub) {
      unsub();
      this.firestorePeerUnsubs.delete(uid);
    }
    this.firestorePeerMeta.delete(uid);
    if (this.firestoreViewerId) {
      void deleteDoc(doc(db, 'cameraSignals', uid, 'peers', this.firestoreViewerId)).catch(() => {});
    }
  }

  private connectWebSocket(token: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let ws: WebSocket;
      try {
        ws = new WebSocket(getCameraWsUrl());
      } catch (err) {
        reject(err instanceof Error ? err : new Error('WebSocket unavailable'));
        return;
      }

      this.ws = ws;
      let settled = false;

      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            ws.close();
          } catch {
            // Ignore
          }
          if (this.ws === ws) this.ws = null;
          reject(new Error('Camera viewer WebSocket timed out.'));
        }
      }, 3500);

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'auth',
            role: 'viewer',
            token,
          })
        );
      };

      ws.onmessage = (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }
        if (!msg || typeof msg.type !== 'string') return;

        if (msg.type === 'auth:ok') {
          window.clearTimeout(timer);
          this.authed = true;
          const initial = Array.isArray(msg.sessions)
            ? (msg.sessions as CameraSessionSummary[])
            : [];
          this.callbacks.onInitialSessions(initial);
          this.startHeartbeat();
          this.watchedUids.forEach((uid) => {
            this.sendJson({ type: 'viewer:watch', targetUid: uid });
          });
          if (!settled) {
            settled = true;
            resolve();
          }
          return;
        }

        this.handleInboundMessage(msg);
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          if (this.ws === ws) this.ws = null;
          reject(new Error('WebSocket viewer connection failed.'));
        }
      };

      ws.onclose = (ev) => {
        window.clearTimeout(timer);
        if (this.ws === ws) this.ws = null;
        if (!settled) {
          settled = true;
          reject(new Error(ev.reason || 'Live camera signaling closed.'));
          return;
        }
        if (this.transport === 'ws') {
          this.authed = false;
          this.clearHeartbeat();
          this.closeAllPeers();
          if (!this.disposed) {
            this.callbacks.onConnectionError?.(ev.reason || 'Live camera signaling closed.');
          }
        }
      };
    });
  }

  private async connectHttpFallback(): Promise<void> {
    if (!this.getTokenFn) {
      throw new Error('Authentication provider unavailable.');
    }

    const connectWithToken = (t: string) =>
      fetch('/api/camera/http/viewer/connect', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${t}`,
        },
        body: '{}',
      });

    let token = await this.getTokenFn(false);
    let res = await connectWithToken(token);
    if (res.status === 401) {
      token = await this.getTokenFn(true);
      res = await connectWithToken(token);
    }

    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error || 'Unable to connect to HTTP camera viewer endpoint.');
    }

    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      viewerId?: string;
      sessions?: CameraSessionSummary[];
    };
    if (!data.ok || !data.viewerId) {
      throw new Error('Invalid viewer session response.');
    }

    this.httpViewerId = data.viewerId;
    this.transport = 'http';
    this.authed = true;
    this.callbacks.onInitialSessions(Array.isArray(data.sessions) ? data.sessions : []);
    this.watchedUids.forEach((uid) => {
      this.sendJson({ type: 'viewer:watch', targetUid: uid });
    });
    void this.runHttpPollLoop();
  }

  private async runHttpPollLoop(): Promise<void> {
    let consecutiveFailures = 0;
    while (!this.disposed && this.transport === 'http' && this.httpViewerId && this.getTokenFn) {
      const ac = new AbortController();
      this.pollAbortController = ac;
      try {
        const token = await this.getTokenFn(consecutiveFailures > 0);
        const res = await fetch(
          `/api/camera/http/viewer/poll?viewerId=${encodeURIComponent(this.httpViewerId)}`,
          {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${token}`,
            },
            cache: 'no-store',
            signal: ac.signal,
          }
        );

        if (res.status === 409) {
          if (!this.disposed) {
            this.authed = false;
            this.closeAllPeers();
            this.callbacks.onConnectionError?.('Live camera viewer session expired. Click Refresh.');
          }
          return;
        }

        if (!res.ok) {
          consecutiveFailures += 1;
          if (consecutiveFailures >= 5) {
            if (!this.disposed) {
              this.callbacks.onConnectionError?.('Unable to connect to live camera preview server.');
            }
            return;
          }
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }

        consecutiveFailures = 0;
        const data = (await res.json()) as {
          messages?: Array<Record<string, unknown>>;
        };
        if (Array.isArray(data.messages)) {
          for (const msg of data.messages) {
            this.handleInboundMessage(msg);
          }
        }
      } catch (err) {
        if (this.disposed || (err instanceof Error && err.name === 'AbortError')) {
          return;
        }
        consecutiveFailures += 1;
        if (consecutiveFailures >= 5) {
          if (!this.disposed) {
            this.callbacks.onConnectionError?.('Unable to connect to live camera preview server.');
          }
          return;
        }
        await new Promise((r) => setTimeout(r, 1500));
      } finally {
        if (this.pollAbortController === ac) {
          this.pollAbortController = null;
        }
      }
    }
  }

  private handleInboundMessage(msg: Record<string, unknown>): void {
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'viewer:session_update' && msg.session && typeof msg.session === 'object') {
      const session = msg.session as CameraSessionSummary;
      this.callbacks.onSessionUpdate(session);
      if (!session.active) {
        this.closePeer(session.uid);
      }
      return;
    }

    if (msg.type === 'viewer:unavailable' && typeof msg.targetUid === 'string') {
      if (this.firestoreActiveMap.get(msg.targetUid)?.active) {
        this.watchViaFirestore(msg.targetUid);
        return;
      }
      this.closePeer(msg.targetUid);
      if (msg.session && typeof msg.session === 'object') {
        this.callbacks.onSessionUpdate(msg.session as CameraSessionSummary);
      }
      return;
    }

    if (
      msg.type === 'signal:offer' &&
      typeof msg.fromUid === 'string' &&
      msg.sdp &&
      typeof msg.sdp === 'object'
    ) {
      void this.handlePublisherOffer(
        msg.fromUid,
        msg.sdp as RTCSessionDescriptionInit
      );
      return;
    }

    if (
      msg.type === 'signal:ice' &&
      typeof msg.fromUid === 'string' &&
      msg.candidate &&
      typeof msg.candidate === 'object'
    ) {
      void this.handlePublisherIce(msg.fromUid, msg.candidate as RTCIceCandidateInit);
    }
  }

  watch(uid: string): void {
    if (!uid || this.disposed) return;
    if (this.watchedUids.has(uid) && this.peerMap.has(uid)) return;
    this.watchedUids.add(uid);
    this.callbacks.onPeerStateChange(uid, 'connecting');
    if (this.transport === 'firestore' || this.firestoreActiveMap.get(uid)?.active) {
      this.watchViaFirestore(uid);
      return;
    }
    if (this.authed) {
      this.sendJson({ type: 'viewer:watch', targetUid: uid });
    }
  }

  unwatch(uid: string): void {
    this.watchedUids.delete(uid);
    this.closePeer(uid);
    this.cleanupFirestorePeer(uid);
    if (this.authed && this.transport !== 'firestore') {
      this.sendJson({ type: 'viewer:unwatch', targetUid: uid });
    }
  }

  disconnect(): void {
    this.disposed = true;
    this.authed = false;
    this.clearHeartbeat();
    if (this.transport !== 'firestore') {
      this.sendJson({ type: 'viewer:disconnect' }, true);
    }
    if (this.firestoreSessionsUnsub) {
      this.firestoreSessionsUnsub();
      this.firestoreSessionsUnsub = null;
    }
    Array.from(this.firestorePeerUnsubs.keys()).forEach((uid) => {
      this.cleanupFirestorePeer(uid);
    });
    this.firestoreActiveMap.clear();
    if (this.pollAbortController) {
      try {
        this.pollAbortController.abort();
      } catch {
        // Ignore
      }
      this.pollAbortController = null;
    }
    this.watchedUids.clear();
    this.closeAllPeers();
    if (this.ws) {
      try {
        this.ws.close(1000, 'admin_closed');
      } catch {
        // Ignore
      }
      this.ws = null;
    }
    this.transport = null;
    this.httpViewerId = '';
  }

  private async handlePublisherOffer(
    fromUid: string,
    sdp: RTCSessionDescriptionInit
  ): Promise<void> {
    if (this.disposed) return;
    this.closePeer(fromUid, false);

    const pc = new RTCPeerConnection(CAMERA_RTC_CONFIG);
    this.peerMap.set(fromUid, pc);
    this.pendingIceMap.set(fromUid, []);
    this.callbacks.onPeerStateChange(fromUid, 'connecting');

    pc.ontrack = (event) => {
      const stream = event.streams[0] || new MediaStream([event.track]);
      this.callbacks.onRemoteStream(fromUid, stream);
      this.callbacks.onPeerStateChange(fromUid, 'connected');
    };

    pc.onicecandidate = (event) => {
      if (event.candidate && !this.disposed) {
        if (this.firestorePeerUnsubs.has(fromUid)) {
          const meta = this.firestorePeerMeta.get(fromUid);
          if (meta && meta.viewIceList.length < 40) {
            meta.viewIceList.push(sanitizeIceCandidate(event.candidate.toJSON()));
            const copy = [...meta.viewIceList];
            void updateDoc(doc(db, 'cameraSignals', fromUid, 'peers', this.firestoreViewerId), {
              viewIce: copy,
              updatedAtMs: Date.now(),
            }).catch(() => {});
          }
          return;
        }
        this.sendJson({
          type: 'signal:ice',
          targetUid: fromUid,
          candidate: event.candidate.toJSON(),
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        this.callbacks.onPeerStateChange(fromUid, 'connected');
      } else if (
        pc.connectionState === 'disconnected' ||
        pc.connectionState === 'failed' ||
        pc.connectionState === 'closed'
      ) {
        this.callbacks.onPeerStateChange(fromUid, 'disconnected');
        this.callbacks.onRemoteStream(fromUid, null);
      }
    };

    try {
      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      const queued = this.pendingIceMap.get(fromUid) || [];
      this.pendingIceMap.set(fromUid, []);
      for (const cand of queued) {
        await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
      }
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (this.firestorePeerUnsubs.has(fromUid)) {
        const safeAns = sanitizeRtcDesc(pc.localDescription);
        if (safeAns) {
          void updateDoc(doc(db, 'cameraSignals', fromUid, 'peers', this.firestoreViewerId), {
            answer: safeAns,
            updatedAtMs: Date.now(),
          }).catch(() => {});
        }
        return;
      }
      this.sendJson({
        type: 'signal:answer',
        targetUid: fromUid,
        sdp: pc.localDescription,
      });
    } catch {
      this.closePeer(fromUid);
    }
  }

  private async handlePublisherIce(
    fromUid: string,
    candidate: RTCIceCandidateInit
  ): Promise<void> {
    const pc = this.peerMap.get(fromUid);
    if (!pc) return;
    if (!pc.remoteDescription) {
      const queued = this.pendingIceMap.get(fromUid) || [];
      queued.push(candidate);
      this.pendingIceMap.set(fromUid, queued);
      return;
    }
    await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
  }

  private closePeer(uid: string, notifyReset = true): void {
    const pc = this.peerMap.get(uid);
    if (pc) {
      try {
        pc.close();
      } catch {
        // Ignore
      }
      this.peerMap.delete(uid);
    }
    this.pendingIceMap.delete(uid);
    if (notifyReset) {
      this.callbacks.onRemoteStream(uid, null);
      this.callbacks.onPeerStateChange(uid, 'disconnected');
    }
  }

  private closeAllPeers(): void {
    this.peerMap.forEach((pc, uid) => {
      try {
        pc.close();
      } catch {
        // Ignore
      }
      this.callbacks.onRemoteStream(uid, null);
      this.callbacks.onPeerStateChange(uid, 'disconnected');
    });
    this.peerMap.clear();
    this.pendingIceMap.clear();
  }

  private startHeartbeat(): void {
    this.clearHeartbeat();
    this.pingTimer = window.setInterval(() => {
      this.sendJson({ type: 'ping' });
    }, 12_000);
  }

  private clearHeartbeat(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private sendJson(payload: Record<string, unknown>, keepalive = false): void {
    if (this.transport === 'firestore') {
      return;
    }
    if (this.transport === 'http') {
      if (!this.httpViewerId || !this.getTokenFn) return;
      const vid = this.httpViewerId;
      void this.getTokenFn(false)
        .then((token) =>
          fetch('/api/camera/http/viewer/signal', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ ...payload, viewerId: vid }),
            keepalive,
          })
        )
        .catch(() => {});
      return;
    }

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }
}
