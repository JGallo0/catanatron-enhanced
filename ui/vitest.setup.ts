import "@testing-library/jest-dom/vitest";

// Prevent local ui/.env Supabase credentials from opening live WebSockets in unit tests
// unless a test explicitly stubs VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY.
if (typeof import.meta !== "undefined" && import.meta.env) {
  import.meta.env.VITE_SUPABASE_URL = "";
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY = "";
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY = "";
  import.meta.env.VITE_SUPABASE_ANON_KEY = "";
}
