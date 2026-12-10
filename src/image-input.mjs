import crypto from 'node:crypto';

export const IMAGE_LIMITS = Object.freeze({
  maxImages: 256,
  maxImageBytes: 20 * 1024 * 1024,      // 20 MiB per image
  maxTotalBytes: 256 * 1024 * 1024,     // 256 MiB combined
  maxDimension: 32_768,                 // 32,768 px per axis
  maxTotalPixels: 40_000_000,           // 40M pixels
});

const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/webp']);

function makeImageError(status, code, message, param = 'messages') {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  if (param) err.param = param;
  return err;
}

function parsePng(buf) {
  if (buf.length < 24) return null;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i += 1) {
    if (buf[i] !== sig[i]) return null;
  }
  // Reject APNG (acTL chunk)
  if (buf.indexOf(Buffer.from('acTL', 'ascii')) !== -1) {
    throw makeImageError(400, 'UNSUPPORTED_IMAGE_FORMAT', 'Animated PNG (APNG) is not supported');
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return { mimeType: 'image/png', width, height };
}

function parseJpeg(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 3 < buf.length) {
    if (buf[offset] !== 0xff) break;
    const marker = buf[offset + 1];
    offset += 2;
    if (marker === 0xd9 || marker === 0xda) break;
    if (offset + 1 >= buf.length) break;
    const len = buf.readUInt16BE(offset);
    if (len < 2 || offset + len > buf.length) break;
    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
    const isSof = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf);
    if (isSof && len >= 7) {
      const height = buf.readUInt16BE(offset + 3);
      const width = buf.readUInt16BE(offset + 5);
      return { mimeType: 'image/jpeg', width, height };
    }
    offset += len;
  }
  return null;
}

function parseWebp(buf) {
  if (buf.length < 30) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null;
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8X') {
    const flags = buf[20];
    if ((flags & 0x02) !== 0) {
      throw makeImageError(400, 'UNSUPPORTED_IMAGE_FORMAT', 'Animated WebP is not supported');
    }
    const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
    const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
    return { mimeType: 'image/webp', width, height };
  }
  if (chunk === 'VP8 ' && buf.length >= 30) {
    const width = buf.readUInt16LE(26) & 0x3fff;
    const height = buf.readUInt16LE(28) & 0x3fff;
    return { mimeType: 'image/webp', width, height };
  }
  if (chunk === 'VP8L' && buf.length >= 25) {
    const b0 = buf[21];
    const b1 = buf[22];
    const b2 = buf[23];
    const b3 = buf[24];
    const width = 1 + (b0 | ((b1 & 0x3f) << 8));
    const height = 1 + (((b1 & 0xc0) >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10));
    return { mimeType: 'image/webp', width, height };
  }
  return null;
}

/**
 * Inspect image bytes, verify magic bytes match declared MIME, and enforce size/dimension bounds.
 */
export function validateStaticImageBuffer(buffer, declaredMime = null) {
  if (!Buffer.isBuffer(buffer) || buffer.byteLength === 0) {
    throw makeImageError(400, 'INVALID_IMAGE', 'Image buffer is empty');
  }
  if (buffer.byteLength > IMAGE_LIMITS.maxImageBytes) {
    throw makeImageError(413, 'IMAGE_SIZE_LIMIT', `Image exceeds ${IMAGE_LIMITS.maxImageBytes} bytes`);
  }

  const info = parsePng(buffer) ?? parseJpeg(buffer) ?? parseWebp(buffer);
  if (!info || !ALLOWED_MIME.has(info.mimeType)) {
    throw makeImageError(400, 'UNSUPPORTED_IMAGE_FORMAT', 'Only static PNG, JPEG, and WebP images are supported');
  }
  if (declaredMime && declaredMime.toLowerCase() !== info.mimeType) {
    throw makeImageError(400, 'IMAGE_MIME_MISMATCH', `Declared MIME ${declaredMime} does not match container ${info.mimeType}`);
  }
  if (info.width <= 0 || info.height <= 0 || info.width > IMAGE_LIMITS.maxDimension || info.height > IMAGE_LIMITS.maxDimension) {
    throw makeImageError(400, 'IMAGE_DIMENSION_LIMIT', `Image dimensions ${info.width}x${info.height} exceed ${IMAGE_LIMITS.maxDimension}px limit`);
  }
  if (info.width * info.height > IMAGE_LIMITS.maxTotalPixels) {
    throw makeImageError(400, 'IMAGE_PIXEL_LIMIT', `Image pixel count exceeds ${IMAGE_LIMITS.maxTotalPixels}`);
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  return {
    mimeType: info.mimeType,
    width: info.width,
    height: info.height,
    bytes: buffer.byteLength,
    sha256,
    buffer,
  };
}

export function parseDataImageUrl(url) {
  if (typeof url !== 'string') {
    throw makeImageError(400, 'INVALID_IMAGE_URL', 'Image URL must be a string');
  }
  const match = url.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) {
    throw makeImageError(400, 'UNSUPPORTED_IMAGE_FORMAT', 'Inline image must be a base64 data:image/(png|jpeg|webp) URL');
  }
  const declaredMime = match[1].toLowerCase();
  const buf = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  return validateStaticImageBuffer(buf, declaredMime);
}
