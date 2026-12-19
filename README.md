# PixelMart — Digital Product Marketplace (Server)

## Purpose
Express backend for PixelMart, a multi-vendor digital product marketplace. It serves the product catalogue, verifies authentication and roles, processes Stripe payments, and powers the AI recommendation and chat assistant — all secrets stay on the server, never in the browser.

## Live URL
<!-- Deploy-er por ekhane server live link bosao -->
Live Server: _to be added after deployment_

Client Repository: _to be added after GitHub push_

## Key Features
- **Modular Express API** — products, categories, orders, payments, reviews, seller, admin and AI routes
- **JWT verification with JWKS** — BetterAuth (in the Next.js client) signs tokens; Express verifies them against the client's public JWKS and checks role with reusable middleware (`verifyToken`, `verifyAdmin`, `verifySeller`, `verifyBuyer`). Client-sent user IDs/roles are never trusted
- **Backend search / filter / sort / pagination** — MongoDB queries with total count, current page and total pages in every list response
- **MongoDB aggregation** — dashboard statistics (sales, earnings, ratings, monthly charts) computed in the database, not on the client
- **Stripe payment** — checkout session created and verified on the server; orders marked paid only after gateway verification
- **AI recommendation & chat (Gemini)** — recommendations and chat answers are grounded in the real approved-product catalogue; product cards always come from database documents, so the AI cannot invent products or prices. Keyword fallback if the AI API is unavailable
- **Security rules** — private product file keys never leave the server in public responses; new products start as Pending; sellers cannot review their own products; the last active admin cannot be demoted

## Tech Stack
Node.js · Express.js (ESM, modular pattern) · MongoDB (native driver) · Stripe · Gemini API

## NPM Packages Used
`express`, `cors`, `dotenv`, `mongodb`, `jose`, `stripe`, `zod` · dev: `nodemon`

## Environment Variables
```
PORT=5000
MONGODB_URI=
CLIENT_URL=
STRIPE_SECRET_KEY=
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.5-flash-lite
```

## Run Locally
```bash
npm install
npm run dev
```
Health check: `GET /api/health`
