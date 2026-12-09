import { CameraFacingType, CameraSharingStatus } from '../types/ag';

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
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function')
  );
}

export async function openScreenShareStream(): Promise<MediaStream> {
  if (!isScreenShareSupported()) {
    throw new Error('Screen sharing is not supported in this browser or WebView.');
  }
  if (isEmbeddedIframe() && !isDisplayCapturePolicyAllowed()) {
    throw new Error(
      'Screen sharing is blocked inside an embedded preview frame (Permissions-Policy: display-capture). Open this app in a standalone browser tab to share your screen.'
    );
  }
  return navigator.mediaDevices.getDisplayMedia({
    video: {
      frameRate: { ideal: 15, max: 24 },
    },
    audio: false,
  });
}

export async function openCameraLocalStream(cameraType: CameraFacingType): Promise<MediaStream> {
  if (cameraType === 'screen') {
    return openScreenShareStream();
  }
  if (!isCameraHardwareSupported()) {
    throw new Error('Camera hardware API is unavailable on this device.');
  }
  const preferredFacing = cameraType === 'back' ? 'environment' : 'user';
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: preferredFacing },
        width: { ideal: 640, max: 1280 },
        height: { ideal: 480, max: 720 },
        frameRate: { ideal: 24, max: 30 },
      },
      audio: false,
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
        audio: false,
      });
    }
    throw firstErr;
  }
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
  private transport: 'ws' | 'http' | null = null;
  private httpSessionId = '';
  private getTokenFn: (() => Promise<string>) | null = null;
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
    getToken: () => Promise<string>;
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

    const token = await params.getToken();

    try {
      await this.connectWebSocket(token);
      this.transport = 'ws';
    } catch (wsErr) {
      if (this.disposed) throw wsErr;
      // Seamless automatic fallback to authenticated HTTPS signaling when WS upgrade is blocked by proxy/WebView
      await this.connectHttpFallback();
      this.transport = 'http';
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
    const token = await this.getTokenFn();
    const res = await fetch('/api/camera/http/publisher/start', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        username: this.username,
        cameraType: this.cameraType,
      }),
    });

    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(
        errBody.error ||
          (res.status === 401
            ? 'Authentication expired. Please sign in again to start sharing.'
            : 'Unable to connect to Fair-Play stream server. Please check your internet connection.')
      );
    }

    const data = (await res.json()) as { ok?: boolean; sessionId?: string };
    if (!data.ok || !data.sessionId) {
      throw new Error('Invalid signaling session response from server.');
    }
    this.httpSessionId = data.sessionId;
    this.transport = 'http';
    void this.runHttpPollLoop();
  }

  private async runHttpPollLoop(): Promise<void> {
    let consecutiveFailures = 0;
    while (!this.disposed && this.transport === 'http' && this.httpSessionId && this.getTokenFn) {
      const ac = new AbortController();
      this.pollAbortController = ac;
      try {
        const token = await this.getTokenFn();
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
    if (this.transport === 'http') {
      if (!this.httpSessionId || !this.getTokenFn) return;
      const sid = this.httpSessionId;
      void this.getTokenFn()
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
  private transport: 'ws' | 'http' | null = null;
  private httpViewerId = '';
  private getTokenFn: (() => Promise<string>) | null = null;
  private pollAbortController: AbortController | null = null;
  private peerMap = new Map<string, RTCPeerConnection>();
  private pendingIceMap = new Map<string, RTCIceCandidateInit[]>();
  private watchedUids = new Set<string>();
  private pingTimer: number | null = null;
  private authed = false;
  private disposed = false;
  private callbacks: CameraAdminViewerCallbacks;

  constructor(callbacks: CameraAdminViewerCallbacks) {
    this.callbacks = callbacks;
  }

  async connect(getToken: () => Promise<string>): Promise<void> {
    this.disposed = false;
    this.getTokenFn = getToken;
    this.transport = null;
    this.httpViewerId = '';
    const token = await getToken();

    try {
      await this.connectWebSocket(token);
      this.transport = 'ws';
    } catch (wsErr) {
      if (this.disposed) throw wsErr;
      try {
        await this.connectHttpFallback();
        this.transport = 'http';
      } catch (httpErr) {
        const msg =
          httpErr instanceof Error
            ? httpErr.message
            : 'Unable to connect to live camera preview server.';
        this.callbacks.onConnectionError?.(msg);
        throw httpErr;
      }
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
    const token = await this.getTokenFn();
    const res = await fetch('/api/camera/http/viewer/connect', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: '{}',
    });

    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error || 'Unable to connect to live camera preview server.');
    }

    const data = (await res.json()) as {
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
        const token = await this.getTokenFn();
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
    if (this.authed) {
      this.sendJson({ type: 'viewer:watch', targetUid: uid });
    }
  }

  unwatch(uid: string): void {
    this.watchedUids.delete(uid);
    this.closePeer(uid);
    if (this.authed) {
      this.sendJson({ type: 'viewer:unwatch', targetUid: uid });
    }
  }

  disconnect(): void {
    this.disposed = true;
    this.authed = false;
    this.clearHeartbeat();
    this.sendJson({ type: 'viewer:disconnect' }, true);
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
    if (this.transport === 'http') {
      if (!this.httpViewerId || !this.getTokenFn) return;
      const vid = this.httpViewerId;
      void this.getTokenFn()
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
