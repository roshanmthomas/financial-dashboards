/** @type {import('next').NextConfig} */
const nextConfig = {
  // Static export: the FastAPI backend serves frontend/out on the same origin,
  // so the whole app is one service with one URL (desktop and phone).
  output: "export",
  trailingSlash: true,
  reactStrictMode: true,
  poweredByHeader: false,
  images: { unoptimized: true },
};
export default nextConfig;
