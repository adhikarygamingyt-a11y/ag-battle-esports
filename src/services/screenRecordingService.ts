import { User } from 'firebase/auth';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { deleteObject, getBlob, ref, uploadBytesResumable } from 'firebase/storage';
import { db, storage } from '../firebase';
import {
  MonitoringCaptureSource,
  MonitoringRecordingType,
  ScreenRecordingRecord,
  ScreenRecordingStatus,
  ScreenRecordingStorageProvider,
} from '../types/ag';
import { resolveApiUrl } from '../utils/capacitorBridge';
import { recordUserActivity } from './agBattleService';

const IDB_NAME = 'ag_screen_recordings_db';
const IDB_VERSION = 1;
const STORE_NAME = 'pending_recordings';
const CHUNK_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB chunks for resumable uploads
const MAX_UPLOAD_BYTES = 512 * 1024 * 1024; // 512 MB max per recording

export interface RecordingVaultStats {
  totalFiles: number;
  totalBytes: number;
  maxQuotaBytes: number;
  pendingChunkSessions: number;
  byType: {
    screen: { count: number; bytes: number };
    front_camera: { count: number; bytes: number };
    back_camera: { count: number; bytes: number };
  };
}

interface PendingRecordingDraft {
  id: string;
  userId: string;
  username: string;
  userEmail: string;
  matchId: string;
  matchTitle: string;
  roomId: string;
  recordingType?: MonitoringRecordingType;
  captureSource?: MonitoringCaptureSource;
  startedAtMs: number;
  mimeType: string;
  chunks: Blob[];
  updatedAtMs: number;
}

function openRecordingDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const idb = req.result;
        if (!idb.objectStoreNames.contains(STORE_NAME)) {
          idb.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPutDraft(draft: PendingRecordingDraft): Promise<void> {
  const idb = await openRecordingDb();
  if (!idb) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(draft);
      tx.oncomplete = () => {
        idb.close();
        resolve();
      };
      tx.onerror = () => {
        idb.close();
        resolve();
      };
    } catch {
      idb.close();
      resolve();
    }
  });
}

async function idbGetAllDraftsForUser(uid: string): Promise<PendingRecordingDraft[]> {
  const idb = await openRecordingDb();
  if (!idb) return [];
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        idb.close();
        const items = Array.isArray(req.result) ? (req.result as PendingRecordingDraft[]) : [];
        resolve(items.filter((d) => d.userId === uid));
      };
      req.onerror = () => {
        idb.close();
        resolve([]);
      };
    } catch {
      idb.close();
      resolve([]);
    }
  });
}

async function idbDeleteDraft(id: string): Promise<void> {
  const idb = await openRecordingDb();
  if (!idb) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => {
        idb.close();
        resolve();
      };
      tx.onerror = () => {
        idb.close();
        resolve();
      };
    } catch {
      idb.close();
      resolve();
    }
  });
}

export function isMediaRecorderSupported(): boolean {
  return typeof window !== 'undefined' && typeof MediaRecorder !== 'undefined';
}

export function pickSupportedRecordingMimeType(): string {
  if (!isMediaRecorderSupported()) return 'video/webm';
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
    'video/mp4',
  ];
  for (const type of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(type)) {
        return type;
      }
    } catch {
      // Check next candidate
    }
  }
  return 'video/webm';
}

