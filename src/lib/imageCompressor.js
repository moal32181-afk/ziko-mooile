/**
 * Smart Adaptive Mobile Camera -> Ultra-Lightweight WebP Compressor
 * Shrinks 3–6 MB smartphone photos down to ~35–75 KB while preserving crisp text & device detail.
 */
export async function compressCameraPhotoToWebP(file, options = {}) {
  const {
    maxDim = 1000,
    targetMaxKB = 75,
    initialQuality = 0.78,
    minQuality = 0.50
  } = options;

  const originalKB = Math.max(1, Math.round((file.size || 0) / 1024));
  const objectUrl = URL.createObjectURL(file);

  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('تعذر قراءة الصورة'));
      el.src = objectUrl;
    });

    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;
    if (width > maxDim || height > maxDim) {
      if (width >= height) {
        height = Math.round((height * maxDim) / width);
        width = maxDim;
      } else {
        width = Math.round((width * maxDim) / height);
        height = maxDim;
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, width);
    canvas.height = Math.max(1, height);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    // Progressive quality step-down until under targetMaxKB (never dropping below minQuality)
    let quality = initialQuality;
    let blob = null;
    while (quality >= minQuality - 0.001) {
      blob = await new Promise((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/webp', quality)
      );
      if (!blob) throw new Error('المتصفح لا يدعم ضغط WebP');
      if (blob.size / 1024 <= targetMaxKB) break;
      quality -= 0.08;
    }

    // Fallback JPEG if WebP somehow failed
    if (!blob) {
      blob = await new Promise((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.72)
      );
    }

    const dataUrl = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result);
      reader.readAsDataURL(blob);
    });

    const compressedKB = Math.max(1, Math.round(blob.size / 1024));
    const savedPercent = originalKB > compressedKB
      ? Math.round(((originalKB - compressedKB) / originalKB) * 100)
      : 0;

    return {
      blob,
      dataUrl,
      originalKB,
      compressedKB,
      savedPercent,
      width: canvas.width,
      height: canvas.height
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function dataUrlToBlob(dataUrl) {
  const res = await fetch(dataUrl);
  return await res.blob();
}
