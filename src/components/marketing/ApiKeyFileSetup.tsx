export function ApiKeyFileSetup() {
  return (
    <div className="mb-5 space-y-2 rounded-lg border p-4 text-sm leading-6 [overflow-wrap:anywhere]">
      <h3 className="font-semibold">Connect a local agent without pasting a key</h3>
      <p>
        In Settings → API Keys, generate a key with only the scopes you need.
        Choose <strong>Download key file</strong> before dismissing the one-time reveal.
      </p>
      <ul className="list-disc space-y-1 pl-5">
        <li>
          For local stdio MCP, set <code>SCHOLARCAL_CREDENTIALS_FILE</code> to the absolute
          path of <code>scholarcal-credentials.json</code>. Leave <code>SCHOLARCAL_API_KEY</code> unset.
        </li>
        <li>
          For an env loader, load <code>scholarcal.env</code> into the agent process.
          It sets <code>SCHOLARCAL_API_KEY</code> and <code>SCHOLARCAL_BASE_URL</code>.
        </li>
      </ul>
      <p className="text-muted-foreground">
        Both files contain the plaintext key. Keep your file outside source control.
        On macOS or Linux, run <code>chmod 600</code> on it, for example{' '}
        <code>chmod 600 scholarcal.env</code>. Give the local client the path.
        Never send the file or key to a chat or model provider.
      </p>
    </div>
  )
}