export function createScreenRecordingId(uid: string): string {
  const safeUid = (uid || 'usr').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12);
  return `rec_${safeUid}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function getRecordingTypeLabel(type?: MonitoringRecordingType): string {
  if (type === 'front_camera') return 'Front Camera';
  if (type === 'back_camera') return 'Back Camera';
  return 'Gameplay Screen';
}

export async function upsertRecordingMetadata(
  recordingId: string,
  payload: Record<string, unknown>,
  isCreate: boolean
): Promise<void> {
  const recRef = doc(db, 'screenRecordings', recordingId);
  if (isCreate) {
    await setDoc(recRef, {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else {
    await updateDoc(recRef, {
      ...payload,
      updatedAt: serverTimestamp(),
    }).catch(async () => {
      await setDoc(
        recRef,
        {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      ).catch(() => {});
    });
  }
}

async function uploadBlobToFirebaseStorageFallback(params: {
  fbUser: User;
  recordingId: string;
  blob: Blob;
  mimeType: string;
  totalChunks: number;
  onProgress?: (pct: number, chunksUploaded: number, chunksTotal: number) => void;
}): Promise<{
  storageProvider: ScreenRecordingStorageProvider;
  storagePath: string;
  totalChunks: number;
}> {
  const { fbUser, recordingId, blob, mimeType, totalChunks, onProgress } = params;
  const cleanMime = (mimeType || blob.type || 'video/webm').toLowerCase();
  const ext = cleanMime.includes('mp4') ? 'mp4' : 'webm';
  const storagePath = `recordings/${fbUser.uid}/${recordingId}.${ext}`;
  const storageRef = ref(storage, storagePath);

  await new Promise<void>((resolve, reject) => {
    const task = uploadBytesResumable(storageRef, blob, {
      contentType: cleanMime,
    });
    task.on(
      'state_changed',
      (snap) => {
        const ratio = snap.totalBytes > 0 ? snap.bytesTransferred / snap.totalBytes : 0;
        const pct = Math.min(99, Math.round(ratio * 100));
        const uploadedEst = Math.min(totalChunks, Math.max(0, Math.round(ratio * totalChunks)));
        onProgress?.(pct, uploadedEst, totalChunks);
      },
      (err) => reject(err),
      () => resolve()
    );
  });

  onProgress?.(100, totalChunks, totalChunks);
  return {
    storageProvider: 'firebase_storage',
    storagePath,
    totalChunks,
  };
}

/**
 * Primary reliable resumable chunked uploader to AG BATTLE's secure server vault.
 * Splits large videos into 2 MB chunks, automatically skips already-uploaded chunks on resume,
 * retries transient network errors, and atomically finalizes the file on the server.
 * Falls back cleanly to Firebase Storage when running against serverless API hosting.
 */
export async function uploadBlobChunkedToVault(params: {
  fbUser: User;
  recordingId: string;
  blob: Blob;
  mimeType: string;
  recordingType?: MonitoringRecordingType;
  onProgress?: (pct: number, chunksUploaded: number, chunksTotal: number) => void;
}): Promise<{
  storageProvider: ScreenRecordingStorageProvider;
  storagePath: string;
  totalChunks: number;
}> {
  const {
    fbUser,
    recordingId,
    blob,
    mimeType,
    recordingType = 'screen',
    onProgress,
  } = params;

  const totalBytes = blob.size;
  if (totalBytes <= 0) {
    throw new Error('Recording file is empty.');
  }
  if (totalBytes > MAX_UPLOAD_BYTES) {
    throw new Error('Recording exceeds the 512 MB secure vault limit.');
  }

  const totalChunks = Math.max(1, Math.ceil(totalBytes / CHUNK_UPLOAD_BYTES));
  const getToken = (force = false) => fbUser.getIdToken(force);

  let initRes: Response | null = null;
  try {
    let initToken = await getToken(false);
    initRes = await fetch(resolveApiUrl('/api/recordings/chunks/init'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${initToken}`,
      },
      body: JSON.stringify({
        recordingId,
        mimeType: mimeType || 'video/webm',
        recordingType,
        totalChunks,
        totalBytes,
      }),
    });

    if (initRes.status === 401) {
      initToken = await getToken(true);
      initRes = await fetch(resolveApiUrl('/api/recordings/chunks/init'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${initToken}`,
        },
        body: JSON.stringify({
          recordingId,
          mimeType: mimeType || 'video/webm',
          recordingType,
          totalChunks,
          totalBytes,
        }),
      });
    }
  } catch {
    initRes = null;
  }

  if (!initRes || initRes.status === 404 || initRes.status === 405 || initRes.status === 501) {
    return uploadBlobToFirebaseStorageFallback({
      fbUser,
      recordingId,
      blob,
      mimeType,
      totalChunks,
      onProgress,
    });
  }

  if (!initRes.ok) {
    const errJson = (await initRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(errJson.error || `Chunk upload init failed (${initRes.status}).`);
  }

  const initData = (await initRes.json()) as { uploadedChunks?: number[] };
  const uploadedSet = new Set<number>(
    Array.isArray(initData.uploadedChunks) ? initData.uploadedChunks : []
  );

  let completedCount = uploadedSet.size;
  onProgress?.(
    Math.min(99, Math.round((completedCount / totalChunks) * 100)),
    completedCount,
    totalChunks
  );

  for (let idx = 0; idx < totalChunks; idx += 1) {
    if (uploadedSet.has(idx)) continue;

    const start = idx * CHUNK_UPLOAD_BYTES;
    const end = Math.min(totalBytes, start + CHUNK_UPLOAD_BYTES);
    const slice = blob.slice(start, end);

    let chunkSaved = false;
    let lastErr: Error | null = null;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const token = await getToken(attempt > 0);
        const res = await fetch(
          resolveApiUrl(`/api/recordings/chunks/${encodeURIComponent(recordingId)}/${idx}`),
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/octet-stream',
            },
            body: slice,
          }
        );
        if (!res.ok) {
          const errJson = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errJson.error || `Chunk ${idx + 1}/${totalChunks} failed (${res.status}).`);
        }
        chunkSaved = true;
        break;
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error(`Chunk ${idx + 1} upload failed.`);
        await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
      }
    }

    if (!chunkSaved) {
      throw lastErr || new Error(`Failed uploading chunk ${idx + 1}/${totalChunks}.`);
    }

    completedCount += 1;
    onProgress?.(
      Math.min(99, Math.round((completedCount / totalChunks) * 100)),
      completedCount,
      totalChunks
    );
  }

  const finalToken = await getToken(false);
  const completeRes = await fetch(
    resolveApiUrl(`/api/recordings/chunks/${encodeURIComponent(recordingId)}/complete`),
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${finalToken}`,
      },
      body: JSON.stringify({
        totalChunks,
        mimeType: mimeType || 'video/webm',
        recordingType,
      }),
    }
  );

  if (!completeRes.ok) {
    const errJson = (await completeRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(errJson.error || `Failed to finalize recording (${completeRes.status}).`);
  }

  const data = (await completeRes.json()) as { storagePath?: string };
  onProgress?.(100, totalChunks, totalChunks);

  return {
    storageProvider: 'server_vault',
    storagePath: data.storagePath || `vault://${fbUser.uid}/${recordingId}`,
    totalChunks,
  };
}

