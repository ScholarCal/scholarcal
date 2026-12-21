import type { MetadataRoute } from 'next'

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: ['*', 'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'PerplexityBot', 'Google-Extended'],
      allow: '/',
      disallow: [
        '/api/', '/app/', '/auth/', '/auth-error', '/dashboard', '/contacts', '/meetings',
        '/notes', '/study', '/videos$', '/settings', '/companion', '/checkout', '/pair', '/book/', '/join/', '/i/', '/r/',
      ],
    },
    sitemap: 'https://scholarcal.com/sitemap.xml',
  }
}
