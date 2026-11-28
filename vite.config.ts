import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  build: {
    // Fonts load from files only: the content security policy allows same-origin fonts, not data: URLs.
    assetsInlineLimit: (filePath) => (filePath.endsWith('.woff2') ? false : undefined),
  },
});