export interface StartScreenRecorderParams {
  fbUser: User;
  stream: MediaStream;
  username: string;
  userEmail: string;
  recordingType?: MonitoringRecordingType;
  captureSource?: MonitoringCaptureSource;
  includeAudio?: boolean;
  matchId?: string;
  matchTitle?: string;
  roomId?: string;
  onStatusChange?: (status: ScreenRecordingStatus, note?: string) => void;
  onUploadProgress?: (pct: number, chunksUploaded: number, chunksTotal: number) => void;
}

export class ScreenRecorderController {
  readonly recordingId: string;
  readonly startedAtMs: number;
  readonly mimeType: string;
  readonly recordingType: MonitoringRecordingType;
  readonly captureSource: MonitoringCaptureSource;
  private includeAudio: boolean;
  private fbUser: User;
  private username: string;
  private userEmail: string;
  private matchId: string;
  private matchTitle: string;
  private roomId: string;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private finalized = false;
  private onStatusChange?: (status: ScreenRecordingStatus, note?: string) => void;
  private onUploadProgress?: (pct: number, chunksUploaded: number, chunksTotal: number) => void;

  constructor(params: StartScreenRecorderParams) {
    this.fbUser = params.fbUser;
    this.username = (params.username || 'Player').trim().slice(0, 60) || 'Player';
    this.userEmail =
      (params.userEmail || params.fbUser.email || `${params.fbUser.uid}@player.agbattle`)
        .trim()
        .slice(0, 120);
    this.recordingType = params.recordingType || 'screen';
    this.captureSource =
      params.captureSource ||
      (this.recordingType === 'screen' ? 'web_display' : 'web_camera');
    this.includeAudio = Boolean(params.includeAudio);
    this.matchId = (params.matchId || '').trim().slice(0, 80);
    this.matchTitle = (params.matchTitle || '').trim().slice(0, 100);
    this.roomId = (params.roomId || '').trim().slice(0, 60);
    this.recordingId = createScreenRecordingId(params.fbUser.uid);
    this.startedAtMs = Date.now();
    this.mimeType = pickSupportedRecordingMimeType();
    this.onStatusChange = params.onStatusChange;
    this.onUploadProgress = params.onUploadProgress;
  }

