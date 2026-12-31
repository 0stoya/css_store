import { redirect } from "next/navigation";
import { getMagentoConfig } from "@/lib/config";
import { orderChannelHeaders, delegatedRequestHeaders } from "@/lib/magento/order-channel";

type GraphQLErrorItem = { message?: string; path?: unknown; extensions?: { category?: string } };
type GraphQLBody<T> = { data?: T; errors?: GraphQLErrorItem[] };

export class MagentoGraphQLError extends Error {
  constructor(
    message: string,
    public readonly category?: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "MagentoGraphQLError";
  }
}

// Keep partial data private to the basket recovery read. Never attach customer
// data to the thrown error (Next may log the error object), or relax the strict
// behaviour used by checkout, permissions, or mutations.
type BasketPageItemFailure = {
  partialData: unknown;
  failedIndexes: number[];
  variantOnly: boolean;
};
const basketPageItemFailures = new WeakMap<MagentoGraphQLError, BasketPageItemFailure>();

export function getBasketPageItemFailure(error: unknown) {
  return error instanceof MagentoGraphQLError ? basketPageItemFailures.get(error) : undefined;
}

function basketItemFailureIndex(error: GraphQLErrorItem): number | null {
  const path = error.path;
  const category = error.extensions?.category;
  if (category && !["internal", "graphql-no-such-entity", "graphql-serialization"].includes(category)) return null;
  if (!Array.isArray(path) || path.length < 3 || path[0] !== "customerCart"
      || path[1] !== "items" || !Number.isInteger(path[2]) || path[2] < 0) return null;
  return path[2];
}

function graphQLOperationName(query: string) {
  return query.match(/\b(?:query|mutation)\s+([A-Za-z0-9_]+)/)?.[1] || "AnonymousGraphQL";
}

// Fixed operation/field allowlists: no raw Magento messages, variables,
// response payloads, credentials, IDs or untrusted extension values in logs.
const CART_DIAGNOSTIC_OPERATIONS = new Set([
  "StoreCustomerCartSummary", "StoreCustomerCartWriteContext", "StoreCustomerCart",
  "StoreBasketPage", "StoreBasketPageRecovery", "StoreBasketPageRecoveryBasic", "StoreRemoveCartItem", "StoreUpdateCartItem",
  "StoreEmployeeConfiguration", "StoreActiveEmployees", "StoreBuyableEmployees",
  "StoreAddProducts", "StoreAddGroupedConfigurable", "StoreAddNativeGrouped",
  "StoreAssignCartEmployee", "StoreAssignCartItemEmployee",
]);
const CART_DIAGNOSTIC_FIELDS = new Set([
  "customerCart", "id", "total_quantity", "itemsV2", "items", "uid",
  "quantity", "product", "sku", "name", "configured_variant", "configurable_options", "css_employee",
  "employee_id", "employee_name", "employee_code", "company_id", "active",
  "full_name", "department", "purchase_control_role_id",
  "css_company_employee_configuration", "css_company_employees",
  "css_company_buyable_employees", "uses_employee", "multi_employee_basket",
  "page_info", "current_page", "total_pages", "total_count",
  "prices", "css_kit", "css_purchase_eligibility", "css_company_credit",
  "css_company_discount", "css_stock_info", "css_purchase_constraints",
  "addProductsToCart", "removeItemFromCart", "updateCartItems", "cssAddGroupedConfigurableProductsToCart",
  "cssAddNativeGroupedProductsToCart", "cssAssignCartEmployee",
  "cssAssignCartItemEmployee", "cart", "user_errors", "purchase_decision",
]);
const CART_DIAGNOSTIC_CATEGORIES = new Set([
  "graphql-authentication", "graphql-authorization", "graphql-input",
  "graphql-no-such-entity", "internal", "graphql-serialization",
]);
function diagnosticPath(value: unknown): string {
  if (!Array.isArray(value) || value.length === 0) return "(not supplied)";
  return value.slice(0, 12).map(part =>
    typeof part === "number" ? "[index]" :
      typeof part === "string" && CART_DIAGNOSTIC_FIELDS.has(part) ? part : "[other]"
  ).join(".");
}
function logCartDiagnostic(operation: string, token: string | undefined, status: number,
  errors: GraphQLErrorItem[] | undefined) {
  if (!CART_DIAGNOSTIC_OPERATIONS.has(operation)) return;
  const safeErrors = Array.isArray(errors) ? errors : [];
  console.warn("[store:cart-gql]", JSON.stringify({
    operation,
    tokenKind: token?.startsWith("cssimp1_") ? "delegated" : token ? "customer-token" : "none",
    http: status,
    errorCount: safeErrors.length,
    errors: safeErrors.slice(0, 3).map(error => ({
      path: diagnosticPath(error?.path),
      category: typeof error?.extensions?.category === "string"
        && CART_DIAGNOSTIC_CATEGORIES.has(error.extensions.category)
        ? error.extensions.category : "(not supplied or unrecognized)",
    })),
  }));
}

