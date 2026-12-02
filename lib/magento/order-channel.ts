import { createHash, createHmac, randomBytes } from "node:crypto";

/**
 * Only the server-side checkout order mutations receive a signed origin.
 * Never expose the shared key to the browser or sign arbitrary GraphQL calls.
 */
const ORDER_OPERATIONS = new Set(["StorePlaceOrder", "StoreSubmitCreditOrder"]);

export function orderChannelHeaders(operation: string, variables: Record<string, unknown>): Record<string, string> {
  if (!ORDER_OPERATIONS.has(operation) || process.env.CSS_STORE_ORDER_CHANNEL_ENABLED !== "1") {
    return {};
  }

  const cartId = variables.cartId;
  const key = process.env.CSS_STORE_ORDER_CHANNEL_SIGNING_KEY;
  if (typeof cartId !== "string" || !cartId || cartId.length > 512 || !key || key.length < 32) {
    // Never quietly place a headless checkout that might receive a Hyvä email.
    throw new Error("Headless email routing is enabled but its Magento order signature is not configured.");
  }

  const timestamp = String(Math.floor(Date.now() / 1000));
  const payload = `v1\n${operation}\n${cartId}\n${timestamp}`;
  const signature = createHmac("sha256", key).update(payload).digest("hex");

  return {
    "X-CSS-Order-Channel": "css_store",
    "X-CSS-Order-Timestamp": timestamp,
    "X-CSS-Order-Signature": signature,
  };
}

/** Same server secret, separately domain-separated exact GraphQL body signature. */
export function delegatedRequestHeaders(token: string, storeCode: string, body: string, generation: string | null): Record<string, string> {
  const key = process.env.CSS_STORE_ORDER_CHANNEL_SIGNING_KEY;
  if (!generation || !/^s-[0-9]{10}-[a-f0-9]{32}$/.test(generation) || !/^cssimp1_[A-Za-z0-9_-]{43}$/.test(token)
    || process.env.CSS_STORE_ORDER_CHANNEL_ENABLED !== "1" || !key || key.length < 32) {
    throw new Error("Delegated Store signing is not configured.");
  }
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = randomBytes(32).toString("hex");
  const digest = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
  const message = ["css-delegated-graphql-v2", generation, storeCode, digest(token), timestamp, nonce, digest(body)].join("\n");
  return {
    "X-CSS-Delegation-Generation": generation,
    "X-CSS-Delegation-Timestamp": timestamp,
    "X-CSS-Delegation-Nonce": nonce,
    "X-CSS-Delegation-Signature": createHmac("sha256", key).update(message).digest("hex"),
  };
}