  async start(stream: MediaStream): Promise<void> {
    if (!isMediaRecorderSupported()) {
      throw new Error('Video recording (MediaRecorder) is not supported on this device/browser.');
    }

    const tracks: MediaStreamTrack[] = [...stream.getVideoTracks()];
    if (this.includeAudio && stream.getAudioTracks().length > 0) {
      tracks.push(...stream.getAudioTracks());
    }
    const captureStream = new MediaStream(tracks);

    const options: MediaRecorderOptions = {
      videoBitsPerSecond: this.recordingType === 'screen' ? 1_600_000 : 1_100_000,
    };
    if (tracks.some((t) => t.kind === 'audio')) {
      options.audioBitsPerSecond = 96_000;
    }
    if (MediaRecorder.isTypeSupported(this.mimeType)) {
      options.mimeType = this.mimeType;
    }

    const recorder = new MediaRecorder(captureStream, options);
    this.recorder = recorder;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        this.chunks.push(ev.data);
        void idbPutDraft({
          id: this.recordingId,
          userId: this.fbUser.uid,
          username: this.username,
          userEmail: this.userEmail,
          matchId: this.matchId,
          matchTitle: this.matchTitle,
          roomId: this.roomId,
          recordingType: this.recordingType,
          captureSource: this.captureSource,
          startedAtMs: this.startedAtMs,
          mimeType: recorder.mimeType || this.mimeType,
          chunks: [...this.chunks],
          updatedAtMs: Date.now(),
        });
      }
    };

    recorder.onerror = () => {
      this.setStatus('Failed', 'Recorder encountered a capture error.');
    };

    recorder.start(3000);
    this.setStatus('Recording');

    await upsertRecordingMetadata(
      this.recordingId,
      {
        userId: this.fbUser.uid,
        username: this.username,
        userEmail: this.userEmail,
        recordingType: this.recordingType,
        captureSource: this.captureSource,
        ...(this.matchId ? { matchId: this.matchId } : {}),
        ...(this.matchTitle ? { matchTitle: this.matchTitle } : {}),
        ...(this.roomId ? { roomId: this.roomId } : {}),
        startedAtMs: this.startedAtMs,
        durationSec: 0,
        status: 'Recording',
        mimeType: (recorder.mimeType || this.mimeType).slice(0, 80),
        sizeBytes: 0,
      },
      true
    );

    const typeLabel = getRecordingTypeLabel(this.recordingType);
    void recordUserActivity({
      userId: this.fbUser.uid,
      username: this.username,
      email: this.userEmail,
      eventType: 'screen_share_started',
      title: `Authorized ${typeLabel} Recording Started`,
      details: `${this.matchTitle ? `Match: ${this.matchTitle}` : 'Fair-Play Verification'}${
        this.roomId ? ` · Room ${this.roomId}` : ''
      }`,
    });
  }

  async stopAndPersist(reason: 'stopped' | 'offline' | 'disconnected' = 'stopped'): Promise<void> {
    if (this.finalized) return;
    this.finalized = true;

    const endedAtMs = Date.now();
    const durationSec = Math.max(1, Math.round((endedAtMs - this.startedAtMs) / 1000));
    const recorder = this.recorder;
    this.recorder = null;

    if (recorder && recorder.state !== 'inactive') {
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (!done) {
            done = true;
            resolve();
          }
        };
        const timer = window.setTimeout(finish, 2000);
        recorder.addEventListener(
          'stop',
          () => {
            window.clearTimeout(timer);
            finish();
          },
          { once: true }
        );
        try {
          recorder.requestData();
        } catch {
          // Ignore requestData errors on stopped tracks
        }
        try {
          recorder.stop();
        } catch {
          window.clearTimeout(timer);
          finish();
        }
      });
    }

    const activeMime = (recorder?.mimeType || this.mimeType || 'video/webm').slice(0, 80);
    const fullBlob = new Blob(this.chunks, { type: activeMime });

    if (fullBlob.size <= 0) {
      this.setStatus('Stopped', 'Stopped before video frames were captured.');
      await upsertRecordingMetadata(
        this.recordingId,
        {
          endedAtMs,
          durationSec,
          status: 'Stopped',
          sizeBytes: 0,
          errorNote: 'No recorded video data captured before stop.',
        },
        false
      );
      await idbDeleteDraft(this.recordingId);
      return;
    }

    // Buffer full recording safely in IndexedDB in case device loses connectivity
    await idbPutDraft({
      id: this.recordingId,
      userId: this.fbUser.uid,
      username: this.username,
      userEmail: this.userEmail,
      matchId: this.matchId,
      matchTitle: this.matchTitle,
      roomId: this.roomId,
      recordingType: this.recordingType,
      captureSource: this.captureSource,
      startedAtMs: this.startedAtMs,
      mimeType: activeMime,
      chunks: [...this.chunks],
      updatedAtMs: endedAtMs,
    });

    const totalChunks = Math.max(1, Math.ceil(fullBlob.size / CHUNK_UPLOAD_BYTES));

    if (reason === 'offline' || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      this.setStatus('Stopped', 'Saved locally while offline; will auto-resume upload when online.');
      await upsertRecordingMetadata(
        this.recordingId,
        {
          endedAtMs,
          durationSec,
          status: 'Stopped',
          sizeBytes: fullBlob.size,
          chunksTotal: totalChunks,
          chunksUploaded: 0,
          errorNote: 'Waiting for internet connection to resume chunked cloud upload.',
        },
        false
      );
      return;
    }

    this.setStatus('Uploading');
    await upsertRecordingMetadata(
      this.recordingId,
      {
        endedAtMs,
        durationSec,
        status: 'Uploading',
        sizeBytes: fullBlob.size,
        chunksTotal: totalChunks,
        chunksUploaded: 0,
      },
      false
    );

    try {
      let lastReportedChunk = 0;
      const uploaded = await uploadBlobChunkedToVault({
        fbUser: this.fbUser,
        recordingId: this.recordingId,
        blob: fullBlob,
        mimeType: activeMime,
        recordingType: this.recordingType,
        onProgress: (pct, uploadedCount, total) => {
          this.onUploadProgress?.(pct, uploadedCount, total);
          if (uploadedCount !== lastReportedChunk && (uploadedCount % 2 === 0 || uploadedCount === total)) {
            lastReportedChunk = uploadedCount;
            void upsertRecordingMetadata(
              this.recordingId,
              {
                chunksTotal: total,
                chunksUploaded: uploadedCount,
              },
              false
            );
          }
        },
      });

      await upsertRecordingMetadata(
        this.recordingId,
        {
          endedAtMs,
          durationSec,
          status: 'Saved',
          storageProvider: uploaded.storageProvider,
          storagePath: uploaded.storagePath.slice(0, 300),
          mimeType: activeMime,
          sizeBytes: fullBlob.size,
          chunksTotal: uploaded.totalChunks,
          chunksUploaded: uploaded.totalChunks,
          errorNote: '',
        },
        false
      );
      await idbDeleteDraft(this.recordingId);
      this.setStatus('Saved');

      const typeLabel = getRecordingTypeLabel(this.recordingType);
      void recordUserActivity({
        userId: this.fbUser.uid,
        username: this.username,
        email: this.userEmail,
        eventType: 'screen_recording_saved',
        title: `${typeLabel} Recording Saved Securely`,
        details: `${durationSec}s · ${Math.max(1, Math.round(fullBlob.size / 1024))} KB${
          this.matchTitle ? ` · ${this.matchTitle}` : ''
        }`,
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Upload failed';
      this.setStatus('Failed', errMsg);
      await upsertRecordingMetadata(
        this.recordingId,
        {
          endedAtMs,
          durationSec,
          status: 'Failed',
          sizeBytes: fullBlob.size,
          errorNote: errMsg.slice(0, 240),
        },
        false
      );
      void recordUserActivity({
        userId: this.fbUser.uid,
        username: this.username,
        email: this.userEmail,
        eventType: 'screen_recording_failed',
        title: 'Monitoring Recording Upload Interrupted (Will Auto-Resume)',
        details: errMsg.slice(0, 300),
      });
    }
  }

  private setStatus(status: ScreenRecordingStatus, note?: string): void {
    this.onStatusChange?.(status, note);
  }
}

