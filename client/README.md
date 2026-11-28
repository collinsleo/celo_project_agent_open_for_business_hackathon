# ZeekPay client

React, Vite, Tailwind CSS, React Router, Axios, and Lucide power the ZeekPay
registration and login experience.

## Run locally

Install dependencies with `npm install`. Copy `.env.example` to `.env.local` or
set the variable in your shell:

```text
VITE_API_BASE_URL=http://localhost:5000/api
```

Start the backend first, then run:

```powershell
npm run dev
```

The client uses `POST /api/auth/register` and `POST /api/auth/login`. The backend
returns the token and public user under `data`; the client keeps that session in
`sessionStorage`. Authenticated users are checked with `GET /api/wallet/me` and
sent to wallet setup or the dashboard placeholder. Wallet creation is explicit
through `POST /api/wallet/create`; only the public address and network are kept
in frontend state.

Run `npm run build` to create the production bundle and `npm run lint` for
static checks.
