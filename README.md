# Qimatu QR-Code Backend

Express + Drizzle ORM + PostgreSQL backend for Qimatu's Entrance-QR → Guest Order QR → Cashier Scanner → Dual Output (Customer Bill + Kitchen Prep Note) system.

## Quick Start (Local)

```bash
npm install
cp .env.example .env
# Start local Postgres (or point DATABASE_URL to your Railway Postgres)
docker compose up -d
npm run db:push
npm run db:seed
npm run dev
```

## Deploy to Railway

1. Create a new Railway project with a **PostgreSQL** service and a **GitHub/Repo** service for `qimatu-qrcode-backend`.
2. Set environment variables:
   - `DATABASE_URL` (reference Railway Postgres)
   - `FRONTEND_URL` (your Vercel URL, e.g. `https://qimatu-qrcode.vercel.app`)
   - `CASHIER_USERNAME` & `CASHIER_PASSWORD`
   - `MIDTRANS_SERVER_KEY`, `MIDTRANS_CLIENT_KEY`, `MIDTRANS_IS_PRODUCTION`
3. Build command: `npm run build`
4. Start command: `npm run db:push && npm start` (auto-seeds menu on first boot).
# qimatu-qrcode-backend
