import { readFileSync } from "node:fs";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Static export: the FastAPI backend serves frontend/out on the same origin,
  // so the whole app is one service with one URL (desktop and phone).
  output: "export",
  env: { NEXT_PUBLIC_APP_VERSION: version },
  trailingSlash: true,
  reactStrictMode: true,
  poweredByHeader: false,
  images: { unoptimized: true },
};
export default nextConfig;
