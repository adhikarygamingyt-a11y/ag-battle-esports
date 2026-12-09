import { User } from 'firebase/auth';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { deleteObject, getBlob, ref, uploadBytesResumable } from 'firebase/storage';
import { db, storage } from '../firebase';
import {
  ScreenRecordingRecord,
  ScreenRecordingStatus,
  ScreenRecordingStorageProvider,
} from '../types/ag';
import { recordUserActivity } from './agBattleService';

const IDB_NAME = 'ag_screen_recordings_db';
const IDB_VERSION = 1;
const STORE_NAME = 'pending_recordings';

interface PendingRecordingDraft {
  id: string;
  userId: string;
  username: string;
  userEmail: string;
  matchId: string;
  matchTitle: string;
  roomId: string;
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

function getFileExtensionForMime(mimeType: string): string {
  return mimeType.toLowerCase().includes('mp4') ? 'mp4' : 'webm';
}

export function createScreenRecordingId(uid: string): string {
  const safeUid = (uid || 'usr').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12);
  return `rec_${safeUid}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

async function upsertRecordingMetadata(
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

async function uploadToFirebaseStorage(
  uid: string,
  recordingId: string,
  blob: Blob,
  mimeType: string
): Promise<{ storageProvider: ScreenRecordingStorageProvider; storagePath: string }> {
  const ext = getFileExtensionForMime(mimeType);
  const storagePath = `screenRecordings/${uid}/${recordingId}.${ext}`;
  const storageRef = ref(storage, storagePath);

  await new Promise<void>((resolve, reject) => {
    const task = uploadBytesResumable(storageRef, blob, {
      contentType: mimeType || 'video/webm',
      customMetadata: {
        userId: uid,
        recordingId,
      },
    });
    const timeoutId = window.setTimeout(() => {
      try {
        task.cancel();
      } catch {
        // Ignore
      }
      reject(new Error('Firebase Storage upload timed out.'));
    }, 45_000);

    task.on(
      'state_changed',
      undefined,
      (err) => {
        window.clearTimeout(timeoutId);
        reject(err);
      },
      () => {
        window.clearTimeout(timeoutId);
        resolve();
      }
    );
  });

  return { storageProvider: 'firebase_storage', storagePath };
}

async function uploadToServerVault(
  fbUser: User,
  recordingId: string,
  blob: Blob,
  mimeType: string
): Promise<{ storageProvider: ScreenRecordingStorageProvider; storagePath: string }> {
  const idToken = await fbUser.getIdToken();
  const res = await fetch('/api/recordings/upload', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/octet-stream',
      'X-Recording-Id': recordingId,
      'X-Recording-Mime': mimeType || 'video/webm',
    },
    body: blob,
  });

  if (!res.ok) {
    const errJson = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errJson.error || `Secure recording upload failed (${res.status}).`);
  }

  const data = (await res.json()) as { storagePath?: string };
  return {
    storageProvider: 'server_vault',
    storagePath: data.storagePath || `vault://${fbUser.uid}/${recordingId}`,
  };
}

async function uploadRecordingBlobWithFallback(
  fbUser: User,
  recordingId: string,
  blob: Blob,
  mimeType: string
): Promise<{ storageProvider: ScreenRecordingStorageProvider; storagePath: string }> {
  try {
    return await uploadToFirebaseStorage(fbUser.uid, recordingId, blob, mimeType);
  } catch (storageErr) {
    console.warn('Firebase Storage unavailable/unauthorized, using encrypted server vault:', storageErr);
    return uploadToServerVault(fbUser, recordingId, blob, mimeType);
  }
}

export interface StartScreenRecorderParams {
  fbUser: User;
  stream: MediaStream;
  username: string;
  userEmail: string;
  matchId?: string;
  matchTitle?: string;
  roomId?: string;
  onStatusChange?: (status: ScreenRecordingStatus, note?: string) => void;
}

export class ScreenRecorderController {
  readonly recordingId: string;
  readonly startedAtMs: number;
  readonly mimeType: string;
  private fbUser: User;
  private username: string;
  private userEmail: string;
  private matchId: string;
  private matchTitle: string;
  private roomId: string;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private finalized = false;
  private status: ScreenRecordingStatus = 'Recording';
  private onStatusChange?: (status: ScreenRecordingStatus, note?: string) => void;

