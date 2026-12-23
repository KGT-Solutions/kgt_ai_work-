/** @type {import('next').NextConfig} */

// Soft cutover to the Orb console: the root and the legacy auth pages redirect
// to their Orb equivalents. Temporary (307) so it's reversible. The /dashboard
// pages are left reachable (no redirect). Admin (/admin/*) is untouched.
const ROUTE_MAP = [
  // Root goes straight into the console; orbLayout bounces signed-out users to /login.
  ['/', '/overview']
];

module.exports = {
  reactStrictMode: true,
  async redirects() {
    return ROUTE_MAP.map(([source, destination]) => ({ source, destination, permanent: false }));
  },
  webpack: (config, { dev }) => {
    // Node 24 + Next 14 corrupts the webpack filesystem cache in dev,
    // causing "Cannot find module './chunks/vendor-chunks/next.js'".
    // Disable persistent caching in dev to keep builds stable.
    if (dev) {
      config.cache = false;
    }
    return config;
  },
};
