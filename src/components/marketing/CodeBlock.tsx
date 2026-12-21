interface CodeBlockProps {
  code: string
  language?: string
}

export function CodeBlock({ code, language }: CodeBlockProps) {
  return (
    <div className="relative rounded-lg border bg-muted">
      {language && (
        <div className="border-b px-4 py-1.5">
          <span className="text-xs font-medium text-muted-foreground">{language}</span>
        </div>
      )}
      <pre className="overflow-x-auto p-4 text-sm">
        <code>{code}</code>
      </pre>
    </div>
  )
}
