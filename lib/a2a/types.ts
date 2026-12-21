/**
 * Agent2Agent (A2A) protocol types — the subset ScholarCal implements to
 * interoperate with agents on other platforms (github.com/a2aproject/A2A).
 * A2A = "agents talk sideways" over JSON-RPC 2.0; complementary to MCP
 * ("a model looks outward to tools") and Clawdentity (identity/trust).
 */

// ── JSON-RPC 2.0 ──────────────────────────────────────────────────────────

export type JsonRpcId = string | number | null

export type JsonRpcRequest = {
  jsonrpc: '2.0'
  id?: JsonRpcId
  method: string
  params?: unknown
}

export type JsonRpcSuccess = { jsonrpc: '2.0'; id: JsonRpcId; result: unknown }
export type JsonRpcFailure = {
  jsonrpc: '2.0'
  id: JsonRpcId
  error: { code: number; message: string; data?: unknown }
}
export type JsonRpcResponse = JsonRpcSuccess | JsonRpcFailure

// Standard JSON-RPC + A2A-specific error codes
export const RPC_PARSE_ERROR = -32700
export const RPC_INVALID_REQUEST = -32600
export const RPC_METHOD_NOT_FOUND = -32601
export const RPC_INVALID_PARAMS = -32602
export const RPC_INTERNAL_ERROR = -32603
export const A2A_TASK_NOT_FOUND = -32001
export const A2A_AUTH_REQUIRED = -32004

// ── Agent Card ────────────────────────────────────────────────────────────

export type AgentSkill = {
  id: string
  name: string
  description: string
  tags: string[]
  examples?: string[]
}

export type AgentCard = {
  protocolVersion: string
  name: string
  description: string
  url: string
  version: string
  capabilities: { streaming: boolean; pushNotifications: boolean }
  defaultInputModes: string[]
  defaultOutputModes: string[]
  securitySchemes: Record<string, { type: string; scheme?: string; description?: string; protocol?: string }>
  security: Array<Record<string, string[]>>
  skills: AgentSkill[]
}

// ── A2A Task ──────────────────────────────────────────────────────────────

export type A2ATaskState =
  | 'submitted'
  | 'working'
  | 'input-required'
  | 'completed'
  | 'failed'
  | 'canceled'

export type A2ATask = {
  id: string
  contextId: string
  kind: 'task'
  status: { state: A2ATaskState; timestamp: string }
  metadata?: Record<string, unknown>
}
