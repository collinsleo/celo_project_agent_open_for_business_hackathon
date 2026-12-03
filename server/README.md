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
