/** Photos are shrunk on the phone to this many pixels on the long side before uploading. */
const MAX_SIDE = 1600;
/** Profile pictures: a square this many pixels wide. */
const AVATAR_SIDE = 320;

const jpeg = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error())), 'image/jpeg', 0.85),
  );

/** A JPEG of at most MAX_SIDE pixels; the original if the browser can't decode it. */
export async function shrink(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await jpeg(canvas);
  } catch {
    return file;
  }
}

/**
 * A square JPEG profile picture cut from the middle of the photo. Null if the browser can't
 * decode it (an HEIC photo on a non-Apple browser, say).
 */
export async function avatarImage(file: File): Promise<Blob | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const side = Math.min(bitmap.width, bitmap.height);
    const size = Math.min(AVATAR_SIDE, side);
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    canvas
      .getContext('2d')!
      .drawImage(
        bitmap,
        (bitmap.width - side) / 2,
        (bitmap.height - side) / 2,
        side,
        side,
        0,
        0,
        size,
        size,
      );
    return await jpeg(canvas);
  } catch {
    return null;
  }
}
