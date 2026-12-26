import { defineSecret } from "@kamski-js/backend";

export const sessionSecretSpec = defineSecret({
  developmentDefault: "corner-shop-development-session-secret",
  name: "SESSION_SECRET",
  previousName: "SESSION_SECRET_PREVIOUS",
});

export const paymentWebhookSecretSpec = defineSecret({
  developmentDefault: "corner-shop-development-payment-webhook-secret",
  name: "PAYMENT_WEBHOOK_SECRET",
});
