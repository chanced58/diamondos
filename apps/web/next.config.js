const path = require('path');
const withPWA = require('@ducanh2912/next-pwa').default;

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  experimental: {
    outputFileTracingRoot: path.join(__dirname, '../../'),
    instrumentationHook: true,
    // The GameChanger import sends its CSV (up to 1 MB, GAMECHANGER_MAX_FILE_BYTES)
    // through a server action; serializing it can nearly double its size
    // (every quote is escaped), and the default limit is 1 MB.
    serverActions: { bodySizeLimit: '3mb' },
  },
  transpilePackages: ['@baseball/shared', '@baseball/database', '@baseball/ui'],
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '*.supabase.co',
        pathname: '/storage/v1/object/public/**',
      },
    ],
  },
  async redirects() {
    return [
      { source: '/sign-on', destination: '/login', permanent: true },
      { source: '/signon', destination: '/login', permanent: true },
      { source: '/sign-in', destination: '/login', permanent: true },
      { source: '/signin', destination: '/login', permanent: true },
    ];
  },
};

module.exports = withPWA({
  dest: 'public',
  disable: process.env.NODE_ENV === 'development',
  register: true,
  skipWaiting: true,
})(nextConfig);
