/** Static site: every screen is built to plain files and served by Firebase Hosting. */
const nextConfig = { output: 'export', trailingSlash: true, images: { unoptimized: true }, reactStrictMode: true };
export default nextConfig;
