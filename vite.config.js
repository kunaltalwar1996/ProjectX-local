import { defineConfig, loadEnv } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import publicSupabaseConfig from './lib/public-supabase-config.cjs'

export default defineConfig(({ mode }) => {
  // Load server-only local API credentials from .env for the development
  // middleware. Variables without VITE_ are never injected into the browser.
  const localEnv = loadEnv(mode, process.cwd(), '')
  for (const key of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEY', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM', 'EMAIL_FROM', 'PASSWORD_RESET_OTP_SECRET']) {
    if (!process.env[key] && localEnv[key]) process.env[key] = localEnv[key]
  }
  if (!process.env.SUPABASE_URL && publicSupabaseConfig.supabaseUrl) {
    process.env.SUPABASE_URL = publicSupabaseConfig.supabaseUrl
  }

  const passwordResetApi = (server) => {
    server.middlewares.use('/api/password-reset', async (req, res, next) => {
      const route = (req.url || '').split('?')[0]
      let handler
      if (route === '/request') handler = (await import('./api/password-reset/request.js')).default
      else if (route === '/complete') handler = (await import('./api/password-reset/complete.js')).default
      else return next()
      return handler(req, res)
    })
  }

  return {
  define: {
    __SUPABASE_URL__: JSON.stringify(publicSupabaseConfig.supabaseUrl),
    __SUPABASE_ANON_KEY__: JSON.stringify(publicSupabaseConfig.supabaseAnonKey)
  },
  plugins: [
    tailwindcss(),
    {
      name: 'rewrite-signup',
      configurePreviewServer: passwordResetApi,
      configureServer(server) {
        passwordResetApi(server)
        server.middlewares.use((req, res, next) => {
          const url = new URL(req.url, 'http://localhost');
          if (url.pathname === '/signup.html' || url.pathname === '/signup') {
            req.url = '/login.html' + url.search;
          } else if (url.pathname.startsWith('/shared-filter/')) {
            const slug = url.pathname.substring('/shared-filter/'.length);
            req.url = '/shared-filter.html?slug=' + slug + url.search;
          }
          next();
        });
      }
    }
  ],
  build: {
    rollupOptions: {
      input: {
        main: 'index.html',
        properties: 'properties.html',
        map: 'map.html',
        brokerDashboard: 'broker-dashboard.html',
        adminPanel: 'admin-panel.html',
        adminListings: 'admin-listings.html',
        adminListingDetail: 'admin-listing-detail.html',
        employeePanel: 'employee-panel.html',
        employee1: 'employee-1.html',
        employee2: 'employee-2.html',
        propertyDetails: 'property-details.html',
        login: 'login.html',
        signup: 'signup.html',
        profile: 'profile.html',
        sell: 'sell.html',
        terms: 'terms.html',
        privacy: 'privacy.html',
        staffLogin: 'staff-login.html',
        brokers: 'brokers.html',
        brokerProfile: 'broker-profile.html',
        sharedFilter: 'shared-filter.html',
        search: 'search.html',
        chats: 'chats.html'
      }
    }
  }
  }
})
