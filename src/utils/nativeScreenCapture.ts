import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { User } from 'firebase/auth';
import { ref, uploadBytesResumable } from 'firebase/storage';
import { storage } from '../firebase';
import { isCapacitorNative, resolveApiUrl } from './capacitorBridge';

export interface NativeScreenRecordingStartResult {
  recordingId: string;
  startedAtMs: number;
  mimeType: string;
  captureSource: 'android_mediaprojection';
}

export interface NativeScreenRecordingStopResult {
  recordingId: string;
  filePath: string;
  sizeBytes: number;
  startedAtMs?: number;
  mimeType: string;
  chunkSizeBytes: number;
  totalChunks: number;
}

interface NativeReadChunkResult {
  base64: string;
  bytesRead: number;
  offset: number;
  totalSize: number;
  eof: boolean;
}

interface AGScreenCapturePlugin {
  isSupported(): Promise<{
    supported: boolean;
    platform: string;
    nativeMediaProjection: boolean;
  }>;
  getStatus(): Promise<{
    recording: boolean;
    recordingId?: string | null;
    startedAtMs?: number;
  }>;
  startScreenRecording(options: {
    recordingId: string;
    includeAudio?: boolean;
  }): Promise<NativeScreenRecordingStartResult>;
  stopScreenRecording(): Promise<NativeScreenRecordingStopResult>;
  readRecordingChunk(options: {
    recordingId: string;
    offset: number;
    length: number;
  }): Promise<NativeReadChunkResult>;
  deleteLocalRecording(options: { recordingId: string }): Promise<{ deleted: boolean }>;
  addListener(
    eventName: 'screenRecordingStoppedByOs',
    listenerFunc: (event: NativeScreenRecordingStopResult) => void
  ): Promise<PluginListenerHandle>;
}

const AGScreenCapture = registerPlugin<AGScreenCapturePlugin>('AGScreenCapture');

export function isNativeAndroidScreenCaptureAvailable(): boolean {
  try {
    return (
      isCapacitorNative() &&
      Capacitor.getPlatform() === 'android' &&
      Capacitor.isPluginAvailable('AGScreenCapture')
    );
  } catch {
    return false;
  }
}

export async function startNativeAndroidScreenRecording(
  recordingId: string,
  includeAudio = false
): Promise<NativeScreenRecordingStartResult> {
  if (!isNativeAndroidScreenCaptureAvailable()) {
    throw new Error('Native Android MediaProjection is unavailable on this platform.');
  }
  return AGScreenCapture.startScreenRecording({ recordingId, includeAudio });
}

export async function stopNativeAndroidScreenRecording(): Promise<NativeScreenRecordingStopResult> {
  if (!isNativeAndroidScreenCaptureAvailable()) {
    return {
      recordingId: '',
      filePath: '',
      sizeBytes: 0,
      mimeType: 'video/mp4',
      chunkSizeBytes: 1024 * 1024,
      totalChunks: 0,
    };
  }
  return AGScreenCapture.stopScreenRecording();
}

export async function addNativeScreenStopListener(
  callback: (event: NativeScreenRecordingStopResult) => void
): Promise<PluginListenerHandle | null> {
  if (!isNativeAndroidScreenCaptureAvailable()) return null;
  try {
    return await AGScreenCapture.addListener('screenRecordingStoppedByOs', callback);
  } catch {
    return null;
  }
}

export async function deleteNativeLocalRecording(recordingId: string): Promise<void> {
  if (!isNativeAndroidScreenCaptureAvailable() || !recordingId) return;
  await AGScreenCapture.deleteLocalRecording({ recordingId }).catch(() => {});
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = window.atob(base64);
  const len = binary.length;
  const buffer = new ArrayBuffer(len);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return buffer;
}

async function uploadNativeRecordingToFirebaseStorage(params: {
  fbUser: User;
  recordingId: string;
  sizeBytes: number;
  mimeType: string;
  safeChunkSize: number;
  totalChunks: number;
  onProgress?: (pct: number, chunksUploaded: number, chunksTotal: number) => void;
}): Promise<{ storageProvider: 'firebase_storage'; storagePath: string; totalChunks: number }> {
  const { fbUser, recordingId, sizeBytes, mimeType, safeChunkSize, totalChunks, onProgress } =
    params;

  const parts: ArrayBuffer[] = [];
  for (let idx = 0; idx < totalChunks; idx += 1) {
    const offset = idx * safeChunkSize;
    const length = Math.min(safeChunkSize, sizeBytes - offset);
    const readRes = await AGScreenCapture.readRecordingChunk({
      recordingId,
      offset,
      length,
    });
    const chunkBuffer = base64ToArrayBuffer(readRes.base64 || '');
    if (chunkBuffer.byteLength > 0) {
      parts.push(chunkBuffer);
    }
    const readPct = Math.min(35, Math.round(((idx + 1) / totalChunks) * 35));
    onProgress?.(readPct, idx + 1, totalChunks);
  }

  const blob = new Blob(parts, { type: mimeType || 'video/mp4' });
  if (blob.size <= 0) {
    throw new Error('Recorded Android gameplay video file is empty.');
  }

  const storagePath = `recordings/${fbUser.uid}/${recordingId}.mp4`;
  const storageRef = ref(storage, storagePath);

  await new Promise<void>((resolve, reject) => {
    const task = uploadBytesResumable(storageRef, blob, {
      contentType: mimeType || 'video/mp4',
    });
    task.on(
      'state_changed',
      (snap) => {
        const ratio = snap.totalBytes > 0 ? snap.bytesTransferred / snap.totalBytes : 0;
        const pct = Math.min(99, 35 + Math.round(ratio * 64));
        const chunkEst = Math.min(totalChunks, Math.max(0, Math.round(ratio * totalChunks)));
        onProgress?.(pct, chunkEst, totalChunks);
      },
      (err) => reject(err),
      () => resolve()
    );
  });

  onProgress?.(100, totalChunks, totalChunks);
  await deleteNativeLocalRecording(recordingId);
  return {
    storageProvider: 'firebase_storage',
    storagePath,
    totalChunks,
  };
}

