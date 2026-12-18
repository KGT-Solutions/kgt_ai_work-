/** @type {import('next').NextConfig} */
module.exports = {
  reactStrictMode: true,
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
