import type { NextConfig } from 'next';
import path from 'node:path';

const csp = [
  "default-src 'self'",
  // Next.js injects small inline bootstrap scripts; no third-party script origins are allowed.
  "script-src 'self' 'unsafe-inline'" + (process.env.NODE_ENV === 'production' ? '' : " 'unsafe-eval'"),
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

const config: NextConfig = {
  poweredByHeader: false,
  // Pin the workspace root to this folder so a lockfile in a parent directory is never picked up.
  turbopack: { root: path.resolve(import.meta.dirname) },
  serverExternalPackages: ['pg', 'bullmq', 'ioredis', 'pdfjs-dist', 'mammoth', 'exceljs', 'nodemailer'],
  async headers() {
    return [
      {
        // Everything except the chat widget's frame (/widget/<key>): that one document must be allowed inside
        // the customer websites listed for it, so it sets its own, stricter policy in src/server/widget-frame.ts.
        source: '/((?!widget/).*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
          { key: 'Content-Security-Policy', value: csp },
        ],
      },
      { source: '/app/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }, { key: 'Cache-Control', value: 'private, no-store' }] },
    ];
  },
};

export default config;
