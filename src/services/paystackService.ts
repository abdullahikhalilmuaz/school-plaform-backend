const PAYSTACK_BASE_URL =
  process.env.PAYSTACK_BASE_URL || "https://api.paystack.co";

const getSecretKey = (): string => {
  const key = process.env.PAYSTACK_SECRET_KEY;

  if (!key) {
    throw new Error("PAYSTACK_SECRET_KEY is not configured.");
  }

  return key;
};

interface InitializePaymentParams {
  email: string;
  amount: number; // Kobo
  reference: string;
  callbackUrl: string;
  metadata?: Record<string, unknown>;
}

export const initializePaystackPayment = async (
  params: InitializePaymentParams,
) => {
  const response = await fetch(`${PAYSTACK_BASE_URL}/transaction/initialize`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${getSecretKey()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      email: params.email,
      amount: params.amount,
      reference: params.reference,
      callback_url: params.callbackUrl,
      metadata: params.metadata,
      currency: "NGN",
      channels: ["card", "bank", "ussd", "bank_transfer"],
    }),
  });

  const result = await response.json();

  if (!response.ok || !result.status) {
    throw new Error(result.message || "Unable to initialize Paystack payment.");
  }

  return result.data;
};

export const verifyPaystackPayment = async (reference: string) => {
  const response = await fetch(
    `${PAYSTACK_BASE_URL}/transaction/verify/${encodeURIComponent(reference)}`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${getSecretKey()}`,
      },
    },
  );

  const result = await response.json();

  if (!response.ok || !result.status) {
    throw new Error(result.message || "Payment verification failed.");
  }

  return result.data;
};

export const verifyPaystackWebhookSignature = (
  signature: string | undefined,
  rawBody: Buffer,
): boolean => {
  const crypto = require("crypto");

  if (!signature) return false;

  const expectedSignature = crypto
    .createHmac("sha512", getSecretKey())
    .update(rawBody)
    .digest("hex");

  const received = Buffer.from(signature, "hex");
  const expected = Buffer.from(expectedSignature, "hex");

  return (
    received.length === expected.length &&
    crypto.timingSafeEqual(received, expected)
  );
};
