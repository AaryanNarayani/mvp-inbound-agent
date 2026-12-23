// REQ-DEV-002: POST a correctly signed fake inbound webhook to the local server.
// Usage: npm run simulate -- "hi, are you open today?"
//        FROM=919876543210 NAME="Ravi" npm run simulate -- "need an appointment"
//        npm run simulate -- --image            (sends an unsupported media message)
import { existsSync } from "node:fs";
import { createHmac } from "node:crypto";

if (existsSync(".env")) process.loadEnvFile(".env");

const secret = process.env.META_APP_SECRET;
const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID ?? "PNID";
if (!secret) {
  console.error("META_APP_SECRET is required (it signs the fake webhook).");
  process.exit(1);
}

const args = process.argv.slice(2);
const isImage = args.includes("--image");
const text = args.filter((a) => a !== "--image").join(" ") || "hi";
const from = process.env.FROM ?? "919999999999";
const name = process.env.NAME ?? "Test Patient";
const port = process.env.PORT ?? "3000";
const id = `wamid.sim.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;

const message = isImage
  ? { id, from, timestamp: String(Math.floor(Date.now() / 1000)), type: "image", image: { id: "fake", mime_type: "image/jpeg", sha256: "x" } }
  : { id, from, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } };

const payload = {
  object: "whatsapp_business_account",
  entry: [
    {
      id: "WABA_ID",
      changes: [
        {
          field: "messages",
          value: {
            messaging_product: "whatsapp",
            metadata: { display_phone_number: "15550000000", phone_number_id: phoneNumberId },
            contacts: [{ wa_id: from, profile: { name } }],
            messages: [message],
          },
        },
      ],
    },
  ],
};

const raw = JSON.stringify(payload);
const signature = "sha256=" + createHmac("sha256", secret).update(raw).digest("hex");
const res = await fetch(`http://localhost:${port}/webhook`, {
  method: "POST",
  headers: { "Content-Type": "application/json", "X-Hub-Signature-256": signature },
  body: raw,
});
console.log(`${res.status} ${await res.text()}  (from ${from}: ${isImage ? "[image]" : text})`);
