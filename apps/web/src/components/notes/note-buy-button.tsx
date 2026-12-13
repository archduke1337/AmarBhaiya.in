"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";

type NoteBuyButtonProps = {
  resourceId: string;
  title: string;
  priceInr: number;
  userName?: string;
  userEmail?: string;
};

type RazorpayPaymentSuccessResponse = {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
};

declare global {
  interface Window {
    Razorpay: new (options: Record<string, unknown>) => {
      open: () => void;
      on: (event: string, callback: () => void) => void;
    };
  }
}

export function NoteBuyButton({
  resourceId,
  title,
  priceInr,
  userName,
  userEmail,
}: NoteBuyButtonProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleBuy() {
    setLoading(true);
    setError("");

    try {
      const res = await fetch("/api/resources/purchase/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resourceId, currency: "INR" }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error || "Failed to create order");
      }
      const { keyId, orderId, amount, currency } = await res.json();

      if (!window.Razorpay) {
        await new Promise<void>((resolve, reject) => {
          const script = document.createElement("script");
          script.src = "https://checkout.razorpay.com/v1/checkout.js";
          script.onload = () => resolve();
          script.onerror = () => reject(new Error("Failed to load Razorpay"));
          document.head.appendChild(script);
        });
      }

      const rzp = new window.Razorpay({
        key: keyId,
        amount,
        currency,
        name: "AmarBhaiya",
        description: title,
        order_id: orderId,
        prefill: {
          name: userName ?? "",
          email: userEmail ?? "",
        },
        theme: {
          color: "#000000",
        },
        handler: async function (response: RazorpayPaymentSuccessResponse) {
          try {
            const verifyResponse = await fetch("/api/resources/purchase/verify", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                resourceId,
                orderId: response.razorpay_order_id,
                paymentId: response.razorpay_payment_id,
                signature: response.razorpay_signature,
              }),
            });
            const verifyData = await verifyResponse.json().catch(() => null);
            if (!verifyResponse.ok) {
              throw new Error(verifyData?.error || "Payment verification failed.");
            }
            window.location.href = `/app/notes?note=${encodeURIComponent(resourceId)}&payment=success`;
          } catch (verifyError) {
            setError(
              verifyError instanceof Error
                ? verifyError.message
                : "Payment completed, but we could not confirm access yet."
            );
            setLoading(false);
          }
        },
        modal: {
          ondismiss: function () {
            setLoading(false);
          },
        },
      });

      rzp.on("payment.failed", function () {
        setError("Payment failed. Please try again.");
        setLoading(false);
      });

      rzp.open();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      setLoading(false);
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <Button onClick={handleBuy} disabled={loading} size="lg" variant="secondary" type="button">
        {loading ? "Processing…" : `Buy — ₹${priceInr.toLocaleString("en-IN")}`}
      </Button>
      {error && (
        <p
          role="alert"
          className="rounded-[calc(var(--radius)+4px)] border-2 border-destructive bg-destructive/10 px-3 py-2 text-xs font-semibold text-destructive"
        >
          {error}
        </p>
      )}
    </div>
  );
}
