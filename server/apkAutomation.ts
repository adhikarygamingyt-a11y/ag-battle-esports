import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import zlib from 'node:zlib';

const MAX_APK_DOWNLOAD_BYTES = 150 * 1024 * 1024; // 150 MB
const MAX_REDIRECTS = 5;
const MAX_MANIFEST_UNCOMPRESSED_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_CERT_ENTRY_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_ZIP_ENTRIES = 65535;
const DEFAULT_PACKAGE_NAME = 'com.agbattle.app';

export interface ValidatedRemoteUrl {
  url: URL;
  hostname: string;
  resolvedIps: string[];
}

export interface SafeHeadResult {
  ok: boolean;
  status: number;
  finalUrl: string;
  sizeBytes: number;
  contentType: string;
  redirects: number;
}

export interface SafeDownloadResult {
  buffer: Buffer;
  finalUrl: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  redirects: number;
}

export interface ApkInspectionResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  packageName: string;
  versionName: string;
  versionCode: number;
  sha256: string;
  sizeBytes: number;
  entryCount: number;
  hasAndroidManifest: boolean;
  hasDex: boolean;
  signingSchemes: string[];
  signingCertSha256: string;
  signingCertSha256List: string[];
  signingCertMatchesOfficial: boolean | null;
}

interface ZipCentralEntry {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

export function normalizeCertFingerprint(raw: string): string {
  return String(raw || '')
    .replace(/[^a-fA-F0-9]/g, '')
    .toUpperCase();
}

export function formatCertFingerprintColons(hex64: string): string {
  const clean = normalizeCertFingerprint(hex64);
  if (clean.length !== 64) return clean;
  return clean.match(/.{2}/g)?.join(':') || clean;
}

export function isPrivateOrReservedIp(ipRaw: string): boolean {
  const ip = ipRaw.trim().toLowerCase();
  const ver = net.isIP(ip);
  if (ver === 4) {
    const parts = ip.split('.').map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a === 127) return true; // Loopback 127.0.0.0/8
    if (a === 169 && b === 254) return true; // Link-local / Cloud metadata 169.254.0.0/16
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 0 && (parts[2] === 0 || parts[2] === 2)) return true;
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }

  if (ver === 6) {
    // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1 or ::ffff:7f00:1
    const mappedDotted = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
    if (mappedDotted) {
      return isPrivateOrReservedIp(mappedDotted[1]);
    }
    const mappedHex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16);
      const lo = parseInt(mappedHex[2], 16);
      const dotted = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isPrivateOrReservedIp(dotted);
    }
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // ULA fc00::/7
    if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
      return true; // Link-local fe80::/10
    }
    if (ip.startsWith('ff')) return true; // Multicast
    if (ip.startsWith('2001:db8:')) return true; // Documentation
    if (ip.startsWith('64:ff9b:')) return true; // NAT64
    return false;
  }

  return true;
}

function isBlockedHostnameLiteral(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!lower) return true;
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === 'metadata.google.internal' ||
    lower === 'metadata'
  ) {
    return true;
  }
  // Block single-label hosts or integer/hex IP encodings (e.g., http://2130706433)
  if (!lower.includes('.') && net.isIP(lower.replace(/^\[|\]$/g, '')) === 0) {
    return true;
  }
  if (/^\d+$/.test(lower) || /^0x[0-9a-f]+$/i.test(lower)) {
    return true;
  }
  return false;
}

