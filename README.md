# Flare Bank
React + Vite, Firebase Auth + Firestore, Vercel serverless transfers (`api/transfer.js`).

## Setup
1. Firebase console → create project → Build → Authentication → enable Email/Password.
2. Build → Firestore Database → create → Rules tab → paste `firestore.rules` → Publish.
3. Project settings → Your apps → Web app → copy config into Vercel env vars (see `.env.example`).
4. Project settings → Service accounts → Generate new private key → paste the JSON (one line) as `FIREBASE_SERVICE_ACCOUNT` in Vercel.
5. Push to GitHub, import repo in Vercel (Framework: Vite), add env vars, Deploy.
6. Firebase → Authentication → Settings → Authorized domains → add your `.vercel.app` domain.

## Testing money
New accounts start at ₦0. Create two accounts, then in Firestore edit `users/{uid}.balance` for one by hand and send to the other's account number.

## Not included (needs a licensed provider)
Funding from cards/banks (Paystack, Flutterwave), airtime/data/bills (VTpass, Flutterwave Bills), transfers to other banks. Real money handling in Nigeria also requires CBN-licensed partners.
