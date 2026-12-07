export function readCompressedImage(file: File, maxWidth = 760): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = (ev) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        const tryEncode = (targetWidth: number, quality: number): string => {
          const scale = Math.min(1, targetWidth / Math.max(1, img.width), 1280 / Math.max(1, img.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            throw new Error('Canvas context unavailable');
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          return canvas.toDataURL('image/jpeg', quality);
        };

        try {
          const attempts: Array<[number, number]> = [
            [maxWidth, 0.75],
            [maxWidth, 0.58],
            [Math.min(maxWidth, 560), 0.5],
            [Math.min(maxWidth, 420), 0.42],
          ];
          let result = '';
          for (const [w, q] of attempts) {
            result = tryEncode(w, q);
            if (result.length <= 380000) {
              resolve(result);
              return;
            }
          }
          resolve(result);
        } catch (err) {
          reject(err instanceof Error ? err : new Error('Failed to process image'));
        }
      };
      img.src = String(ev.target?.result || '');
    };
    reader.readAsDataURL(file);
  });
}

const ALLOWED_BANNER_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

export function readCroppedImage(
  file: File,
  targetWidth: number,
  targetHeight: number,
  maxLength = 300000
): Promise<string> {
  return new Promise((resolve, reject) => {
    const mime = (file.type || '').toLowerCase();
    const extAllowed = /\.(jpe?g|png|webp)$/i.test(file.name || '');
    if (mime && !ALLOWED_BANNER_MIMES.has(mime)) {
      reject(new Error('Unsupported format. Upload JPG, JPEG, PNG, or WEBP image.'));
      return;
    }
    if (!mime && !extAllowed) {
      reject(new Error('Unsupported file type. Upload JPG, JPEG, PNG, or WEBP image.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = (ev) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid or corrupted image file'));
      img.onload = () => {
        const encode = (scaleFactor: number, quality: number): string => {
          const outW = Math.max(64, Math.round(targetWidth * scaleFactor));
          const outH = Math.max(64, Math.round(targetHeight * scaleFactor));
          const canvas = document.createElement('canvas');
          canvas.width = outW;
          canvas.height = outH;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Canvas context unavailable');

          const srcRatio = img.width / Math.max(1, img.height);
          const dstRatio = outW / outH;
          let sx = 0;
          let sy = 0;
          let sw = img.width;
          let sh = img.height;
          if (srcRatio > dstRatio) {
            sw = img.height * dstRatio;
            sx = (img.width - sw) / 2;
          } else {
            sh = img.width / dstRatio;
            sy = (img.height - sh) / 2;
          }
          ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
          const outMime = mime === 'image/png' ? 'image/webp' : 'image/jpeg';
          const out = canvas.toDataURL(outMime, quality);
          return out.startsWith('data:image/webp') || out.startsWith('data:image/jpeg')
            ? out
            : canvas.toDataURL('image/jpeg', quality);
        };

        try {
          const attempts: Array<[number, number]> = [
            [1, 0.84],
            [1, 0.72],
            [0.85, 0.65],
            [0.7, 0.58],
            [0.55, 0.5],
          ];
          let encoded = '';
          for (const [sf, q] of attempts) {
            encoded = encode(sf, q);
            if (encoded.length <= maxLength) {
              resolve(encoded);
              return;
            }
          }
          resolve(encoded);
        } catch (err) {
          reject(err instanceof Error ? err : new Error('Failed to crop and process image'));
        }
      };
      img.src = String(ev.target?.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export function modeToBannerId(mode: string): string {
  return mode.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

export function makeRefCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'AG';
  for (let i = 0; i < 5; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function formatFirestoreTime(ts?: { toDate?: () => Date } | null): string {
  if (!ts || typeof ts.toDate !== 'function') return 'Just now';
  return ts.toDate().toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatRelativeTimeAgo(ms?: number | null, nowMs = Date.now()): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return 'Never';
  const diffSec = Math.max(0, Math.floor((nowMs - ms) / 1000));
  if (diffSec < 60) return 'Just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} ${mins === 1 ? 'minute' : 'minutes'} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}
