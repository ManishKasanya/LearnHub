import axios from 'axios';

// Storage key for custom/override API URL
const STORAGE_KEY = 'learnhub_api_url';

/**
 * Checks whether a given string is a valid API URL.
 * Accepts:
 * - Exactly '/api' (for local Vite dev proxy)
 * - Absolute HTTP/HTTPS URLs with valid hostname (e.g. 'https://api.example.com', 'http://localhost:8080')
 * Rejects:
 * - Broken relative paths like '/api43F0-F1E0/api', random strings, or malformed protocols.
 */
export function isValidApiUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (trimmed === '/api') return true;

  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
    return false;
  }

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname;
    // Host must be non-empty and either 'localhost', an IP, or contain a dot
    return Boolean(host && (host === 'localhost' || host === '127.0.0.1' || host.includes('.')));
  } catch {
    return false;
  }
}

/**
 * Normalizes an API base URL ensuring proper scheme and '/api' suffix.
 * Handles cases like:
 * - "my-backend.onrender.com" -> "https://my-backend.onrender.com/api"
 * - "https://my-backend.onrender.com" -> "https://my-backend.onrender.com/api"
 * - "http://localhost:8080" -> "http://localhost:8080/api"
 * - "/api" -> "/api"
 * Returns empty string for invalid strings (e.g. "43F0-F1E0").
 */
export function normalizeApiUrl(url) {
  if (!url || typeof url !== 'string') return '';
  let trimmed = url.trim().replace(/\/+$/, '');
  if (!trimmed) return '';

  // Exactly '/api' is valid for local proxy
  if (trimmed === '/api') {
    return '/api';
  }

  // Prepend scheme if user entered domain or IP without protocol
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
    if (trimmed.startsWith('localhost') || trimmed.startsWith('127.0.0.1')) {
      trimmed = `http://${trimmed}`;
    } else if (trimmed.includes('.') || trimmed.includes(':')) {
      trimmed = `https://${trimmed}`;
    } else {
      // Discard invalid random text or malformed relative paths
      return '';
    }
  }

  // Ensure path ends with /api
  if (!trimmed.endsWith('/api')) {
    trimmed = `${trimmed}/api`;
  }

  return isValidApiUrl(trimmed) ? trimmed : '';
}

/**
 * Resolves the active backend API base URL with priority:
 * 1. Runtime override in localStorage (with automatic purge of corrupted / invalid values)
 * 2. Vite environment variable: import.meta.env.VITE_API_URL or VITE_API_BASE_URL
 * 3. Default fallback: '/api' (leverages Vite dev proxy locally or same-origin reverse proxy)
 */
export function getApiBaseUrl() {
  if (typeof window !== 'undefined') {
    try {
      const customUrl = localStorage.getItem(STORAGE_KEY);
      if (customUrl && customUrl.trim()) {
        const normalized = normalizeApiUrl(customUrl);
        if (normalized && isValidApiUrl(normalized)) {
          return normalized;
        }
        // Purge corrupted/invalid stored value (such as broken serial numbers or relative paths)
        console.warn(`[LearnHub] Purging invalid stored API URL: "${customUrl}"`);
        localStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // localStorage may fail in restricted/private modes
    }
  }

  const envUrl = import.meta.env.VITE_API_URL || import.meta.env.VITE_API_BASE_URL;
  if (envUrl && envUrl.trim()) {
    const normalized = normalizeApiUrl(envUrl);
    if (normalized && isValidApiUrl(normalized)) {
      return normalized;
    }
  }

  return '/api';
}

/**
 * Returns the host root URL without '/api' (useful for resolving uploaded static assets like /uploads/...)
 */
export function getBackendHost() {
  const base = getApiBaseUrl();
  if (base.startsWith('http://') || base.startsWith('https://')) {
    return base.replace(/\/api\/?$/, '');
  }
  return '';
}

/**
 * Resolves static media/asset URLs (e.g. /uploads/video.mp4 or /uploads/image.png)
 */
export function getAssetUrl(path) {
  if (!path) return '';
  if (path.startsWith('http://') || path.startsWith('https://') || path.startsWith('data:') || path.startsWith('blob:')) {
    return path;
  }
  const host = getBackendHost();
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return host ? `${host}${cleanPath}` : cleanPath;
}

/**
 * Checks whether a video URL points to a direct video file / backend upload.
 */
export function isDirectVideoUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const lower = url.trim().toLowerCase();
  return (
    lower.startsWith('/uploads/') ||
    lower.includes('.mp4') ||
    lower.includes('.webm') ||
    lower.includes('.mov') ||
    lower.includes('.ogg') ||
    lower.includes('.mkv')
  );
}

/**
 * Converts common video URLs (YouTube watch, youtu.be, shorts, embed) into an embeddable iframe URL.
 * Returns empty string if no valid URL is provided.
 */
