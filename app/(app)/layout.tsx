import ClientLayout from '../ClientLayout'
import 'driver.js/dist/driver.css'
import 'katex/dist/katex.min.css'
import 'mathlive/fonts.css'

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <ClientLayout>{children}</ClientLayout>
}
