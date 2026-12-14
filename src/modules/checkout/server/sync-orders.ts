import type { Payload } from "payload";

import { stripe } from "@/lib/stripe";
import { ExpandedLineItem } from "@/modules/checkout/types";

interface SyncOrdersParams {
  payload: Payload;
  sessionId: string;
  stripeAccountId?: string;
  expectedUserId?: string;
}

export async function syncOrdersFromCheckoutSession({
  payload,
  sessionId,
  stripeAccountId,
  expectedUserId,
}: SyncOrdersParams) {
  const expandedSession = await stripe.checkout.sessions.retrieve(
    sessionId,
    {
      expand: ["line_items.data.price.product"],
    },
    stripeAccountId ? { stripeAccount: stripeAccountId } : undefined,
  );

  if (expandedSession.payment_status !== "paid") {
    return { created: 0, total: 0 };
  }

  const userId = expandedSession.metadata?.userId;
  if (!userId) {
    throw new Error("User ID is required");
  }

  if (expectedUserId && userId !== expectedUserId) {
    throw new Error("Checkout session does not belong to current user");
  }

  const user = await payload.findByID({
    collection: "users",
    id: userId,
  });

  if (!user) {
    throw new Error("User not found");
  }

  if (
    !expandedSession.line_items?.data ||
    !expandedSession.line_items.data.length
  ) {
    throw new Error("No line items found");
  }

  const lineItems = expandedSession.line_items.data as ExpandedLineItem[];
  let created = 0;

  for (const item of lineItems) {
    const productId = item.price.product.metadata.id;
    if (!productId) {
      continue;
    }

    const existingOrder = await payload.find({
      collection: "orders",
      limit: 1,
      pagination: false,
      where: {
        and: [
          {
            stripeCheckoutSessionId: {
              equals: expandedSession.id,
            },
          },
          {
            product: {
              equals: productId,
            },
          },
          {
            user: {
              equals: user.id,
            },
          },
        ],
      },
    });

    if (existingOrder.docs.length > 0) {
      continue;
    }

    await payload.create({
      collection: "orders",
      data: {
        stripeCheckoutSessionId: expandedSession.id,
        stripeAccountId: stripeAccountId,
        user: user.id,
        product: productId,
        name: item.price.product.name,
      },
    });
    created += 1;
  }

  return { created, total: lineItems.length };
}