export function getVideoEmbedUrl(url) {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';

  if (trimmed.includes('youtube.com/embed/')) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.replace(/^www\./, '');
    if (host === 'youtube.com' || host === 'm.youtube.com') {
      const videoId = parsed.searchParams.get('v');
      if (videoId) {
        return `https://www.youtube.com/embed/${videoId}`;
      }
      if (parsed.pathname.startsWith('/shorts/')) {
        const shortId = parsed.pathname.split('/shorts/')[1]?.split('/')[0];
        if (shortId) return `https://www.youtube.com/embed/${shortId}`;
      }
    }
    if (host === 'youtu.be') {
      const videoId = parsed.pathname.replace('/', '').split('/')[0];
      if (videoId) {
        return `https://www.youtube.com/embed/${videoId}`;
      }
    }
  } catch {
    // Not a full URL; fall through
  }

  return trimmed;
}

const api = axios.create({
  baseURL: getApiBaseUrl(),
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 30000,
});

/**
 * Sets a new backend API URL at runtime and updates the Axios instance.
 */
export function setApiBaseUrl(url) {
  if (!url || !url.trim()) {
    return resetApiBaseUrl();
  }
  const normalized = normalizeApiUrl(url);
  if (!normalized || !isValidApiUrl(normalized)) {
    throw new Error('Invalid backend URL format. Please enter a valid URL starting with https:// or http:// (e.g., https://your-backend.onrender.com or https://xxxx.loca.lt).');
  }

  // Prevent user from setting their own Vercel/Netlify frontend URL
  if (typeof window !== 'undefined' &&
      window.location.hostname !== 'localhost' &&
      window.location.hostname !== '127.0.0.1' &&
      normalized.includes(window.location.hostname)) {
    throw new Error('Do not enter your Vercel frontend URL. Vercel only hosts static files and cannot process Spring Boot API requests.');
  }

  localStorage.setItem(STORAGE_KEY, normalized);
  api.defaults.baseURL = normalized;
  return normalized;
}

/**
 * Resets the runtime backend API URL to default.
 */
export function resetApiBaseUrl() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {}
  const fallback = getApiBaseUrl();
  api.defaults.baseURL = fallback;
  return fallback;
}

/**
 * Tests connection to the backend health endpoint.
 */
export async function testBackendConnection(testUrl) {
  const targetBase = testUrl ? normalizeApiUrl(testUrl) : getApiBaseUrl();
  if (!targetBase || !isValidApiUrl(targetBase)) {
    return {
      ok: false,
      error: 'Invalid URL',
      message: 'The URL entered is not a valid format. Please include http:// or https://',
      url: testUrl
    };
  }

  const startTime = Date.now();
  try {
    const healthUrl = `${targetBase}/health/ping`;
    const res = await axios.get(healthUrl, { timeout: 8000 });
    const latency = Date.now() - startTime;
    return {
      ok: true,
      latency,
      status: res.status,
      message: 'Backend server is online and responding!',
      data: res.data,
      url: targetBase,
    };
  } catch (err) {
    // Try fallback /health
    try {
      const res = await axios.get(`${targetBase}/health`, { timeout: 8000 });
      return {
        ok: true,
        latency: Date.now() - startTime,
        status: res.status,
        message: 'Backend server is online and healthy!',
        data: res.data,
        url: targetBase,
      };
    } catch (fallbackErr) {
      const latency = Date.now() - startTime;
      return {
        ok: false,
        latency,
        error: fallbackErr.message || err.message,
        code: fallbackErr.code || err.code,
        url: targetBase,
        message: fallbackErr.response
          ? `Server returned HTTP ${fallbackErr.response.status}`
          : 'Unable to reach backend server. Check URL and CORS configuration.',
      };
    }
  }
}

// Request interceptor: attach token
api.interceptors.request.use(
  (config) => {
    config.baseURL = getApiBaseUrl();
    const token = localStorage.getItem('learnhub_token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Response interceptor: extract response data or error with informative messaging
api.interceptors.response.use(
  (response) => {
    return response.data;
  },
  (error) => {
    if (error.response && error.response.status === 401) {
      const currentPath = window.location.pathname;
      if (currentPath !== '/login' && currentPath !== '/register') {
        // Token expired
      }
    }

    let message = error.response?.data?.message || error.response?.data?.error;
    if (!message) {
      const status = error.response?.status;
      const currentUrl = api.defaults.baseURL || getApiBaseUrl();

      if (status === 405) {
        message = `Method Not Allowed (405): The API request was sent to a static frontend host (${currentUrl}) that cannot handle backend POST requests. Please configure your Spring Boot backend URL (e.g. Render, Railway, or localtunnel) in Server Settings below.`;
      } else if (status === 502) {
        message = `Backend server is not reachable (502 Bad Gateway). Please ensure the Spring Boot backend is running on port 8080 (run mvnw spring-boot:run in backend) or configure your live backend URL below.`;
      } else if (status === 503) {
        message = `Backend service unavailable (503). The server might still be booting up. Please wait a few seconds and try again.`;
      } else if (status === 504) {
        message = `Backend gateway timeout (504). The server took too long to respond.`;
      } else if (error.code === 'ERR_NETWORK' || error.message === 'Network Error') {
        message = `Unable to connect to backend server (${currentUrl}). Please check your server connection or configure the server URL.`;
      } else if (status === 404) {
        message = `API endpoint not found (404) at ${error.config?.url}. Please verify backend deployment.`;
      } else {
        message = error.message || 'An unexpected error occurred';
      }
    }
    return Promise.reject(new Error(message));
  }
);

export default api;