export async function validatePublicHttpsUrl(
  rawUrl: string,
  options?: { skipDnsLookup?: boolean }
): Promise<ValidatedRemoteUrl> {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || trimmed.length > 1000) {
    throw new Error('APK URL must be a valid public HTTPS URL.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('APK URL is malformed.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Only secure HTTPS APK download URLs are permitted.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('APK URLs must not contain embedded credentials.');
  }

  const rawHost = parsed.hostname.replace(/^\[|\]$/g, '').trim().toLowerCase();
  if (isBlockedHostnameLiteral(rawHost)) {
    throw new Error('APK URL host is not allowed (private or local address blocked).');
  }

  if (net.isIP(rawHost) !== 0) {
    if (isPrivateOrReservedIp(rawHost)) {
      throw new Error('APK URL cannot target a private, loopback, or reserved IP address.');
    }
    return { url: parsed, hostname: rawHost, resolvedIps: [rawHost] };
  }

  if (options?.skipDnsLookup) {
    return { url: parsed, hostname: rawHost, resolvedIps: [] };
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await dns.lookup(rawHost, { all: true, verbatim: true });
  } catch {
    throw new Error(`Could not resolve APK host "${rawHost}".`);
  }

  if (!records.length) {
    throw new Error(`APK host "${rawHost}" returned no DNS records.`);
  }

  const resolvedIps: string[] = [];
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error(
        `APK URL host "${rawHost}" resolves to a blocked private/internal IP address.`
      );
    }
    resolvedIps.push(rec.address);
  }

  return { url: parsed, hostname: rawHost, resolvedIps };
}

async function fetchWithSafeRedirects(
  rawUrl: string,
  init: RequestInit,
  timeoutMs: number
): Promise<{ response: globalThis.Response; finalUrl: string; redirects: number }> {
  let currentUrl = rawUrl;
  let redirects = 0;

  while (true) {
    const validated = await validatePublicHttpsUrl(currentUrl);
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    let response: globalThis.Response;
    try {
      response = await fetch(validated.url.toString(), {
        ...init,
        redirect: 'manual',
        signal: ac.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error('Remote APK server timed out.');
      }
      throw err;
    }

    if (response.status >= 300 && response.status < 400) {
      clearTimeout(timer);
      const location = response.headers.get('location');
      if (!location) {
        throw new Error(`Redirect response (${response.status}) missing Location header.`);
      }
      if (redirects >= MAX_REDIRECTS) {
        throw new Error('APK URL exceeded maximum allowed redirects.');
      }
      currentUrl = new URL(location, validated.url).toString();
      redirects += 1;
      continue;
    }

    // Attach cleanup for caller if needed via returning after clearing only on non-streamed responses
    // For streamed bodies caller reads quickly; keep timer clearable by wrapping response? Better: return timer too.
    clearTimeout(timer);
    return { response, finalUrl: validated.url.toString(), redirects };
  }
}

export async function safeFetchApkHead(rawUrl: string, timeoutMs = 8000): Promise<SafeHeadResult> {
  let result = await fetchWithSafeRedirects(
    rawUrl,
    { method: 'HEAD', headers: { 'User-Agent': 'AG-BATTLE-Updater/1.0' } },
    timeoutMs
  );

  // Some object stores/CDNs block HEAD; retry safely with a 1-byte Range GET
  if (!result.response.ok && (result.response.status === 405 || result.response.status === 403)) {
    result = await fetchWithSafeRedirects(
      result.finalUrl,
      {
        method: 'GET',
        headers: {
          Range: 'bytes=0-0',
          'User-Agent': 'AG-BATTLE-Updater/1.0',
        },
      },
      timeoutMs
    );
  }

  let sizeBytes = 0;
  const contentRange = result.response.headers.get('content-range');
  if (contentRange) {
    const match = contentRange.match(/\/(\d+)$/);
    if (match) sizeBytes = Number(match[1]) || 0;
  }
  if (!sizeBytes) {
    const cl = Number(result.response.headers.get('content-length') || 0);
    if (Number.isFinite(cl) && cl > 0) sizeBytes = cl;
  }

  // Close unused body cleanly
  try {
    await result.response.body?.cancel();
  } catch {
    // Ignore cancel errors
  }

  return {
    ok: result.response.ok || result.response.status === 206,
    status: result.response.status,
    finalUrl: result.finalUrl,
    sizeBytes,
    contentType: result.response.headers.get('content-type') || '',
    redirects: result.redirects,
  };
}

export async function safeDownloadApkBuffer(
  rawUrl: string,
  options?: { maxBytes?: number; timeoutMs?: number }
): Promise<SafeDownloadResult> {
  const maxBytes = options?.maxBytes ?? MAX_APK_DOWNLOAD_BYTES;
  const timeoutMs = options?.timeoutMs ?? 60000;

  let currentUrl = rawUrl;
  let redirects = 0;

  while (true) {
    const validated = await validatePublicHttpsUrl(currentUrl);
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);

    try {
      const response = await fetch(validated.url.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': 'AG-BATTLE-Updater/1.0',
          Accept: 'application/vnd.android.package-archive,application/octet-stream,*/*',
        },
        signal: ac.signal,
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        try {
          await response.body?.cancel();
        } catch {
          // Ignore
        }
        if (!location) {
          throw new Error(`Redirect (${response.status}) missing Location header.`);
        }
        if (redirects >= MAX_REDIRECTS) {
          throw new Error('APK URL exceeded maximum redirect limit.');
        }
        currentUrl = new URL(location, validated.url).toString();
        redirects += 1;
        continue;
      }

      if (!response.ok) {
        try {
          await response.body?.cancel();
        } catch {
          // Ignore
        }
        throw new Error(`Failed to download APK (HTTP ${response.status}).`);
      }

      const declaredSize = Number(response.headers.get('content-length') || 0);
      if (Number.isFinite(declaredSize) && declaredSize > maxBytes) {
        try {
          await response.body?.cancel();
        } catch {
          // Ignore
        }
        throw new Error(`APK exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`);
      }

      const reader = response.body?.getReader();
      if (!reader) {
        throw new Error('Remote server returned an empty response body.');
      }

      const chunks: Buffer[] = [];
      let totalBytes = 0;
      const hash = crypto.createHash('sha256');

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(
            `APK download exceeded maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`
          );
        }
        const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
        chunks.push(buf);
        hash.update(buf);
      }

      if (totalBytes < 1024) {
        throw new Error('Downloaded file is too small to be a valid Android APK.');
      }

      return {
        buffer: Buffer.concat(chunks, totalBytes),
        finalUrl: validated.url.toString(),
        contentType: response.headers.get('content-type') || '',
        sizeBytes: totalBytes,
        sha256: hash.digest('hex'),
        redirects,
      };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error('APK download timed out before completing.');
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}