/**
 * Streams a finalized native Android MP4 recording directly from app-private storage
 * in 1 MB chunks to the resumable server vault (or Firebase Storage on serverless deployments),
 * then deletes the local copy upon verification.
 */
export async function uploadNativeAndroidRecordingChunked(params: {
  fbUser: User;
  recordingId: string;
  sizeBytes: number;
  mimeType?: string;
  chunkSizeBytes?: number;
  onProgress?: (pct: number, chunksUploaded: number, chunksTotal: number) => void;
}): Promise<{
  storageProvider: 'server_vault' | 'firebase_storage';
  storagePath: string;
  totalChunks: number;
}> {
  const {
    fbUser,
    recordingId,
    sizeBytes,
    mimeType = 'video/mp4',
    chunkSizeBytes = 1024 * 1024,
    onProgress,
  } = params;

  if (!sizeBytes || sizeBytes <= 0) {
    throw new Error('Recorded Android gameplay video file is empty.');
  }

  const safeChunkSize = Math.max(256 * 1024, Math.min(2 * 1024 * 1024, chunkSizeBytes));
  const totalChunks = Math.max(1, Math.ceil(sizeBytes / safeChunkSize));
  const getToken = (force = false) => fbUser.getIdToken(force);

  let initRes: Response | null = null;
  try {
    const initToken = await getToken(false);
    initRes = await fetch(resolveApiUrl('/api/recordings/chunks/init'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${initToken}`,
      },
      body: JSON.stringify({
        recordingId,
        mimeType,
        recordingType: 'screen',
        totalChunks,
        totalBytes: sizeBytes,
      }),
    });
  } catch {
    initRes = null;
  }

  if (!initRes || initRes.status === 404 || initRes.status === 405 || initRes.status === 501) {
    return uploadNativeRecordingToFirebaseStorage({
      fbUser,
      recordingId,
      sizeBytes,
      mimeType,
      safeChunkSize,
      totalChunks,
      onProgress,
    });
  }

  if (!initRes.ok) {
    const errJson = (await initRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(errJson.error || `Failed to initialize chunked upload (${initRes.status}).`);
  }

  const initData = (await initRes.json()) as { uploadedChunks?: number[] };
  const uploadedSet = new Set<number>(
    Array.isArray(initData.uploadedChunks) ? initData.uploadedChunks : []
  );

  let completedChunks = uploadedSet.size;
  onProgress?.(Math.min(99, Math.round((completedChunks / totalChunks) * 100)), completedChunks, totalChunks);

  for (let idx = 0; idx < totalChunks; idx += 1) {
    if (uploadedSet.has(idx)) continue;

    const offset = idx * safeChunkSize;
    const length = Math.min(safeChunkSize, sizeBytes - offset);
    const readRes = await AGScreenCapture.readRecordingChunk({
      recordingId,
      offset,
      length,
    });

    const chunkBuffer = base64ToArrayBuffer(readRes.base64 || '');
    if (chunkBuffer.byteLength <= 0) {
      throw new Error(`Chunk ${idx + 1} could not be read from device storage.`);
    }

    let uploaded = false;
    let lastErr: Error | null = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const token = await getToken(attempt > 0);
        const chunkRes = await fetch(
          resolveApiUrl(`/api/recordings/chunks/${encodeURIComponent(recordingId)}/${idx}`),
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/octet-stream',
            },
            body: chunkBuffer,
          }
        );
        if (!chunkRes.ok) {
          const errJson = (await chunkRes.json().catch(() => ({}))) as { error?: string };
          throw new Error(errJson.error || `Chunk ${idx + 1} upload failed (${chunkRes.status}).`);
        }
        uploaded = true;
        break;
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error('Chunk upload failed.');
        await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
      }
    }

    if (!uploaded) {
      throw lastErr || new Error(`Chunk ${idx + 1} failed after retries.`);
    }

    completedChunks += 1;
    onProgress?.(
      Math.min(99, Math.round((completedChunks / totalChunks) * 100)),
      completedChunks,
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
        mimeType,
        recordingType: 'screen',
      }),
    }
  );

  if (!completeRes.ok) {
    const errJson = (await completeRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(errJson.error || `Failed to finalize recording (${completeRes.status}).`);
  }

  const completeData = (await completeRes.json()) as { storagePath?: string };
  onProgress?.(100, totalChunks, totalChunks);

  // Clean up local temporary MP4 after verified cloud persistence
  await deleteNativeLocalRecording(recordingId);

  return {
    storageProvider: 'server_vault',
    storagePath: completeData.storagePath || `vault://${fbUser.uid}/${recordingId}`,
    totalChunks,
  };
}
