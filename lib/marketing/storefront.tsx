import type { Metadata } from 'next'
import React from 'react'

const origin = 'https://scholarcal.com'

export function storefrontMetadata(path: '/' | '/agents', title: string, description: string): Metadata {
  const url = origin + path
  const images = ['/images/brand/scholarcal-social-card.png?v=20260908a']
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, url, siteName: 'ScholarCal', type: 'website', images },
    twitter: { card: 'summary_large_image', title, description, images },
  }
}

export const softwareApplication = {
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  '@id': origin + '/#app',
  name: 'ScholarCal',
  url: origin + '/',
  applicationCategory: 'ProductivityApplication',
  operatingSystem: 'Web, macOS, Windows, iOS',
  description: 'ScholarCal is the calendar you and your AI agent both use. Schedule in plain language across Canvas, Google Calendar and Outlook. Connect AI agents through Agent2Agent (A2A), MCP and REST.',
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
}

export function JsonLd({ data }: { data: object }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }} />
}
