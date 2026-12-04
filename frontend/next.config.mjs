/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Local-only app: no telemetry-dependent features, no remote images.
  images: { unoptimized: true },
};
export default nextConfig;
