import type { Stripe } from "stripe";
import { getPayload } from "payload";
import config from "@payload-config";
import { NextResponse } from "next/server";

import { stripe } from "@/lib/stripe";
import { syncOrdersFromCheckoutSession } from "@/modules/checkout/server/sync-orders";

export async function POST(req: Request) {
    let event: Stripe.Event;

    try {
        event = stripe.webhooks.constructEvent(
            await (await req.blob()).text(),
            req.headers.get("stripe-signature") as string,
            process.env.STRIPE_WEBHOOK_SECRET as string,
        )
    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error";

        if (error instanceof Error) {
            console.log(error);
        }

        console.log(`❌ Error message: ${errorMessage}`);
        return NextResponse.json(
            { message: `Webhook Error: ${errorMessage}` },
            { status: 400 }
        )
    }

    console.log("✅ Success:", event.id);

    const permittedEvents: string[] = [
        "checkout.session.completed",
        "account.updated"
    ];

    const payload = await getPayload({ config });
    if (permittedEvents.includes(event.type)) {
        let data;

        try {
            switch (event.type) {
                case "checkout.session.completed":
                    data = event.data.object as Stripe.Checkout.Session;

                    await syncOrdersFromCheckoutSession({
                        payload,
                        sessionId: data.id,
                        stripeAccountId: event.account,
                    });
                    break;
                case "account.updated":
                    data = event.data.object as Stripe.Account;

                    await payload.update({
                        collection: "tenants",
                        where: {
                            stripeAccountId: {
                                equals: data.id,
                            },
                        },
                        data: {
                            stripeDetailsSubmitted: data.details_submitted,
                        },
                    });

                    break;
                default:
                    throw new Error(`Unhandled event: ${event.type}`);
            }
        } catch (error) {
            console.log(error)
            return NextResponse.json(
                { message: "Webhook handler failed" },
                { status: 500 }
            );
        }
    }

    return NextResponse.json({ message: "Received" }, { status: 200 });
};