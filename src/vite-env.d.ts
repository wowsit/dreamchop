/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** '1' when built for a static host (GitHub Pages): no Cobalt / stem splitter there. */
  readonly VITE_STATIC?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
