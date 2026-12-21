export type ToolLike = {
  name: string
  [key: string]: unknown
}

export function isToolAllowed(toolName: string, allowedTools: string[] | null | undefined): boolean {
  if (!allowedTools || allowedTools.length === 0) return false
  if (allowedTools.includes('*')) return true
  return allowedTools.includes(toolName)
}

export function filterTools<T extends ToolLike>(tools: T[], allowedTools: string[] | null | undefined): T[] {
  return tools.filter((tool) => isToolAllowed(tool.name, allowedTools))
}
