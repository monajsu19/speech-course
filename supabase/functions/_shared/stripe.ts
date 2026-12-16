// Small Stripe REST client shared by create-payment-intent and stripe-webhook.
// Needs the STRIPE_SECRET_KEY secret.

const STRIPE_API = "https://api.stripe.com/v1";
// Pinned so response shapes (e.g. invoice.confirmation_secret) don't shift under us
const STRIPE_VERSION = "2025-03-31.basil";

export class StripeError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}

// GET without params, POST with them; pass method "DELETE" to cancel things
export async function stripe(path: string, params?: Record<string, string>, method?: "DELETE"): Promise<any> {
  const res = await fetch(`${STRIPE_API}${path}`, {
    method: method ?? (params ? "POST" : "GET"),
    headers: {
      Authorization: `Bearer ${Deno.env.get("STRIPE_SECRET_KEY")}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "Stripe-Version": STRIPE_VERSION,
    },
    body: params ? new URLSearchParams(params).toString() : undefined,
  });
  const body = await res.json();
  if (!res.ok) throw new StripeError(body.error?.message || `Stripe error ${res.status}`, body.error?.code);
  return body;
}