let recoveryInFlight = false;

/**
 * Automatically resumes interrupted or offline recordings buffered in IndexedDB
 * using the resumable chunked upload protocol so already-uploaded chunks aren't resent.
 */
export async function recoverPendingScreenRecordings(
  fbUser: User,
  activeRecordingId?: string | null
): Promise<number> {
  if (!fbUser || recoveryInFlight) return 0;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return 0;

  recoveryInFlight = true;
  let recoveredCount = 0;
  try {
    const drafts = await idbGetAllDraftsForUser(fbUser.uid);
    for (const draft of drafts) {
      if (!draft.id || draft.id === activeRecordingId) continue;
      if (Date.now() - (draft.updatedAtMs || draft.startedAtMs) < 8000) continue;

      const blob = new Blob(draft.chunks || [], { type: draft.mimeType || 'video/webm' });
      if (blob.size <= 0) {
        await idbDeleteDraft(draft.id);
        continue;
      }

      const endedAtMs = draft.updatedAtMs || Date.now();
      const durationSec = Math.max(1, Math.round((endedAtMs - draft.startedAtMs) / 1000));
      const recType: MonitoringRecordingType = draft.recordingType || 'screen';
      const captureSource: MonitoringCaptureSource =
        draft.captureSource || (recType === 'screen' ? 'web_display' : 'web_camera');
      const totalChunks = Math.max(1, Math.ceil(blob.size / CHUNK_UPLOAD_BYTES));

      try {
        await upsertRecordingMetadata(
          draft.id,
          {
            userId: draft.userId,
            username: draft.username || 'Player',
            userEmail: draft.userEmail || fbUser.email || `${draft.userId}@player.agbattle`,
            recordingType: recType,
            captureSource,
            ...(draft.matchId ? { matchId: draft.matchId } : {}),
            ...(draft.matchTitle ? { matchTitle: draft.matchTitle } : {}),
            ...(draft.roomId ? { roomId: draft.roomId } : {}),
            startedAtMs: draft.startedAtMs,
            endedAtMs,
            durationSec,
            status: 'Uploading',
            mimeType: draft.mimeType || 'video/webm',
            sizeBytes: blob.size,
            chunksTotal: totalChunks,
          },
          false
        );

        const uploaded = await uploadBlobChunkedToVault({
          fbUser,
          recordingId: draft.id,
          blob,
          mimeType: draft.mimeType || 'video/webm',
          recordingType: recType,
        });

        await upsertRecordingMetadata(
          draft.id,
          {
            endedAtMs,
            durationSec,
            status: 'Saved',
            storageProvider: uploaded.storageProvider,
            storagePath: uploaded.storagePath.slice(0, 300),
            mimeType: draft.mimeType || 'video/webm',
            sizeBytes: blob.size,
            chunksTotal: uploaded.totalChunks,
            chunksUploaded: uploaded.totalChunks,
            errorNote: '',
          },
          false
        );
        await idbDeleteDraft(draft.id);
        recoveredCount += 1;
      } catch (err) {
        await upsertRecordingMetadata(
          draft.id,
          {
            status: 'Failed',
            errorNote: (err instanceof Error ? err.message : 'Recovery upload failed').slice(0, 240),
          },
          false
        );
      }
    }
  } finally {
    recoveryInFlight = false;
  }
  return recoveredCount;
}