function findEocdOffset(buffer: Buffer): number {
  const minEocdSize = 22;
  const maxCommentSize = 65535;
  const start = Math.max(0, buffer.length - minEocdSize - maxCommentSize);
  for (let i = buffer.length - minEocdSize; i >= start; i -= 1) {
    if (
      buffer[i] === 0x50 &&
      buffer[i + 1] === 0x4b &&
      buffer[i + 2] === 0x05 &&
      buffer[i + 3] === 0x06
    ) {
      return i;
    }
  }
  return -1;
}

function parseZipCentralDirectory(buffer: Buffer): {
  entries: ZipCentralEntry[];
  cdOffset: number;
} {
  const eocdOffset = findEocdOffset(buffer);
  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP/APK structure: End of Central Directory not found.');
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error('ZIP/APK contains too many entries.');
  }
  if (cdOffset + cdSize > buffer.length || cdOffset < 0) {
    throw new Error('Corrupt ZIP/APK Central Directory bounds.');
  }

  const entries: ZipCentralEntry[] = [];
  let cursor = cdOffset;
  for (let i = 0; i < totalEntries && cursor + 46 <= buffer.length; i += 1) {
    const sig = buffer.readUInt32LE(cursor);
    if (sig !== 0x02014b50) break;

    const compressionMethod = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const fileNameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);

    const nameStart = cursor + 46;
    const nameEnd = nameStart + fileNameLen;
    if (nameEnd > buffer.length) break;

    const name = buffer.subarray(nameStart, nameEnd).toString('utf8');
    entries.push({
      name,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });

    cursor = nameEnd + extraLen + commentLen;
  }

  return { entries, cdOffset };
}