function graphQLTimingThreshold() {
  const value = Number(process.env.MAGENTO_GRAPHQL_TIMING_THRESHOLD_MS || "0");
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function graphQLTimeoutMs() {
  const value = Number(process.env.MAGENTO_GRAPHQL_TIMEOUT_MS || "15000");
  return Number.isInteger(value) && value >= 1000 && value <= 60000 ? value : 15000;
}

function logGraphQLTiming(
  operation: string,
  startedAt: number,
  outcome: string,
  status?: number,
) {
  if (process.env.MAGENTO_GRAPHQL_TIMING !== "1") return;

  const elapsed = Date.now() - startedAt;
  if (elapsed < graphQLTimingThreshold()) return;

  const statusText = typeof status === "number" ? ` http=${status}` : "";
  console.info(`[magento:gql] ${operation} ${elapsed}ms ${outcome}${statusText}`);
}

function isCustomerSessionFailure(status: number, error?: GraphQLErrorItem) {
  // A 403 is also returned by Magento for legitimate company/role ACL
  // denials (e.g. a buyer probing APPROVAL or PO scope). Those are not
  // expired customer sessions and must not clear a valid token.
  if (status === 401) return true;

  const category = error?.extensions?.category?.toLowerCase() || "";
  const message = error?.message?.toLowerCase() || "";
  if (category === "graphql-authentication") return true;
  if (category !== "graphql-authorization") return false;

  return message.includes("current customer isn't authorized")
    || message.includes("current customer is not authorized")
    || (message.includes("customer token") && (message.includes("expired") || message.includes("invalid")))
    || (message.includes("consumer") && message.includes("not authorized"));
}

async function readGraphQLBody<T>(response: Response) {
  try {
    return (await response.json()) as GraphQLBody<T>;
  } catch {
    return null;
  }
}

export async function magentoGraphQL<T>(query: string, variables: Record<string, unknown> = {}, token?: string): Promise<T> {
  const { graphqlUrl, storeCode } = getMagentoConfig();
  const operation = graphQLOperationName(query);
  const startedAt = Date.now();
  const bodyText = JSON.stringify({ query, variables });
  const delegated = Boolean(token?.startsWith("cssimp1_"));
  let response: Response;

  try {
    // Lazy import avoids consulting request headers on ordinary customer traffic.
    const generation = delegated ? await (await import("@/lib/delegation-session")).getBrowserGeneration() : null;
    response = await fetch(graphqlUrl, {
      method: "POST",
      headers: {
        Store: storeCode,
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...orderChannelHeaders(operation, variables),
        ...(delegated && token ? delegatedRequestHeaders(token, storeCode, bodyText, generation) : {}),
      },
      body: bodyText,
      cache: "no-store",
      signal: AbortSignal.timeout(graphQLTimeoutMs()),
    });
  } catch {
    logGraphQLTiming(operation, startedAt, "network-error");
    throw new MagentoGraphQLError("Magento GraphQL is unavailable.");
  }

  const body = await readGraphQLBody<T>(response);
  const firstError = body?.errors?.[0];
  // Only retry a read rejected before execution by a pre-upgrade schema.
  if (response.status === 200 && body?.errors?.length === 1 && !body.data && firstError &&
      ["StoreBasketPage", "StoreBasketPageRecovery", "StoreReviewPage"].includes(operation) &&
      /^\s*query\s/.test(query) && !firstError.path &&
      (!firstError.extensions?.category || firstError.extensions.category === "graphql-input") &&
      /^Cannot query field ["']approval_reasons["'] on type ["']CssCartPurchaseEligibility["'](?:\.|$)/.test(firstError.message ?? "")) {
    const legacy = query.replace(/\s+approval_reasons\s*\{[^{}]+\}/, "");
    if (legacy !== query) return magentoGraphQL<T>(legacy, variables, token);
  }
  if (firstError || !response.ok || !body?.data) {
    logCartDiagnostic(operation, token, response.status, body?.errors);
  }

  if (token && isCustomerSessionFailure(response.status, firstError)) {
    logGraphQLTiming(operation, startedAt, "session-expired", response.status);
    if (delegated) {
      const { getDelegationScope } = await import("@/lib/delegation-session");
      const { scopedStorePath } = await import("@/lib/delegated-origin");
      redirect(scopedStorePath(await getDelegationScope(), "/delegated?error=expired"));
    }
    redirect("/api/auth/session-expired");
  }

  if (!response.ok) {
    logGraphQLTiming(operation, startedAt, "http-error", response.status);
    const fallback = response.status >= 500
      ? "Magento GraphQL is unavailable."
      : `Magento GraphQL request failed (HTTP ${response.status}).`;
    throw new MagentoGraphQLError(firstError?.message || fallback, firstError?.extensions?.category, response.status);
  }

  if (firstError) {
    logGraphQLTiming(operation, startedAt, "graphql-error", response.status);
    const error = new MagentoGraphQLError(firstError.message || "Magento GraphQL request failed.", firstError.extensions?.category, response.status);
    if ((operation === "StoreBasketPage" || operation === "StoreBasketPageRecovery")
        && token && response.status === 200 && body?.errors?.length) {
      const indexes = body.errors.map(basketItemFailureIndex);
      if (indexes.every((index): index is number => index !== null)) {
        const variantOnly = body.errors.every(entry => Array.isArray(entry.path) && entry.path[3] === "configured_variant");
        basketPageItemFailures.set(error, { partialData: body.data, failedIndexes: indexes, variantOnly });
      }
    }
    throw error;
  }
  if (!body?.data) {
    logGraphQLTiming(operation, startedAt, "no-data", response.status);
    throw new MagentoGraphQLError("Magento GraphQL returned no data.", undefined, response.status);
  }

  logGraphQLTiming(operation, startedAt, "ok", response.status);
  return body.data;
}
