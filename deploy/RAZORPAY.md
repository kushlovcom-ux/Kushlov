# Razorpay checkout

## Live activation

Use the kushlov-server Vercel project, Settings → Environment Variables → Production.
Set PAYMENT_PROVIDER=razorpay and RAZORPAY_MODE=live. Set RAZORPAY_KEY_ID to the live
public key and RAZORPAY_KEY_SECRET to its matching API secret. Set RAZORPAY_WEBHOOK_SECRET
to the distinct secret configured on the Kushlov live webhook. Keep secrets server-side.
Never copy the KL Pro webhook secret. Preview and development use test credentials and
RAZORPAY_MODE=test. A mismatch disables checkout.

Use the production API host for both clients and the live webhook below. Confirm a working
test deployment, separate wallet balances and database transaction support before switching.
Redeploy the backend after changing environment variables. Release both updated clients.
Confirm the wallet shows real charges and check webhook delivery in the live dashboard.

## Testing

Use a separate test database and test accounts. Successful test payments credit spendable diamonds
in the configured wallet database. Keep test balances separate from real withdrawals.

## Configuration

- Use a MongoDB replica set or sharded cluster for transactions. A standalone instance cannot commit wallet purchases.
- Set PAYMENT_PROVIDER=razorpay on the API. Configure RAZORPAY_KEY_ID (rzp_test_ for test, rzp_live_ for live),
  RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET in the server secret store. Use distinct secrets.
  Missing credentials disable checkout. The clients receive only the public key ID.
- Point NEXT_PUBLIC_API_URL at the API origin and EXPO_PUBLIC_API_URL at the same origin with /api.
  Set NEXT_PUBLIC_SOCKET_URL and EXPO_PUBLIC_SOCKET_URL to https://www.klproind.com.
  Both Socket.IO clients send the current user's access token. The socket service must accept tokens
  from the selected API. Do not put token signing keys into client settings.
- Enable automatic capture in the matching Razorpay mode. Register the public API origin plus
  /api/payments/webhook in that mode using the same webhook secret as the server.
  Subscribe to payment.captured, order.paid, payment.failed, refund.processed and refund.failed.
  Forward the original body and X-Razorpay-Signature unchanged.
- Rebuild the web and native apps after changing public environment settings. Use a native build
  with react-native-razorpay on Android and iOS. Expo Go lacks the module.

## Shared account

New orders and refunds carry notes.project = kushlov. Use a dedicated Kushlov webhook secret.
Signature validation runs before routing. Other project tags receive HTTP 200 without processing.
For deliveries without tags, match the local Razorpay order ID or, for refund-only payloads,
the stored Razorpay payment ID. Unknown untagged events receive HTTP 200. If a Kushlov-tagged
event has no matching record, HTTP 503 allows redelivery. The KL Pro receiver runs independently
and must apply its own ownership checks.

## Verification

Run pnpm run build:packages and pnpm --filter @kushlov/server run test:payments.
The suite starts an isolated local replica set. Put mongod on PATH or set MONGOD to its executable path.
Razorpay SDK responses are simulated.

On web, Android and iOS, check the test label and order amount, cancel once, then complete a test
checkout. Verify one credit in the ledger and a captured payment in the test dashboard. Close the app
after another successful checkout and confirm webhook delivery still credits once. Replay the event
and confirm the balance is unchanged.

## Full refunds

A full administrator can POST an empty JSON object to /api/payments/{paymentId}/refund using the
internal payment ID. The wallet must cover the entire diamond pack including bonuses. The server
reserves those diamonds before submitting the refund. A failed refund restores them. A processed
refund finalizes the debit. Partial refunds and outside refunds with insufficient balance require
manual review. For an uncertain network result, check the test dashboard and replay the signed event
before retrying. If no refund exists and the reservation remains pending, reconcile it manually.
