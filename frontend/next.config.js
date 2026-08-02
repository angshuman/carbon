/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Smaller production image (used by frontend/Dockerfile)
  output: 'standalone',
};

module.exports = nextConfig;
