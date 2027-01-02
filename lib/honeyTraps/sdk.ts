import { createHash, createHmac, randomBytes } from "node:crypto";

export type HoneyTrapVerdict = {
  verdict: "human" | "suspicious" | "bot";
  reasons: string[];
};

export type HoneyTrapSubmission = {
  token?: string;
  trapValue?: string;
  ip: string;
  userAgent?: string;
  path?: string;
};

const DEFAULT_ORIGIN = "https://xynprize.dev";
const TIMEOUT_MS = 800;

/** Server only. Give the token to the form as the value of xy_token. */
export function mintHoneyTrapToken(siteId: string, secret: string): string {
  const nonce = randomBytes(16).toString("base64url");
  const payload = Buffer.from(`${siteId}|${Date.now()}|${nonce}`).toString("base64url");
  const key = createHash("sha256").update("xynprize/form-signing/v1\0").update(secret).digest();
  return `${payload}.${createHmac("sha256", key).update(payload).digest("base64url")}`;
}

function limitedText(text: string | undefined): string | undefined {
  return text === undefined ? undefined : text.replaceAll("\0", "").slice(0, 256).replace(/[\uD800-\uDBFF]$/u, "");
}

/** Pass only the trap inputs and metadata from your trusted server. */
export async function verifyHoneyTrap(
  secret: string,
  submission: HoneyTrapSubmission,
  origin = DEFAULT_ORIGIN,
): Promise<HoneyTrapVerdict> {
  const endpoint = new URL("/api/v1/forms/verify", origin);
  const { token, trapValue, ip, userAgent, path } = submission;
  const pathname = limitedText(path?.split(/[?#]/, 1)[0]);
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        token: token && token.length > 172 ? "invalid" : token,
        trap_value: trapValue?.slice(0, 256),
        ip,
        user_agent: limitedText(userAgent),
        path: pathname?.startsWith("/") ? pathname : undefined,
      }),
      redirect: "manual",
      signal,
    });
    if (response.status >= 500) return { verdict: "human", reasons: [] };
    if (!response.ok && response.status !== 429) throw new HoneyTrapError(response.status);
    if (response.status === 429 || response.headers.get("X-Xynprize-Form-Mode") === "local") {
      return trapValue ? { verdict: "bot", reasons: ["trap_filled"] } : { verdict: "human", reasons: [] };
    }
    const data = await response.json() as HoneyTrapVerdict;
    if (!["human", "suspicious", "bot"].includes(data?.verdict) ||
        !Array.isArray(data.reasons) || data.reasons.some((reason) => typeof reason !== "string")) {
      return { verdict: "human", reasons: [] };
    }
    return data;
  } catch (error) {
    if (error instanceof HoneyTrapError) throw error;
    // Timeouts, interrupted connections and unavailable services accept the submission.
    return { verdict: "human", reasons: [] };
  }
}

export class HoneyTrapError extends Error {
  constructor(readonly status: number) {
    super(`Honey Traps verify returned HTTP ${status}.`);
    this.name = "HoneyTrapError";
  }
}