function readZipEntryData(buffer: Buffer, entry: ZipCentralEntry, maxOutputBytes: number): Buffer {
  if (entry.uncompressedSize > maxOutputBytes) {
    throw new Error(`APK entry "${entry.name}" exceeds allowed inspection size.`);
  }
  const offset = entry.localHeaderOffset;
  if (offset < 0 || offset + 30 > buffer.length) {
    throw new Error(`Invalid local file header offset for "${entry.name}".`);
  }
  const sig = buffer.readUInt32LE(offset);
  if (sig !== 0x04034b50) {
    throw new Error(`Invalid local file header signature for "${entry.name}".`);
  }

  const fileNameLen = buffer.readUInt16LE(offset + 26);
  const extraLen = buffer.readUInt16LE(offset + 28);
  const dataStart = offset + 30 + fileNameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > buffer.length) {
    throw new Error(`Truncated data for APK entry "${entry.name}".`);
  }

  const rawSlice = buffer.subarray(dataStart, dataEnd);
  if (entry.compressionMethod === 0) {
    return Buffer.from(rawSlice);
  }
  if (entry.compressionMethod === 8) {
    return zlib.inflateRawSync(rawSlice, { maxOutputLength: maxOutputBytes });
  }
  throw new Error(`Unsupported ZIP compression method (${entry.compressionMethod}) for "${entry.name}".`);
}

function readAxmlStringPool(buf: Buffer, chunkOffset: number): string[] {
  const chunkSize = buf.readUInt32LE(chunkOffset + 4);
  const stringCount = buf.readUInt32LE(chunkOffset + 8);
  const flags = buf.readUInt32LE(chunkOffset + 16);
  const stringsStart = buf.readUInt32LE(chunkOffset + 20);
  const isUtf8 = (flags & (1 << 8)) !== 0;

  const offsetsBase = chunkOffset + 28;
  const stringsBase = chunkOffset + stringsStart;
  const chunkEnd = Math.min(buf.length, chunkOffset + chunkSize);
  const result: string[] = [];

  for (let i = 0; i < stringCount; i += 1) {
    if (offsetsBase + i * 4 + 4 > chunkEnd) break;
    const rel = buf.readUInt32LE(offsetsBase + i * 4);
    let pos = stringsBase + rel;
    if (pos >= chunkEnd) {
      result.push('');
      continue;
    }

    if (isUtf8) {
      // Skip UTF-16 char length (1 or 2 bytes)
      let len16 = buf[pos++];
      if ((len16 & 0x80) !== 0) {
        pos += 1;
      }
      // Read UTF-8 byte length (1 or 2 bytes)
      if (pos >= chunkEnd) {
        result.push('');
        continue;
      }
      let byteLen = buf[pos++];
      if ((byteLen & 0x80) !== 0 && pos < chunkEnd) {
        byteLen = ((byteLen & 0x7f) << 8) | buf[pos++];
      }
      const end = Math.min(chunkEnd, pos + byteLen);
      result.push(buf.subarray(pos, end).toString('utf8'));
    } else {
      if (pos + 2 > chunkEnd) {
        result.push('');
        continue;
      }
      let charLen = buf.readUInt16LE(pos);
      pos += 2;
      if ((charLen & 0x8000) !== 0 && pos + 2 <= chunkEnd) {
        charLen = ((charLen & 0x7fff) << 16) | buf.readUInt16LE(pos);
        pos += 2;
      }
      const byteLen = charLen * 2;
      const end = Math.min(chunkEnd, pos + byteLen);
      result.push(buf.subarray(pos, end).toString('utf16le'));
    }
  }

  return result;
}