export async function fetchRecordingVaultStats(idToken: string): Promise<RecordingVaultStats> {
  const res = await fetch(resolveApiUrl('/api/recordings/stats'), {
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
    cache: 'no-store',
  });
  if (!res.ok) {
    const errJson = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errJson.error || `Failed to load storage metrics (${res.status}).`);
  }
  return (await res.json()) as RecordingVaultStats;
}

/**
 * Fetches recording video bytes strictly using authenticated Admin Bearer token (no public URLs).
 */
export async function fetchRecordingMediaBlob(
  rec: ScreenRecordingRecord,
  idToken: string
): Promise<Blob> {
  if (!rec.storagePath) {
    throw new Error('Recording storage path is missing.');
  }
  if (rec.storageProvider === 'firebase_storage') {
    return getBlob(ref(storage, rec.storagePath));
  }
  const res = await fetch(resolveApiUrl(`/api/recordings/${encodeURIComponent(rec.id)}/media`), {
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
    cache: 'no-store',
  });
  if (!res.ok) {
    const errJson = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errJson.error || `Failed to load recording (${res.status}).`);
  }
  return res.blob();
}

export async function deleteRecordingBinaryAsset(
  rec: ScreenRecordingRecord,
  idToken: string
): Promise<void> {
  if (!rec.storagePath && rec.storageProvider !== 'server_vault') return;
  if (rec.storageProvider === 'firebase_storage' && rec.storagePath) {
    await deleteObject(ref(storage, rec.storagePath)).catch(() => {});
    return;
  }
  await fetch(resolveApiUrl(`/api/recordings/${encodeURIComponent(rec.id)}`), {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  }).catch(() => {});
}

