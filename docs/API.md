# Smart Sanitary Pad Dispenser — API & Protocol Reference

Base URL: `http://localhost:4000` (or `https://api.your-domain.com` in production)

## 1. Public Customer & Razorpay Standard Web Checkout

### `GET /api/public/devices/:deviceCode`
Returns public dispenser availability, location, product metadata, and current authoritative price in paise and INR.

### `POST /api/create-order`
Creates a Razorpay Order (`POST https://api.razorpay.com/v1/orders`).
- **Dispenser flow body**: `{ "deviceCode": "SPD001" }` — looks up the latest configured database price and creates `QrPaymentSession`, `PaymentTransaction`, Razorpay Order, and optional Dynamic Single-Use UPI QR.
- **Standard Checkout body**: `{ "amount": 1000, "currency": "INR", "receipt": "rcpt_001" }` — validates `amount >= 100` paise.
- **Response (`200`)**: `{ "order_id": "order_...", "amount": 1000, "currency": "INR", ... }`

### `POST /api/verify-payment`
Verifies Razorpay payment signature (`HMAC-SHA256(order_id + "|" + payment_id, RAZORPAY_KEY_SECRET)`) and fetches the payment from Razorpay API to confirm `amount`, `currency`, `order_id`, and `status`.
- **Body**: `{ "razorpay_order_id": "...", "razorpay_payment_id": "...", "razorpay_signature": "..." }`
- **Responses**: `200 { verified: true, ... }` or `400 { verified: false, error: "..." }`

### `GET /api/public/sessions/:sessionId/status`
Returns real-time payment and ESP32 dispensing status for customer UI polling fallback.

---

## 2. Razorpay Signed Webhooks

### `POST /api/webhooks/razorpay`
Mounted with raw body parser. Verifies `X-Razorpay-Signature` with `RAZORPAY_WEBHOOK_SECRET` and deduplicates using `X-Razorpay-Event-Id`.
Supported events: `payment.captured`, `order.paid`, `qr_code.credited`, `payment.failed`, `refund.processed`, `refund.failed`.

---

## 3. ESP32 Hardware Endpoints (Authenticated)

Required headers on all `/api/esp32/*` requests:
- `x-device-code`: e.g., `SPD001`
- `x-device-key`: Provisioned `clientKey`
- `x-device-secret`: Provisioned raw `deviceSecret`

### `POST /api/esp32/heartbeat`
Reports Wi-Fi RSSI, firmware version, uptime, free heap, sensor health, and optional load-cell stock estimate.

### `GET /api/esp32/commands/pending`
HTTPS fallback poll returning active HMAC-SHA256-signed dispensing authorizations within TTL.

### `POST /api/esp32/dispense-feedback`
Reports granular hardware states:
`COMMAND_ACKNOWLEDGED`, `DISPENSING_STARTED`, `PRODUCT_DETECTED_AT_CHUTE`, `COLLECTION_NOT_CONFIRMED`, `DISPENSING_FAILED`, `SENSOR_ERROR`, `MOTOR_ERROR`.

### MQTT Topics
- Subscribe (ESP32): `dispenser/<deviceCode>/command`
- Publish (ESP32): `dispenser/<deviceCode>/heartbeat`, `dispenser/<deviceCode>/dispense-result`, `dispenser/<deviceCode>/telemetry`

---

## 4. Administrator Endpoints (JWT Bearer + RBAC)

- `POST /api/auth/login` / `GET /api/auth/me`
- `GET /api/devices`, `POST /api/devices`, `PATCH /api/devices/:id`, `DELETE /api/devices/:id`
- `GET /api/devices/:id/qr`, `GET /api/qr-sessions`
- `POST /api/devices/:id/credentials/rotate`, `POST /api/devices/:id/credentials/revoke`
- `PUT /api/devices/:id/price`, `GET /api/devices/:id/price-history`
- `GET /api/inventory`, `POST /api/devices/:id/refill`
- `GET /api/transactions`, `POST /api/transactions/:id/refund`, `GET /api/refunds`
- `GET /api/dispensing-events`
- `GET /api/analytics/overview`, `GET /api/analytics/series`
- `GET /api/reports/transactions.csv`, `GET /api/reports/transactions.xlsx`
- `GET /api/notifications`, `PATCH /api/notifications/:id/read`, `POST /api/notifications/read-all`
- `GET /api/users`, `POST /api/users`, `PATCH /api/users/:id`, `GET /api/users/roles`
- `GET /api/settings`, `PUT /api/settings`
