// Optional configuration for Google Workspace Sync (Drive + Docs + Calendar).
// Paste your Google OAuth 2.0 Web Client ID here, or enter it inside the app's "Google / Cloud" panel.
window.APP_CONFIG = {
  GOOGLE_CLIENT_ID: "677809245223-0r7fukmn1sfb25h4ik3qeb1vgovkn3kj.apps.googleusercontent.com",
  AUTH_WORKER_URL: "https://personal-hub-auth.tone-089537.workers.dev", // Cloudflare Worker URL for persistent multi-month Google login
  DEFAULT_DRIVE_FILENAME: "my-notion-workspace.json",
  DEFAULT_DRIVE_FOLDER: "Personal Notion",
  DEFAULT_DOCS_FOLDER: "", // Optional: e.g. "News" or "ข่าว" to filter Docs by default
  AUTO_SYNC_DELAY_MS: 2500,
};
