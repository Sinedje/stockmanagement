import { createClient } from '@supabase/supabase-js';
import fs from 'node:fs';
import path from 'node:path';

// Charge les variables depuis .env si besoin
function getEnvConfig() {
  const envFiles = ['.env.local', '.env'];
  const config = { ...process.env };

  for (const file of envFiles) {
    const fullPath = path.resolve(process.cwd(), file);
    if (fs.existsSync(fullPath)) {
      const content = fs.readFileSync(fullPath, 'utf8');
      for (const line of content.split('\n')) {
        const trimmed = line.trim();
        if (trimmed && !trimmed.startsWith('#') && trimmed.includes('=')) {
          const idx = trimmed.indexOf('=');
          const k = trimmed.slice(0, idx).trim();
          const v = trimmed.slice(idx + 1).trim();
          if (!config[k]) config[k] = v;
        }
      }
    }
  }

  return {
    url: config.VITE_SUPABASE_URL || 'https://vemghnhwwhabdsoojjro.supabase.co',
    serviceKey: config.SUPABASE_SERVICE_ROLE_KEY || '',
    bucket: 'product-images',
  };
}

const ALLOWED_IMAGE_TYPES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
// Base64 grossit d'un tiers : au-delà, la requête est coupée sans être lue.
const MAX_BODY_BYTES = Math.ceil(MAX_IMAGE_BYTES * 1.4) + 1024;

let supabaseAdmin = null;
function getSupabaseAdmin() {
  if (supabaseAdmin) return supabaseAdmin;
  const { url, serviceKey } = getEnvConfig();
  if (url && serviceKey) {
    supabaseAdmin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
  }
  return supabaseAdmin;
}

/**
 * Traite une image en base64 :
 * 1. La sauvegarde localement dans `public/uploads/products/`
 * 2. L'upload dans le bucket Supabase Storage `product-images` avec la clé service_role (contourne RLS)
 * 3. Retourne le chemin relatif et l'URL publique
 */
export async function saveProductImage(base64Data, prefix = 'prod') {
  if (!base64Data || typeof base64Data !== 'string') {
    throw new Error('Données d\'image manquantes ou invalides');
  }

  // Si c'est déjà une URL externe (http/https), on la conserve telle quelle
  if (base64Data.startsWith('http://') || base64Data.startsWith('https://')) {
    return {
      success: true,
      imagePath: base64Data,
      publicUrl: base64Data,
      isExternal: true,
    };
  }

  if (!base64Data.startsWith('data:')) {
    throw new Error('Format attendu: data:image/...;base64,... ou URL http(s)');
  }

  const [header, base64] = base64Data.split(',');
  const mimeMatch = header.match(/:(.*?);/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  // Le type et le préfixe viennent du client : sans liste fermée, un type
  // « text/html » déposait une page piégée, et un préfixe « ../../src/x »
  // écrivait un fichier n'importe où sur le disque.
  const ext = ALLOWED_IMAGE_TYPES[mime];
  if (!ext) throw new Error('Type d\'image non accepté (PNG, JPEG, WebP ou GIF).');
  const safePrefix = /^[a-z0-9_-]{1,32}$/i.test(String(prefix)) ? String(prefix) : 'prod';
  const buffer = Buffer.from(base64 || '', 'base64');
  if (!buffer.length || buffer.length > MAX_IMAGE_BYTES) {
    throw new Error('Image vide ou trop lourde (5 Mo au plus).');
  }

  const filename = `${safePrefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const storagePath = `products/${filename}`;

  // 1. Sauvegarde locale (sur le disque dans public/uploads/products)
  const localDir = path.resolve(process.cwd(), 'public', 'uploads', 'products');
  if (!fs.existsSync(localDir)) {
    fs.mkdirSync(localDir, { recursive: true });
  }
  const localFilePath = path.join(localDir, filename);
  fs.writeFileSync(localFilePath, buffer);
  const localUrl = `/uploads/products/${filename}`;

  // 2. Sauvegarde sur Supabase Storage (cloud CDN)
  let cloudSuccess = false;
  let publicUrl = localUrl;
  const admin = getSupabaseAdmin();

  if (admin) {
    try {
      const { bucket } = getEnvConfig();
      const { error } = await admin.storage
        .from(bucket)
        .upload(storagePath, buffer, {
          contentType: mime,
          upsert: true,
        });

      if (!error) {
        cloudSuccess = true;
        publicUrl = admin.storage.from(bucket).getPublicUrl(storagePath).data.publicUrl;
      } else {
        console.warn('[ImageUpload] Avertissement upload Supabase Storage:', error.message);
      }
    } catch (err) {
      console.warn('[ImageUpload] Exception upload Supabase Storage:', err.message);
    }
  }

  return {
    success: true,
    imagePath: cloudSuccess ? storagePath : localUrl,
    publicUrl: cloudSuccess ? publicUrl : localUrl,
    localUrl,
    filename,
  };
}

/**
 * Middleware Express / Connect pour Vite ou serveur Node
 */
export function createUploadMiddleware() {
  return async (req, res, next) => {
    if (req.method === 'POST' && req.url === '/api/upload-image') {
      try {
        let body = '';
        let tooLarge = false;
        req.on('data', chunk => {
          if (tooLarge) return;
          body += chunk;
          if (body.length > MAX_BODY_BYTES) {
            tooLarge = true;
            res.statusCode = 413;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ success: false, error: 'Image trop lourde' }));
            req.destroy();
          }
        });
        req.on('end', async () => {
          if (tooLarge) return;
          try {
            const data = JSON.parse(body || '{}');
            const result = await saveProductImage(data.image, data.prefix || 'prod');
            res.setHeader('Content-Type', 'application/json');
            res.statusCode = 200;
            res.end(JSON.stringify(result));
          } catch (err) {
            res.setHeader('Content-Type', 'application/json');
            res.statusCode = 400;
            res.end(JSON.stringify({ success: false, error: err.message }));
          }
        });
      } catch (err) {
        res.setHeader('Content-Type', 'application/json');
        res.statusCode = 500;
        res.end(JSON.stringify({ success: false, error: err.message }));
      }
      return;
    }
    next();
  };
}

