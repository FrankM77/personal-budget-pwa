import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { resolve } from 'path'
import fs from 'fs'

// Read package.json to get version
const packageJson = JSON.parse(fs.readFileSync('./package.json', 'utf-8'))

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const base = process.env.VITE_BASE_URL || (mode === 'firebase' ? '/' : '/personal-budget-pwa/')
  const escapedBase = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

  return {
    base,
    server: {
      port: 3000,
      host: '0.0.0.0'
    },
    preview: {
      port: 4000,
      host: '0.0.0.0'
    },
    define: {
      '__APP_VERSION__': JSON.stringify(packageJson.version),
    },
    resolve: {
      alias: {
        '@': resolve(__dirname, 'src')
      }
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            'react-vendor': ['react', 'react-dom', 'react-router-dom'],
            'firebase-vendor': ['firebase/app', 'firebase/auth', 'firebase/firestore', 'firebase/functions', 'firebase/app-check'],
            'motion-vendor': ['framer-motion'],
            'charts-vendor': ['recharts'],
            'icons-vendor': ['lucide-react'],
          }
        }
      }
    },
    plugins: [
      react(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.ico', 'apple-touch-icon.png', 'mask-icon.svg'],
        manifest: {
          name: 'Personal Budget',
          short_name: 'Budget',
          description: 'Track personal expenses and budgets',
          theme_color: '#000000',
          background_color: '#000000',
          display: 'standalone', // This hides the Safari URL bar
          orientation: 'portrait',
          scope: base,
          start_url: base,
          shortcuts: [
            {
              name: 'Add Transaction',
              short_name: 'Add',
              description: 'Quickly add a new transaction',
              url: `${base}#/add-transaction`,
              icons: [
                {
                  src: 'icon-192.png',
                  sizes: '192x192'
                }
              ]
            }
          ],
          icons: [
            {
              src: 'icon-192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any'
            },
            {
              src: 'icon-192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'maskable'
            },
            {
              src: 'icon-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any'
            },
            {
              src: 'icon-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable'
            }
          ]
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg}'],
          maximumFileSizeToCacheInBytes: 3000000,
          navigateFallback: 'index.html',
          navigateFallbackAllowlist: [new RegExp(`^${escapedBase}`)],
          navigateFallbackDenylist: [/^\/api\//, /^\/_/, /\/[^/?]+\.[^/]+$/],
        },
        devOptions: {
          enabled: false // Disable SW in dev mode - it conflicts with Vite's module resolution
        }
      })
    ],
  }
})