export function parseAndroidManifestAxml(axmlBuf: Buffer): {
  packageName: string;
  versionName: string;
  versionCode: number;
} {
  let packageName = '';
  let versionName = '';
  let versionCode = 0;

  if (axmlBuf.length < 16) return { packageName, versionName, versionCode };
  const fileType = axmlBuf.readUInt16LE(0);
  if (fileType !== 0x0003) {
    // Plain UTF-8 XML fallback (unlikely in compiled APKs, helpful for tests)
    const text = axmlBuf.toString('utf8');
    if (text.includes('<manifest')) {
      packageName = text.match(/package\s*=\s*["']([^"']+)["']/)?.[1] || '';
      versionName = text.match(/android:versionName\s*=\s*["']([^"']+)["']/)?.[1] || '';
      const vc = text.match(/android:versionCode\s*=\s*["'](\d+)["']/)?.[1];
      versionCode = vc ? Number(vc) : 0;
    }
    return { packageName, versionName, versionCode };
  }

  let strings: string[] = [];
  let resourceIds: number[] = [];
  let offset = axmlBuf.readUInt16LE(2); // header size (normally 8)

  while (offset + 8 <= axmlBuf.length) {
    const chunkType = axmlBuf.readUInt16LE(offset);
    const chunkSize = axmlBuf.readUInt32LE(offset + 4);
    if (chunkSize < 8 || offset + chunkSize > axmlBuf.length) break;

    if (chunkType === 0x0001) {
      strings = readAxmlStringPool(axmlBuf, offset);
    } else if (chunkType === 0x0180) {
      const count = Math.floor((chunkSize - 8) / 4);
      resourceIds = [];
      for (let i = 0; i < count; i += 1) {
        resourceIds.push(axmlBuf.readUInt32LE(offset + 8 + i * 4));
      }
    } else if (chunkType === 0x0102) {
      // RES_XML_START_ELEMENT_TYPE
      if (offset + 36 <= axmlBuf.length) {
        const nameIdx = axmlBuf.readInt32LE(offset + 20);
        const elementName = strings[nameIdx] || '';
        const attrStart = axmlBuf.readUInt16LE(offset + 24);
        const attrSize = axmlBuf.readUInt16LE(offset + 26);
        const attrCount = axmlBuf.readUInt16LE(offset + 28);

        if (elementName === 'manifest') {
          let attrPos = offset + 16 + attrStart;
          for (let i = 0; i < attrCount && attrPos + attrSize <= offset + chunkSize; i += 1) {
            const attrNameIdx = axmlBuf.readInt32LE(attrPos + 4);
            const rawValueIdx = axmlBuf.readInt32LE(attrPos + 8);
            const dataType = axmlBuf[attrPos + 15];
            const dataVal = axmlBuf.readUInt32LE(attrPos + 16);
            const attrName = strings[attrNameIdx] || '';
            const resId = attrNameIdx >= 0 && attrNameIdx < resourceIds.length ? resourceIds[attrNameIdx] : 0;

            const resolveStringVal = (): string => {
              if (rawValueIdx >= 0 && rawValueIdx < strings.length) return strings[rawValueIdx];
              if (dataType === 0x03 && dataVal < strings.length) return strings[dataVal];
              return '';
            };

            if (attrName === 'package') {
              packageName = resolveStringVal().trim();
            } else if (attrName === 'versionName' || resId === 0x0101021c) {
              const s = resolveStringVal().trim();
              if (s) versionName = s;
              else if (dataType === 0x10 || dataType === 0x11) versionName = String(dataVal);
            } else if (attrName === 'versionCode' || resId === 0x0101021b) {
              if (dataType === 0x10 || dataType === 0x11) {
                versionCode = dataVal;
              } else {
                const s = resolveStringVal();
                const parsed = Number(s);
                if (Number.isFinite(parsed) && parsed > 0) versionCode = Math.floor(parsed);
              }
            }
            attrPos += attrSize;
          }
          break;
        }
      }
    }

    offset += chunkSize;
  }

  return { packageName, versionName, versionCode };
}

function readDerElementLength(buf: Buffer, pos: number): { totalLen: number } | null {
  if (pos + 2 > buf.length) return null;
  if (buf[pos] !== 0x30) return null; // ASN.1 SEQUENCE tag
  const first = buf[pos + 1];
  if ((first & 0x80) === 0) {
    return { totalLen: 2 + first };
  }
  const lenBytes = first & 0x7f;
  if (lenBytes === 0 || lenBytes > 4 || pos + 2 + lenBytes > buf.length) return null;
  let contentLen = 0;
  for (let i = 0; i < lenBytes; i += 1) {
    contentLen = (contentLen << 8) | buf[pos + 2 + i];
  }
  return { totalLen: 2 + lenBytes + contentLen };
}

function tryCertSha256(derCandidate: Buffer): string | null {
  try {
    const cert = new crypto.X509Certificate(derCandidate);
    const fp = normalizeCertFingerprint(cert.fingerprint256);
    return fp.length === 64 ? fp : null;
  } catch {
    return null;
  }
}

function extractCertsFromPkcs7(pkcs7Buf: Buffer): string[] {
  const found = new Set<string>();
  // X.509 certificates inside PKCS#7 SignedData are DER SEQUENCEs (0x30 0x82 xx xx ...).
  for (let i = 0; i + 16 < pkcs7Buf.length; i += 1) {
    if (pkcs7Buf[i] === 0x30 && (pkcs7Buf[i + 1] === 0x82 || pkcs7Buf[i + 1] === 0x81)) {
      const parsed = readDerElementLength(pkcs7Buf, i);
      if (!parsed || parsed.totalLen < 200 || parsed.totalLen > 16384) continue;
      if (i + parsed.totalLen > pkcs7Buf.length) continue;
      const fp = tryCertSha256(pkcs7Buf.subarray(i, i + parsed.totalLen));
      if (fp) {
        found.add(fp);
        i += parsed.totalLen - 1;
      }
    }
  }
  return Array.from(found);
}

function extractCertsFromApkSigningBlock(
  buffer: Buffer,
  cdOffset: number
): { certs: string[]; schemes: string[] } {
  const certs = new Set<string>();
  const schemes: string[] = [];
  if (cdOffset < 32 || cdOffset > buffer.length) {
    return { certs: [], schemes };
  }
  const magic = buffer.subarray(cdOffset - 16, cdOffset).toString('ascii');
  if (magic !== 'APK Sig Block 42') {
    return { certs: [], schemes };
  }

  const sizeEndLow = buffer.readUInt32LE(cdOffset - 24);
  const sizeEndHigh = buffer.readUInt32LE(cdOffset - 20);
  if (sizeEndHigh !== 0 || sizeEndLow < 24 || sizeEndLow > cdOffset) {
    return { certs: [], schemes };
  }
  const blockStart = cdOffset - sizeEndLow - 8;
  if (blockStart < 0) return { certs: [], schemes };

  const sizeStartLow = buffer.readUInt32LE(blockStart);
  const sizeStartHigh = buffer.readUInt32LE(blockStart + 4);
  if (sizeStartHigh !== 0 || sizeStartLow !== sizeEndLow) {
    return { certs: [], schemes };
  }

  let cursor = blockStart + 8;
  const pairsEnd = cdOffset - 24;
  while (cursor + 12 <= pairsEnd) {
    const pairLenLow = buffer.readUInt32LE(cursor);
    const pairLenHigh = buffer.readUInt32LE(cursor + 4);
    if (pairLenHigh !== 0 || pairLenLow < 4) break;
    const id = buffer.readUInt32LE(cursor + 8);
    const valStart = cursor + 12;
    const valEnd = valStart + pairLenLow - 4;
    if (valEnd > pairsEnd) break;

    if (id === 0x7109871a || id === 0xf05368c0) {
      schemes.push(id === 0x7109871a ? 'v2' : 'v3');
      const block = buffer.subarray(valStart, valEnd);
      // Safely locate length-prefixed signers -> signedData -> digests -> certificates
      try {
        if (block.length >= 16) {
          let p = 0;
          const signersLen = block.readUInt32LE(p);
          p += 4;
          const signersEnd = Math.min(block.length, p + signersLen);
          while (p + 4 <= signersEnd) {
            const signerLen = block.readUInt32LE(p);
            p += 4;
            const signerEnd = Math.min(signersEnd, p + signerLen);
            if (p + 4 <= signerEnd) {
              const signedDataLen = block.readUInt32LE(p);
              p += 4;
              const sdEnd = Math.min(signerEnd, p + signedDataLen);
              let s = p;
              // Skip digests sequence
              if (s + 4 <= sdEnd) {
                const digestsLen = block.readUInt32LE(s);
                s += 4 + digestsLen;
              }
              // Certificates sequence
              if (s + 4 <= sdEnd) {
                const certsLen = block.readUInt32LE(s);
                s += 4;
                const certsEnd = Math.min(sdEnd, s + certsLen);
                while (s + 4 <= certsEnd) {
                  const certLen = block.readUInt32LE(s);
                  s += 4;
                  if (s + certLen > certsEnd) break;
                  const fp = tryCertSha256(block.subarray(s, s + certLen));
                  if (fp) certs.add(fp);
                  s += certLen;
                }
              }
            }
            p = signerEnd;
          }
        }
      } catch {
        // Fallback silently; caller sees empty cert list if unparseable
      }
    }

    cursor = valEnd;
  }

  return { certs: Array.from(certs), schemes };
}

export function inspectApkBuffer(
  buffer: Buffer,
  options?: { expectedPackageName?: string; allowedCertSha256?: string[] }
): ApkInspectionResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const expectedPkg = (options?.expectedPackageName || DEFAULT_PACKAGE_NAME).trim();
  const allowedNorm = (options?.allowedCertSha256 || [])
    .map(normalizeCertFingerprint)
    .filter((s) => s.length === 64);

  const emptyResult: ApkInspectionResult = {
    valid: false,
    errors,
    warnings,
    packageName: '',
    versionName: '',
    versionCode: 0,
    sha256,
    sizeBytes: buffer.length,
    entryCount: 0,
    hasAndroidManifest: false,
    hasDex: false,
    signingSchemes: [],
    signingCertSha256: '',
    signingCertSha256List: [],
    signingCertMatchesOfficial: null,
  };

  if (!Buffer.isBuffer(buffer) || buffer.length < 1024) {
    errors.push('File is too small to be a valid Android APK.');
    return emptyResult;
  }
  if (buffer[0] !== 0x50 || buffer[1] !== 0x4b || buffer[2] !== 0x03 || buffer[3] !== 0x04) {
    errors.push('File signature is invalid (expected Android APK ZIP archive).');
    return emptyResult;
  }

  let entries: ZipCentralEntry[];
  let cdOffset: number;
  try {
    const parsed = parseZipCentralDirectory(buffer);
    entries = parsed.entries;
    cdOffset = parsed.cdOffset;
  } catch (err) {
    errors.push(err instanceof Error ? err.message : 'Corrupt APK archive.');
    return emptyResult;
  }

  emptyResult.entryCount = entries.length;
  const manifestEntry = entries.find((e) => e.name === 'AndroidManifest.xml');
  const hasDex = entries.some((e) => /^classes\d*\.dex$/.test(e.name));
  emptyResult.hasAndroidManifest = Boolean(manifestEntry);
  emptyResult.hasDex = hasDex;

  if (!manifestEntry) {
    errors.push('Archive is missing AndroidManifest.xml and is not a valid APK.');
    return emptyResult;
  }
  if (!hasDex) {
    warnings.push('No classes.dex entry detected in APK archive.');
  }

  try {
    const manifestBuf = readZipEntryData(buffer, manifestEntry, MAX_MANIFEST_UNCOMPRESSED_BYTES);
    const parsedManifest = parseAndroidManifestAxml(manifestBuf);
    emptyResult.packageName = parsedManifest.packageName;
    emptyResult.versionName = parsedManifest.versionName;
    emptyResult.versionCode = parsedManifest.versionCode;
  } catch (err) {
    warnings.push(
      `Could not parse AndroidManifest.xml: ${err instanceof Error ? err.message : 'unknown error'}`
    );
  }

  if (emptyResult.packageName && expectedPkg && emptyResult.packageName !== expectedPkg) {
    errors.push(
      `APK package mismatch: expected "${expectedPkg}", found "${emptyResult.packageName}".`
    );
  } else if (!emptyResult.packageName) {
    errors.push('Could not extract Android packageName from AndroidManifest.xml.');
  }

  // Extract signing certificates (v2/v3 block + v1 META-INF)
  const certSet = new Set<string>();
  const schemeSet = new Set<string>();

  const v2v3 = extractCertsFromApkSigningBlock(buffer, cdOffset);
  for (const s of v2v3.schemes) schemeSet.add(s);
  for (const c of v2v3.certs) certSet.add(c);

  const metaInfCertEntries = entries.filter((e) =>
    /^META-INF\/[^/]+\.(RSA|DSA|EC)$/i.test(e.name)
  );
  if (metaInfCertEntries.length > 0) {
    schemeSet.add('v1');
    for (const certEntry of metaInfCertEntries.slice(0, 4)) {
      try {
        const pkcs7 = readZipEntryData(buffer, certEntry, MAX_CERT_ENTRY_BYTES);
        for (const c of extractCertsFromPkcs7(pkcs7)) {
          certSet.add(c);
        }
      } catch {
        warnings.push(`Could not read signature file ${certEntry.name}.`);
      }
    }
  }

  const certList = Array.from(certSet);
  emptyResult.signingSchemes = Array.from(schemeSet);
  emptyResult.signingCertSha256List = certList;
  emptyResult.signingCertSha256 = certList[0] ? formatCertFingerprintColons(certList[0]) : '';

  if (allowedNorm.length > 0) {
    if (certList.length === 0) {
      emptyResult.signingCertMatchesOfficial = false;
      errors.push('APK signing certificate could not be extracted to verify official authenticity.');
    } else {
      const matched = certList.some((fp) => allowedNorm.includes(fp));
      emptyResult.signingCertMatchesOfficial = matched;
      if (!matched) {
        errors.push(
          'APK signing certificate SHA-256 does not match the official AG BATTLE signing key.'
        );
      }
    }
  } else if (certList.length === 0) {
    warnings.push('No signing certificate found (debug/unsigned APK).');
  }

  emptyResult.valid = errors.length === 0;
  return emptyResult;
}

export function verifyHmacSha256Signature(
  payload: string | Buffer,
  signatureHeader: string | undefined,
  secret: string | undefined
): boolean {
  const cleanSecret = String(secret || '').trim();
  const cleanHeader = String(signatureHeader || '').trim();
  if (!cleanSecret || !cleanHeader) return false;

  const providedHex = cleanHeader.replace(/^sha256=/i, '').trim();
  if (!/^[a-fA-F0-9]{64}$/.test(providedHex)) return false;

  const expectedHex = crypto
    .createHmac('sha256', cleanSecret)
    .update(payload)
    .digest('hex');

  const a = Buffer.from(providedHex.toLowerCase(), 'hex');
  const b = Buffer.from(expectedHex.toLowerCase(), 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function isValidVercelDeployHookUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    return parsed.hostname === 'api.vercel.com' && parsed.pathname.startsWith('/v1/integrations/deploy/');
  } catch {
    return false;
  }
}

export async function triggerVercelDeployHook(hookUrl: string): Promise<{
  triggered: boolean;
  status?: number;
  error?: string;
}> {
  const clean = String(hookUrl || '').trim();
  if (!clean) return { triggered: false };
  if (!isValidVercelDeployHookUrl(clean)) {
    return { triggered: false, error: 'VERCEL_DEPLOY_HOOK_URL must be a valid api.vercel.com deploy hook URL.' };
  }
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 8000);
  try {
    const resp = await fetch(clean, { method: 'POST', signal: ac.signal });
    return { triggered: resp.ok, status: resp.status };
  } catch (err) {
    return {
      triggered: false,
      error: err instanceof Error ? err.message : 'Vercel deploy hook failed.',
    };
  } finally {
    clearTimeout(timer);
  }
}
