self.addEventListener('push', (event) => {
  let payload = {}

  try {
    payload = event.data ? event.data.json() : {}
  } catch {
    payload = {
      title: 'ScholarCal',
      body: event.data ? event.data.text() : 'You have a new reminder.',
    }
  }

  const title = payload.title || 'ScholarCal'
  const options = {
    body: payload.body || 'You have a new reminder.',
    data: payload.data || {},
    tag: payload.data?.notification_job_id || undefined,
    badge: '/icons/icon-192.png?v=20260908a',
    icon: '/icons/icon-512.png?v=20260908a',
  }

  event.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  let targetUrl = new URL('/dashboard?notifications=1', self.location.origin).href
  try {
    const data = event.notification.data || {}
    const candidate = new URL(data.event_id ? `/dashboard?event=${encodeURIComponent(data.event_id)}` : (data.url || '/dashboard?notifications=1'), self.location.origin)
    if (candidate.origin === self.location.origin) targetUrl = candidate.href
  } catch { /* Keep the safe inbox target. */ }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          return client.navigate(targetUrl).then(navigated => (navigated || client).focus())
        }
      }

      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl)
      }

      return undefined
    }),
  )
})
