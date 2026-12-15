# Smart Sanitary Pad Dispenser — QR Payment & IoT Device Management Platform

Full-stack production platform for managing automated sanitary pad dispensing machines with **Dynamic Razorpay QR/UPI Payments**, **Razorpay Standard Web Checkout**, **Server-Side Payment Verification**, **ESP32 MQTT/HTTPS Dispensing Control**, **PostgreSQL + Prisma**, and a **Mobile-Responsive PWA Administrator Dashboard**.

---

## Architecture

`Customer -> Entry QR (/pay/SPD001) -> Razorpay Order & Checkout/UPI QR -> Backend Signature & API Verification -> Idempotent HMAC-Signed ESP32 Command -> Motor & IR Chute Sensors -> ESP32 Feedback -> Live Admin Dashboard`

### Project Structure

```
SANITARY PAD DISPENSER/
├── backend/            # Express + TypeScript + Prisma (16 PostgreSQL tables) + Socket.IO + MQTT + Razorpay
├── frontend/           # Next.js 15 App Router + React 19 + Tailwind CSS + Recharts + PWA + Checkout
├── esp32-firmware/     # PlatformIO Arduino C++ firmware (TLS MQTT + HTTPS + NVS idempotency + IR sensors)
├── mosquitto/          # Eclipse Mosquitto MQTT broker configuration
├── docs/API.md         # REST, Webhook, WebSocket & MQTT protocol reference
└── docker-compose.yml  # PostgreSQL 16 + Mosquitto + Backend + Frontend
```

---

## Setup Instructions

### 1. Database & Infrastructure (Docker or Local PostgreSQL)

Option A — Start PostgreSQL + Mosquitto using Docker Compose:
```bash
docker compose up -d postgres mosquitto
```

Option B — Point `backend/.env` `DATABASE_URL` to your managed PostgreSQL instance.

### 2. Backend Setup

```bash
cd backend
npm install
npx prisma migrate dev --name init
npx prisma db seed
npm run dev
```

Default seeded Super Administrator (created by `prisma/seed.ts`):
- Email: `admin@spddispenser.com`
- Password: `Admin@123456` (change immediately in production)

### 3. Frontend Setup

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:3000`:
- Admin Console: `http://localhost:3000/login` -> `http://localhost:3000/dashboard`
- Customer Dispenser Page: `http://localhost:3000/pay/SPD001`

### 4. Razorpay Configuration

1. `backend/.env` stores `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` (never committed to git, never exposed to frontend or ESP32).
2. `frontend/.env.local` stores ONLY `NEXT_PUBLIC_RAZORPAY_KEY_ID`.
3. In the Razorpay Dashboard -> **Webhooks**:
   - Add Webhook URL: `https://api.your-domain.com/api/webhooks/razorpay`
   - Secret: match `RAZORPAY_WEBHOOK_SECRET`
   - Subscribe to: `payment.captured`, `order.paid`, `payment.failed`, `qr_code.credited`, `refund.processed`, `refund.failed`.

### 5. ESP32 Provisioning & Firmware

1. Log in to the Admin Dashboard -> **Device Management** -> **Register Dispenser** (e.g., `SPD001`).
2. Copy the one-time `clientKey`, `deviceSecret`, and `hmacSecret`.
3. Copy `esp32-firmware/include/config.h.example` to `esp32-firmware/include/config.h` and enter Wi-Fi, backend URL, MQTT broker, and the provisioned credentials.
4. Flash with PlatformIO (`pio run -t upload`).

---

## Running Automated Tests

```bash
cd backend
npm test
```

## Production Deployment Checklist

- Terminate TLS (HTTPS) in front of both Frontend and Backend (e.g., Nginx / Cloud Run / Vercel + Railway/Render).
- Enable TLS (`mqtts://`, port `8883`) and username/ACL authentication on EMQX or AWS IoT Core.
- Switch `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` to Live Mode keys only after completing end-to-end test-mode verification.
- Configure automated daily PostgreSQL backups (`pg_dump` / managed snapshots).
