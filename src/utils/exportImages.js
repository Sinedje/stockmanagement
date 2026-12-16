/**
 * Compression légère des images produits en miniatures JPEG (par défaut 110×110 px, qualité 0.72)
 * afin de garder les exports Excel (.xlsx) et PDF rapides et peu volumineux.
 */
export const compressImageToJpeg = (url, size = 110, quality = 0.72) =>
  new Promise((resolve) => {
    if (!url) return resolve(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => resolve(null), 6000);
    img.onload = () => {
      clearTimeout(timer);
      try {
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, size, size);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        const scale = Math.min(size / img.naturalWidth, size / img.naturalHeight);
        const w = img.naturalWidth * scale;
        const h = img.naturalHeight * scale;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        resolve({ dataUrl, base64: dataUrl.split(',')[1] });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });

/**
 * Compresse en parallèle (par lots) toutes les URL d'images uniques d'une liste d'objets.
 * @param {string[]} urls
 * @param {{ size?: number, quality?: number }} opts
 * @returns {Promise<Map<string, { dataUrl: string, base64: string }>>}
 */
export const buildCompressedImageMap = async (urls = [], { size = 110, quality = 0.72 } = {}) => {
  const uniqueUrls = [...new Set(urls.filter(Boolean))];
  const map = new Map();
  const BATCH = 12;
  for (let i = 0; i < uniqueUrls.length; i += BATCH) {
    const slice = uniqueUrls.slice(i, i + BATCH);
    const results = await Promise.all(slice.map(u => compressImageToJpeg(u, size, quality)));
    slice.forEach((u, idx) => {
      if (results[idx]) map.set(u, results[idx]);
    });
  }
  return map;
};
