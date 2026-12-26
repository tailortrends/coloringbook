import Stripe from "stripe";
import { getEnv } from "@/lib/env";

let cachedClient: Stripe | null = null;
let cachedKey: string | null = null;

export function getStripeClient(): Stripe | null {
  const env = getEnv();
  const key = env.STRIPE_SECRET_KEY.trim();
  if (!key || key === "sk_test_replace_me") {
    return null;
  }
  if (cachedClient && cachedKey === key) {
    return cachedClient;
  }
  cachedClient = new Stripe(key, {
    typescript: true,
  });
  cachedKey = key;
  return cachedClient;
}

export function requireStripeClient(): Stripe {
  const client = getStripeClient();
  if (!client) {
    throw new Error("Stripe is not configured. Add STRIPE_SECRET_KEY (test mode) in .env.local.");
  }
  return client;
}

export function getStripeWebhookSecret(): string | null {
  const secret = getEnv().STRIPE_WEBHOOK_SECRET.trim();
  if (!secret || secret === "whsec_replace_me") return null;
  return secret;
}