  constructor(params: StartScreenRecorderParams) {
    this.fbUser = params.fbUser;
    this.username = (params.username || 'Player').trim().slice(0, 60) || 'Player';
    this.userEmail =
      (params.userEmail || params.fbUser.email || `${params.fbUser.uid}@player.agbattle`)
        .trim()
        .slice(0, 120);
    this.matchId = (params.matchId || '').trim().slice(0, 80);
    this.matchTitle = (params.matchTitle || '').trim().slice(0, 100);
    this.roomId = (params.roomId || '').trim().slice(0, 60);
    this.recordingId = createScreenRecordingId(params.fbUser.uid);
    this.startedAtMs = Date.now();
    this.mimeType = pickSupportedRecordingMimeType();
    this.onStatusChange = params.onStatusChange;
  }

  async start(stream: MediaStream): Promise<void> {
    if (!isMediaRecorderSupported()) {
      throw new Error('Screen recording (MediaRecorder) is not supported on this device/browser.');
    }

    // Never include microphone; record strictly the captured screen stream
    const videoOnlyStream = new MediaStream(stream.getVideoTracks());
    const options: MediaRecorderOptions = {
      videoBitsPerSecond: 1_100_000,
    };
    if (MediaRecorder.isTypeSupported(this.mimeType)) {
      options.mimeType = this.mimeType;
    }

    const recorder = new MediaRecorder(videoOnlyStream, options);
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
          startedAtMs: this.startedAtMs,
          mimeType: recorder.mimeType || this.mimeType,
          chunks: [...this.chunks],
          updatedAtMs: Date.now(),
        });
      }
    };

    recorder.onerror = () => {
      this.setStatus('Failed', 'Screen recorder encountered a capture error.');
    };

    recorder.start(3000);
    this.setStatus('Recording');

    await upsertRecordingMetadata(
      this.recordingId,
      {
        userId: this.fbUser.uid,
        username: this.username,
        userEmail: this.userEmail,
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

    void recordUserActivity({
      userId: this.fbUser.uid,
      username: this.username,
      email: this.userEmail,
      eventType: 'screen_share_started',
      title: 'Fair-Play Screen Sharing & Recording Started',
      details: `${this.matchTitle ? `Match: ${this.matchTitle}` : 'General Fair-Play Verification'}${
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
        const timer = window.setTimeout(finish, 1800);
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

    // Save draft immediately in IndexedDB in case device went offline right when stopping
    await idbPutDraft({
      id: this.recordingId,
      userId: this.fbUser.uid,
      username: this.username,
      userEmail: this.userEmail,
      matchId: this.matchId,
      matchTitle: this.matchTitle,
      roomId: this.roomId,
      startedAtMs: this.startedAtMs,
      mimeType: activeMime,
      chunks: [...this.chunks],
      updatedAtMs: endedAtMs,
    });

    if (reason === 'offline' || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      this.setStatus('Stopped', 'Saved locally while offline; will auto-upload when back online.');
      await upsertRecordingMetadata(
        this.recordingId,
        {
          endedAtMs,
          durationSec,
          status: 'Stopped',
          sizeBytes: fullBlob.size,
          errorNote: 'Waiting for internet connection to finish secure cloud upload.',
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
      },
      false
    );

    try {
      const uploaded = await uploadRecordingBlobWithFallback(
        this.fbUser,
        this.recordingId,
        fullBlob,
        activeMime
      );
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
          errorNote: '',
        },
        false
      );
      await idbDeleteDraft(this.recordingId);
      this.setStatus('Saved');

      void recordUserActivity({
        userId: this.fbUser.uid,
        username: this.username,
        email: this.userEmail,
        eventType: 'screen_recording_saved',
        title: 'Screen Recording Saved Securely',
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
        title: 'Screen Recording Upload Pending/Failed',
        details: errMsg.slice(0, 300),
      });
    }
  }

  private setStatus(status: ScreenRecordingStatus, note?: string): void {
    this.status = status;
    this.onStatusChange?.(status, note);
  }
}

let recoveryInFlight = false;

/**
 * Recovers incomplete or offline screen recordings stored in IndexedDB after crash/disconnect/network return.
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
      // Only recover drafts older than 8 seconds so live streams aren't touched
      if (Date.now() - (draft.updatedAtMs || draft.startedAtMs) < 8000) continue;

      const blob = new Blob(draft.chunks || [], { type: draft.mimeType || 'video/webm' });
      if (blob.size <= 0) {
        await idbDeleteDraft(draft.id);
        continue;
      }

      const endedAtMs = draft.updatedAtMs || Date.now();
      const durationSec = Math.max(1, Math.round((endedAtMs - draft.startedAtMs) / 1000));

      try {
        await upsertRecordingMetadata(
          draft.id,
          {
            userId: draft.userId,
            username: draft.username || 'Player',
            userEmail: draft.userEmail || fbUser.email || `${draft.userId}@player.agbattle`,
            ...(draft.matchId ? { matchId: draft.matchId } : {}),
            ...(draft.matchTitle ? { matchTitle: draft.matchTitle } : {}),
            ...(draft.roomId ? { roomId: draft.roomId } : {}),
            startedAtMs: draft.startedAtMs,
            endedAtMs,
            durationSec,
            status: 'Uploading',
            mimeType: draft.mimeType || 'video/webm',
            sizeBytes: blob.size,
          },
          false
        );

        const uploaded = await uploadRecordingBlobWithFallback(
          fbUser,
          draft.id,
          blob,
          draft.mimeType || 'video/webm'
        );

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

/**
 * Fetches recording video bytes strictly using authenticated Firebase Storage SDK or Bearer API call (no public URLs).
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
  const res = await fetch(`/api/recordings/${encodeURIComponent(rec.id)}/media`, {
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
  if (!rec.storagePath) return;
  if (rec.storageProvider === 'firebase_storage') {
    await deleteObject(ref(storage, rec.storagePath)).catch(() => {});
    return;
  }
  await fetch(`/api/recordings/${encodeURIComponent(rec.id)}`, {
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
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : file.size / 150_000;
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
  matchId?: string;
  matchTitle?: string;
  roomId?: string;
  onStatusChange?: (status: ScreenRecordingStatus, note?: string) => void;
}): Promise<string> {
  const { fbUser, file, username, userEmail, matchId, matchTitle, roomId, onStatusChange } = params;
  if (!file || file.size <= 0) {
    throw new Error('Selected video file is empty.');
  }
  if (file.size > 145 * 1024 * 1024) {
    throw new Error('Recording file exceeds the 145 MB upload limit. Please trim or compress the clip.');
  }

  const lowerType = (file.type || '').toLowerCase();
  const isMp4 = lowerType.includes('mp4') || file.name.toLowerCase().endsWith('.mp4') || lowerType.includes('quicktime');
  const mimeType = isMp4 ? 'video/mp4' : 'video/webm';

  const recordingId = createScreenRecordingId(fbUser.uid);
  const nowMs = Date.now();
  const durationSec = await probeVideoDurationSec(file);
  const startedAtMs = Math.max(0, nowMs - durationSec * 1000);
  const cleanUsername = (username || 'Player').trim().slice(0, 60) || 'Player';
  const cleanEmail = (userEmail || fbUser.email || `${fbUser.uid}@player.agbattle`).trim().slice(0, 120);
  const cleanMatchId = (matchId || '').trim().slice(0, 80);
  const cleanMatchTitle = (matchTitle || '').trim().slice(0, 100);
  const cleanRoomId = (roomId || '').trim().slice(0, 60);

  onStatusChange?.('Uploading');
  await upsertRecordingMetadata(
    recordingId,
    {
      userId: fbUser.uid,
      username: cleanUsername,
      userEmail: cleanEmail,
      ...(cleanMatchId ? { matchId: cleanMatchId } : {}),
      ...(cleanMatchTitle ? { matchTitle: cleanMatchTitle } : {}),
      ...(cleanRoomId ? { roomId: cleanRoomId } : {}),
      startedAtMs,
      endedAtMs: nowMs,
      durationSec,
      status: 'Uploading',
      mimeType,
      sizeBytes: file.size,
    },
    true
  );

  try {
    const uploaded = await uploadRecordingBlobWithFallback(fbUser, recordingId, file, mimeType);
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
      title: 'Match Screen Recording Uploaded',
      details: `${durationSec}s · ${Math.max(1, Math.round(file.size / 1024))} KB${
        cleanMatchTitle ? ` · ${cleanMatchTitle}` : ''
      }`,
    });

    return recordingId;
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Screen recording upload failed.';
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