async function probeVideoDurationSec(file: File): Promise<number> {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return Math.max(1, Math.round(file.size / 150_000));
  }
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    let settled = false;
    const finish = (sec: number) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      URL.revokeObjectURL(url);
      resolve(Math.max(1, Math.min(86400, Math.round(sec))));
    };
    const timer = window.setTimeout(() => {
      finish(Math.max(1, Math.round(file.size / 150_000)));
    }, 2500);
    video.preload = 'metadata';
    video.onloadedmetadata = () => {
      const dur =
        Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : file.size / 150_000;
      finish(dur);
    };
    video.onerror = () => {
      finish(Math.max(1, Math.round(file.size / 150_000)));
    };
    video.src = url;
  });
}

export async function uploadManualScreenRecording(params: {
  fbUser: User;
  file: File;
  username: string;
  userEmail: string;
  recordingType?: MonitoringRecordingType;
  matchId?: string;
  matchTitle?: string;
  roomId?: string;
  onStatusChange?: (status: ScreenRecordingStatus, note?: string) => void;
  onUploadProgress?: (pct: number, chunksUploaded: number, chunksTotal: number) => void;
}): Promise<string> {
  const {
    fbUser,
    file,
    username,
    userEmail,
    recordingType = 'screen',
    matchId,
    matchTitle,
    roomId,
    onStatusChange,
    onUploadProgress,
  } = params;
  if (!file || file.size <= 0) {
    throw new Error('Selected video file is empty.');
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error(
      'Recording file exceeds the 512 MB upload limit. Please trim or compress the clip.'
    );
  }

  const lowerType = (file.type || '').toLowerCase();
  const isMp4 =
    lowerType.includes('mp4') ||
    file.name.toLowerCase().endsWith('.mp4') ||
    lowerType.includes('quicktime');
  const mimeType = isMp4 ? 'video/mp4' : 'video/webm';

  const recordingId = createScreenRecordingId(fbUser.uid);
  const nowMs = Date.now();
  const durationSec = await probeVideoDurationSec(file);
  const startedAtMs = Math.max(0, nowMs - durationSec * 1000);
  const cleanUsername = (username || 'Player').trim().slice(0, 60) || 'Player';
  const cleanEmail = (userEmail || fbUser.email || `${fbUser.uid}@player.agbattle`)
    .trim()
    .slice(0, 120);
  const cleanMatchId = (matchId || '').trim().slice(0, 80);
  const cleanMatchTitle = (matchTitle || '').trim().slice(0, 100);
  const cleanRoomId = (roomId || '').trim().slice(0, 60);
  const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_UPLOAD_BYTES));

  onStatusChange?.('Uploading');
  await upsertRecordingMetadata(
    recordingId,
    {
      userId: fbUser.uid,
      username: cleanUsername,
      userEmail: cleanEmail,
      recordingType,
      captureSource: 'manual_upload',
      ...(cleanMatchId ? { matchId: cleanMatchId } : {}),
      ...(cleanMatchTitle ? { matchTitle: cleanMatchTitle } : {}),
      ...(cleanRoomId ? { roomId: cleanRoomId } : {}),
      startedAtMs,
      endedAtMs: nowMs,
      durationSec,
      status: 'Uploading',
      mimeType,
      sizeBytes: file.size,
      chunksTotal: totalChunks,
      chunksUploaded: 0,
    },
    true
  );

  try {
    const uploaded = await uploadBlobChunkedToVault({
      fbUser,
      recordingId,
      blob: file,
      mimeType,
      recordingType,
      onProgress: (pct, chunksUploaded, total) => {
        onUploadProgress?.(pct, chunksUploaded, total);
        if (chunksUploaded % 2 === 0 || chunksUploaded === total) {
          void upsertRecordingMetadata(
            recordingId,
            { chunksTotal: total, chunksUploaded },
            false
          );
        }
      },
    });

    await upsertRecordingMetadata(
      recordingId,
      {
        endedAtMs: nowMs,
        durationSec,
        status: 'Saved',
        storageProvider: uploaded.storageProvider,
        storagePath: uploaded.storagePath.slice(0, 300),
        mimeType,
        sizeBytes: file.size,
        chunksTotal: uploaded.totalChunks,
        chunksUploaded: uploaded.totalChunks,
        errorNote: '',
      },
      false
    );
    onStatusChange?.('Saved');

    void recordUserActivity({
      userId: fbUser.uid,
      username: cleanUsername,
      email: cleanEmail,
      eventType: 'screen_recording_saved',
      title: 'Match Recording Uploaded Securely',
      details: `${durationSec}s · ${Math.max(1, Math.round(file.size / 1024))} KB${
        cleanMatchTitle ? ` · ${cleanMatchTitle}` : ''
      }`,
    });

    return recordingId;
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Recording upload failed.';
    onStatusChange?.('Failed', errMsg);
    await upsertRecordingMetadata(
      recordingId,
      {
        status: 'Failed',
        errorNote: errMsg.slice(0, 240),
      },
      false
    );
    throw err;
  }
}
