/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** '1' when built for a static host (GitHub Pages): no Cobalt / stem splitter there. */
  readonly VITE_STATIC?: string
  /** The Supabase project for accounts. Both are public. Missing = no accounts. */
  readonly VITE_SUPABASE_URL?: string
  readonly VITE_SUPABASE_KEY?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
