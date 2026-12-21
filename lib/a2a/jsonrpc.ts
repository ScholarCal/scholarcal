import {
  RPC_INVALID_REQUEST,
  type JsonRpcFailure,
  type JsonRpcId,
  type JsonRpcRequest,
  type JsonRpcSuccess,
} from './types'

export function rpcResult(id: JsonRpcId, result: unknown): JsonRpcSuccess {
  return { jsonrpc: '2.0', id, result }
}

export function rpcError(id: JsonRpcId, code: number, message: string, data?: unknown): JsonRpcFailure {
  return { jsonrpc: '2.0', id, error: { code, message, ...(data !== undefined ? { data } : {}) } }
}

export type ParsedRpc =
  | { ok: true; request: JsonRpcRequest }
  | { ok: false; error: JsonRpcFailure }

/** Validate a JSON-RPC 2.0 request object (already JSON-parsed). */
export function parseJsonRpc(body: unknown): ParsedRpc {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: rpcError(null, RPC_INVALID_REQUEST, 'Request must be a JSON-RPC object') }
  }
  const req = body as Record<string, unknown>
  const id = (req.id === undefined ? null : req.id) as JsonRpcId

  if (req.jsonrpc !== '2.0') {
    return { ok: false, error: rpcError(id, RPC_INVALID_REQUEST, 'jsonrpc must be "2.0"') }
  }
  if (typeof req.method !== 'string' || req.method.length === 0) {
    return { ok: false, error: rpcError(id, RPC_INVALID_REQUEST, 'method is required') }
  }
  return {
    ok: true,
    request: { jsonrpc: '2.0', id, method: req.method, params: req.params },
  }
}
