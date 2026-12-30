import type { NextConfig } from 'next';

const config: NextConfig = {
  poweredByHeader: false,
  devIndicators: false,
  // Our own CLAUDE.md is private. Next must not write files for coding agents here.
  agentRules: false,
  experimental: { agentUpgrade: false },
  turbopack: { root: import.meta.dirname },
  // It opens its own data files by path, which breaks when it is bundled.
  serverExternalPackages: ['fontkit'],
  // The PDF reads its fonts from this folder while the app runs, so they must be uploaded with it.
  outputFileTracingIncludes: { '/**': ['./assets/fonts/*.ttf'] },
  headers: async () => [{
    source: '/:path*',
    headers: [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'X-Frame-Options', value: 'DENY' },
      // The client's link is a secret, so it is not passed on to other websites.
      { key: 'Referrer-Policy', value: 'same-origin' },
      { key: 'X-Robots-Tag', value: 'noindex' },
    ],
  }],
};
export default config;
