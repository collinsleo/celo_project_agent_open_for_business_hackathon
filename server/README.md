# ZeekPay Agent API

The backend uses Express, MongoDB/Mongoose, Joi validation, bcrypt password
hashing, and JWT bearer authentication. It supports individual and business
accounts, and creates Celo wallets with encrypted private keys. Private keys
are not returned by the wallet endpoints.

## Setup

From `server/`, install the dependencies. Use `.env.example` as a reference;
add `JWT_SECRET` to the existing `.env` and preserve its MongoDB URI. Set the
secret to a random value of at least 32 characters; for example, generate one with:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Required environment variables:

| Variable | Description |
| --- | --- |
| `MONGO_URI` | MongoDB connection string |
| `JWT_SECRET` | Secret used to sign access tokens (minimum 32 characters) |
| `JWT_EXPIRES_IN` | Token lifetime such as `1h`, `30m`, or `7d` (defaults to `1h`) |
| `WALLET_ENCRYPTION_KEY` | 32-byte wallet encryption key encoded as 64 hexadecimal characters |
| `GEMINI_API_KEY` | Optional server-only Google AI Studio key for the in-app assistant |
| `TEXTILE_API_KEY` | Optional server-only Textile FX v2 live key for Celo Mainnet RFQs; never expose this in the client |
| `CELO_MONITOR_BACKFILL_BLOCKS` | Optional bounded first-startup Celo block backfill range (default `5000`) |
| `CELO_MONITOR_CONFIRMATIONS` | Optional confirmations required before raw activity is reported confirmed (default `3`) |
| `PORT` | HTTP port (defaults to `5000`) |
| `NODE_ENV` | `development`, `test`, or `production` |

The server validates its environment on startup and connects to MongoDB before
accepting requests.

## Run and test

```powershell
npm install
npm run dev
```

In another terminal:

```powershell
npm test
```

The API is available at `http://localhost:5000`. The existing health check is
`GET /api/health`.

## Endpoints

### `POST /api/auth/register`

Creates an individual account by default. For a business account, provide both
`"accountType": "business"` and `"businessName"`. The endpoint hashes passwords
with bcrypt before storage and returns a bearer token. Registration passwords
must be at least 12 characters and no more than 72 UTF-8 bytes.

```json
{
  "fullName": "Ada Merchant",
  "email": "ada@example.com",
  "password": "a-long-unique-password",
  "accountType": "business",
  "businessName": "Ada Stores"
}
```

### `POST /api/auth/login`

Accepts `email` and `password`, checks the password hash, and returns a bearer
token and public user profile.

### Agent assistant

The authenticated `POST /api/agent/chat` endpoint accepts `{ "message": "...", "conversationId": "..." }` and returns a saved conversation ID, messages, and assistant reply. Omit `conversationId` to start a conversation. `GET /api/agent/conversations/latest` resumes the current user's most recently updated conversation, and `GET /api/agent/conversations/:conversationId` retrieves only a conversation owned by the authenticated user. Set `GEMINI_API_KEY` on the server to enable chat; the key is never sent to the client. The assistant uses Gemini 3.8 Flash and read-only account tools only.

### Textile FX

Textile FX uses its current v2 API at `https://api.textilecredit.com/v2` and is a separate integration from the existing Uniswap CELO ↔ USDT swap. Set `TEXTILE_API_KEY` to a `tx_live_…` key on the server to request firm Celo Mainnet quotes. Celo Mainnet is chain ID `42220`; cNGN is `0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f` (6 decimals), and USDT is `0x48065fbBE25f71c9282ddf5e1cD6D6A887483D5e` (6 decimals). Textile test keys only work on BNB Smart Chain testnet and Base Sepolia; Textile does not currently offer Celo Sepolia settlement.

All routes below require ZeekPay bearer authentication and use the authenticated user's active platform wallet:

| Method and path | Purpose |
| --- | --- |
| `POST /api/textile-fx/preview` | Request an indicative price; no RFQ is persisted |
| `POST /api/textile-fx/quotes` | Request a firm Textile RFQ and persist its user-owned quote |
| `GET /api/textile-fx/quotes` | Read the authenticated user's recent Textile quotes |
| `GET /api/textile-fx/quotes/:quoteId` | Read Textile RFQ and Celo transaction status |
| `GET /api/textile-fx/quotes/:quoteId/allowance` | Verify balance and exact Textile spender allowance |
| `POST /api/textile-fx/quotes/:quoteId/approval/prepare` | Prepare a zero-reset or exact allowance for review |
| `POST /api/textile-fx/quotes/:quoteId/approval/execute` | Submit an explicitly confirmed approval and reconcile its receipt |
| `POST /api/textile-fx/quotes/:quoteId/execute` | Submit an explicitly confirmed swap, report its hash to Textile, and reconcile its receipt |

The app validates quote amounts, destinations, chain, expiry, wallet ownership, allowance, and balance before signing. It never broadcasts the swap immediately after a quote; the user confirms approval and swap separately. The Textile claim token and transaction calldata are server-side persistence fields and are not returned by the API. A submitted transaction remains pending until Celo confirms it.

### `GET /api/users/me`

Returns the authenticated user's profile. Send the token in
`Authorization: Bearer <token>`.

Successful responses use `{ "success": true, "message": "...", "data": {} }`.
Errors use `{ "success": false, "error": { "code": "...", "message": "..." } }`;
validation errors also include field-level `details`.

### `GET /api/wallet/me`

Checks whether the authenticated user has a wallet. `data` contains
`hasWallet` and either a public `wallet` object or `null`.

### `POST /api/wallet/create`

Creates one Celo wallet for the authenticated user and returns its public
address, network, chain ID, wallet type, and status under `data.wallet`.
