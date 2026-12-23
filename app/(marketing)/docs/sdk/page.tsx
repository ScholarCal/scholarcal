import type { Metadata } from 'next'
import Link from 'next/link'
import { CodeBlock } from '@/components/marketing/CodeBlock'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

export const metadata: Metadata = {
  alternates: { canonical: '/docs/sdk' },
  title: 'SDK Documentation — ScholarCal',
  description:
    'ScholarCal SDK guides for JavaScript/TypeScript, Python, and the Agent SDK.',
}

export default function SdkDocsPage() {
  return (
    <div className="container max-w-4xl py-16">
      <h1 className="text-3xl font-bold">SDK Documentation</h1>
      <p className="mt-4 text-muted-foreground">
        ScholarCal provides official SDKs for JavaScript/TypeScript, Python,
        and an Agent SDK for building autonomous calendar workflows.
      </p>
      <p role="note" className="mt-6 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
        <strong>These SDKs aren’t published yet.</strong> The install commands below won’t work, and the
        examples show the planned design. To build today, use the{' '}
        <Link href="/docs/api" className="underline underline-offset-4">REST API</Link> or connect an agent
        through <Link href="/docs/agent-skills" className="underline underline-offset-4">MCP</Link>.
      </p>

      {/* SDK cards */}
      <div className="mt-12 grid gap-6 sm:grid-cols-3">
        {[
          { title: 'JS / TypeScript', desc: 'Node.js and browser SDK', id: 'js' },
          { title: 'Python', desc: 'Python 3.9+ SDK', id: 'python' },
          { title: 'Agent SDK', desc: 'Agentic workflow toolkit', id: 'agent' },
        ].map((sdk) => (
          <a key={sdk.id} href={`#${sdk.id}`}>
            <Card className="h-full transition-colors hover:border-primary/50">
              <CardHeader>
                <CardTitle className="text-base">{sdk.title}</CardTitle>
                <CardDescription>{sdk.desc}</CardDescription>
              </CardHeader>
            </Card>
          </a>
        ))}
      </div>

      {/* JS / TypeScript */}
      <section id="js" className="mt-16">
        <h2 className="mb-4 text-2xl font-bold">JavaScript / TypeScript</h2>
        <Card>
          <CardContent className="space-y-6 pt-6">
            <div>
              <h3 className="mb-2 font-semibold">Install</h3>
              <Tabs defaultValue="npm">
                <TabsList>
                  <TabsTrigger value="npm">npm</TabsTrigger>
                  <TabsTrigger value="pnpm">pnpm</TabsTrigger>
                </TabsList>
                <TabsContent value="npm">
                  <CodeBlock language="bash" code="npm install @scholarcal/sdk" />
                </TabsContent>
                <TabsContent value="pnpm">
                  <CodeBlock language="bash" code="pnpm add @scholarcal/sdk" />
                </TabsContent>
              </Tabs>
            </div>

            <div>
              <h3 className="mb-2 font-semibold">Authentication</h3>
              <CodeBlock
                language="typescript"
                code={`import { ScholarCal } from '@scholarcal/sdk';

const sc = new ScholarCal({ apiKey: process.env.SCHOLARCAL_API_KEY });`}
              />
            </div>

            <div>
              <h3 className="mb-2 font-semibold">Usage</h3>
              <CodeBlock
                language="typescript"
                code={`// List today's events
const events = await sc.events.list({
  start: new Date().toISOString(),
  end: new Date(Date.now() + 86400000).toISOString(),
});

// Create an event
const event = await sc.events.create({
  title: 'Team standup',
  start_time: '2026-03-01T09:00:00Z',
  end_time: '2026-03-01T09:30:00Z',
});`}
              />
            </div>
          </CardContent>
        </Card>
      </section>

      {/* Python */}
      <section id="python" className="mt-16">
        <h2 className="mb-4 text-2xl font-bold">Python</h2>
        <Card>
          <CardContent className="space-y-6 pt-6">
            <div>
              <h3 className="mb-2 font-semibold">Install</h3>
              <CodeBlock language="bash" code="pip install scholarcal" />
            </div>

            <div>
              <h3 className="mb-2 font-semibold">Usage</h3>
              <CodeBlock
                language="python"
                code={`from scholarcal import ScholarCal

sc = ScholarCal(api_key="YOUR_API_KEY")

# List events
events = sc.events.list(start="2026-03-01", end="2026-03-02")

# Create an event
event = sc.events.create(
    title="Study session",
    start_time="2026-03-01T14:00:00Z",
    end_time="2026-03-01T16:00:00Z",
)`}
              />
            </div>
          </CardContent>
        </Card>
      </section>

      {/* Agent SDK */}
      <section id="agent" className="mt-16">
        <h2 className="mb-4 text-2xl font-bold">Agent SDK</h2>
        <Card>
          <CardContent className="space-y-6 pt-6">
            <div>
              <h3 className="mb-2 font-semibold">Install</h3>
              <CodeBlock language="bash" code="npm install @scholarcal/agent-sdk" />
            </div>

            <div>
              <h3 className="mb-2 font-semibold">Example: Calendar Agent in 20 Lines</h3>
              <CodeBlock
                language="typescript"
                code={`import { CalendarAgent } from '@scholarcal/agent-sdk';

const agent = new CalendarAgent({
  apiKey: process.env.SCHOLARCAL_API_KEY,
  model: 'claude-sonnet-4-6',
});

// Natural language scheduling
const result = await agent.schedule(
  'Block 2 hours for deep work tomorrow morning, avoiding any existing meetings'
);

console.log(result.events); // Proposed events
await result.confirm();     // Write to calendar`}
              />
            </div>

            <div>
              <h3 className="mb-2 font-semibold">Example: Canvas Deadlines to Study Blocks</h3>
              <CodeBlock
                language="typescript"
                code={`const plan = await agent.studyPlan({
  source: 'canvas',
  preferences: {
    maxHoursPerDay: 4,
    preferredStartHour: 9,
    breakMinutes: 15,
  },
});

for (const block of plan.blocks) {
  console.log(\`\${block.subject}: \${block.start} - \${block.end}\`);
}

await plan.confirmAll();`}
              />
            </div>
          </CardContent>
        </Card>
      </section>

      <div className="mt-12 border-t pt-8">
        <p className="text-sm text-muted-foreground">
          See the full{' '}
          <Link href="/docs/api" className="text-primary underline underline-offset-4">
            API Reference
          </Link>{' '}
          for all available endpoints and parameters.
        </p>
      </div>
    </div>
  )
}
