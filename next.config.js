/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  experimental: {
    // serverActions: true
  },
  outputFileTracingIncludes: {
    '/skill.md': ['./skills/scholarcal/SKILL.md'],
    '/skills.md': ['./skills/scholarcal/SKILL.md'],
    '/openapi.yaml': ['./docs/api/scholarcal-openapi.yaml'],
  },
  // Desktop binaries are large; the best-practice home is object storage
  // (R2 / S3 / Vercel Blob), not git. Set DOWNLOADS_CDN_URL to that bucket's
  // public base and every /downloads/* link 307-redirects there — the browser
  // fetches straight from the CDN. Unset, it falls through to the files
  // committed under public/downloads.
  async redirects() {
    const cdn = process.env.DOWNLOADS_CDN_URL
    if (!cdn) return []
    const base = cdn.replace(/\/$/, '')
    return [
      {
        source: '/downloads/:file*',
        destination: `${base}/:file*`,
        permanent: false,
      },
    ]
  },
}

module.exports = nextConfig
