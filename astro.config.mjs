import { defineConfig } from 'astro/config'
import vue from '@astrojs/vue'
import sitemap from '@astrojs/sitemap'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  site: 'https://www.calconnect.org',
  output: 'static',
  // Jekyll parity: directory URLs with trailing slashes
  trailingSlash: 'always',
  build: { format: 'directory' },
  integrations: [vue(), sitemap()],
  vite: {
    plugins: [tailwindcss()],
  },
})
