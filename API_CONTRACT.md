# BOOKIA API contract

Base URL: `/api` (local: `http://localhost:4000/api`). JSON everywhere. Field names are snake_case.
Errors: `{ "message": string, "code"?: string }` with the proper HTTP status (see [Errors](#errors)).

## Models

- **Store**: `_id, name (required), address (required), phone, schedule, maps_url (http/https URL), lat (-90..90, null if unknown), lng (-180..180, null if unknown), created_at, updated_at`
- **Book**: `_id, title (required), author (required), genre, publisher, edition, isbn (10-17 digits, dashes or X), cover_url (https image URL or empty), created_at, updated_at`. `cover_url` is a real cover (seed books use Open Library); when it is empty the web draws a CSS cover. Run `npm run covers` from a machine with internet access to fill the empty ones (see `scripts/resolveCovers.js`). Book summaries in favorites, alerts, reservations and store detail include `cover_url` too.
- **Offer**: `_id, book_id (ref Book), store_id (ref Store), price (Number >= 0), stock (integer >= 0, copies in the store), featured_note (string, max 280, default ''), created_at, updated_at`
  - A non-empty `featured_note` puts the offer in the store's "Selección del librero". A store can feature at most 5 offers at once.
  - Unique per `book_id + store_id`: a store has at most one offer for each book.
  - Every offer returned by the API also carries a derived `is_available` (= `stock > 0`). It is read-only, never stored and ignored if sent.
- **User**: `_id, email (unique), name, password_hash (never returned), role ('admin' | 'reader' | 'store_owner'), store_id (ref Store), favorite_book_ids (ref Book[])`
  - `store_id` is required for `store_owner` (the only store that account manages) and `null` for the other roles.
  - Public shape returned by the API: `{ _id, email, name, role, store_id, created_at }`.
- **Reservation**: `_id, user_id (ref User), offer_id (ref Offer), store_id (ref Store), book_id (ref Book), price (unit price when reserved), quantity (integer 1-5), status ('pendiente' | 'confirmada' | 'entregada' | 'cancelada' | 'vencida'), expires_at, created_at, updated_at`
  - Reserving takes the copies out of the offer's `stock` at once (atomic, stock never goes below 0). Cancelling or expiring gives them back; delivering keeps them out (sold).
  - A `pendiente` or `confirmada` reservation expires 48 h after it was made (`expires_at`). Expiry is applied on every reservation request and by a sweep every 5 minutes.
  - Reservation responses also carry the populated refs as `book { _id, title, author }`, `store { _id, name, address, phone, schedule }` and, for managers, `user { _id, name, email }`.
- **Device** (collection `devices`): `_id, user_id (ref User), token (FCM registration token, unique, 1-4096 chars), platform ('android' | 'ios'), created_at, updated_at`
  - A token belongs to one user at a time; registering it from another account moves it to that account.
- **Alert** (collection `alerts`, "Avisarme"): `_id, user_id (ref User), book_id (ref Book), created_at, updated_at`. Unique per `user_id + book_id`.
- **AuditLog** (collection `audit_logs`): `_id, user_id, action ('create'|'update'|'delete'), entity ('book'|'store'|'offer'|'user'), entity_id, created_at`

## Public endpoints (no session)

- `GET /api/health` -> `{ status: "ok" }`
- `GET /api/books?q=&isbn=&genre=&publisher=&store_id=&min_price=&max_price=&sort=&page=1&limit=20`
  -> `{ items: [ { ...Book, offers: [ { _id, price, stock, is_available, store: { _id, name } } ], min_price, total_stock } ], total, page, limit }`
  - `q` searches title, author and ISBN, ignoring case and accents (`garcia` finds `García`). `genre` and `publisher` match the whole value, also ignoring case and accents (`ciencia ficcion` finds `Ciencia ficción`).
  - `isbn` is an exact ISBN lookup (for a scanned barcode): dashes and spaces are ignored, the ISBN-10 and ISBN-13 forms of the same book both match, and a malformed ISBN or wrong check digit returns 400 `Invalid isbn`. It can be combined with the other filters.
  - `store_id`, `min_price` and `max_price` filter offers; books without a matching offer are excluded when any of them is given.
  - `limit` max 100. Items sorted by title in Spanish order (accents and case ignored), or newest first with `sort=newest` ("Recién llegados"); offers sorted by price.
- `GET /api/books/filters` -> `{ genres: string[], publishers: string[] }`
- `GET /api/books/picks?limit=12` -> `{ items: [ { _id, note, price, stock, is_available, store: { _id, name }, book: Book } ] }`: "Selección del librero". In-stock offers with a `featured_note`, most recently updated first (`limit` max 20).
- `GET /api/books/top?days=30&limit=10` -> `{ items: [ { ...Book, offers, min_price, total_stock, reserved_count } ], days }`: "Lo más apartado". Books with the most copies reserved in the last `days` days (max 365), cancelled reservations excluded, most reserved first (`limit` max 20). Only counts are exposed, never who reserved.
- `GET /api/books/:id` -> `{ ...Book, offers: [ { _id, price, stock, is_available, store: Store } ], total_stock }`
- `GET /api/stores` -> `Store[]` (sorted by name in Spanish order, accents and case ignored)
- `GET /api/stores/near?lat=&lng=&radius_km=5` -> `[ { ...Store, distance_km } ]`: stores with coordinates within `radius_km` (default 5, max 50) of the point, nearest first; `distance_km` is the straight-line distance rounded to 2 decimals. 400 when `lat`/`lng` are missing or out of range, or `radius_km` is not a positive number. Stores without `lat`/`lng` are never listed.
- `GET /api/stores/:id` -> `{ ...Store, offers: [ { _id, price, stock, is_available, featured_note, book: { _id, title, author } } ] }`

`min_price` is the lowest price among offers with `stock > 0` (null if none). `total_stock` is the sum of `stock` over the returned offers.

## Auth

The JWT travels only in the cookie `token` (httpOnly, `secure` in production, `sameSite=strict`, lifetime `JWT_EXPIRES_IN_SECONDS`). Clients must send cookies back (browser `credentials: "include"`, Postman/REST Client keep them automatically).

**Mobile clients (Bearer token).** Add `client: "mobile"` to the body of `register` or `login`: no cookie is set and the response also carries `token` (the JWT) and `expires_in` (seconds). Send it on every protected request as `Authorization: Bearer <token>`. Every endpoint accepts either the header or the cookie; when both arrive the header wins, and a malformed `Authorization` header gets 401. To sign out, the mobile app deletes its stored token (`logout` only clears the cookie).

- `POST /api/auth/register` body `{ name, email, password (8-200 chars), client? }` -> 201 `{ user }` (plus `token, expires_in` with `client: "mobile"`) with role `reader` + sets cookie; 409 if the email exists
- `POST /api/auth/login` body `{ email, password, portal?, client? }` -> `{ user }` + sets cookie (or `{ user, token, expires_in }` without cookie when `client: "mobile"`); 401 on bad credentials; with `portal: "admin"` only `admin` and `store_owner` accounts may sign in (readers get 403)
- `POST /api/auth/logout` -> 204, clears cookie
- `GET /api/auth/me` -> `{ user }` or 401 (also answers while a password change is pending)
- `PATCH /api/auth/me` body `{ name (1-80 chars) }` -> `{ user }` with the new name; 400 if the name is empty; 401 without a session. Email, role and password cannot be changed here.
- `DELETE /api/auth/me` body `{ password }` -> 204 and clears the session cookie. Lets a **reader** delete their own account (ARCO cancellation right): their active reservations are cancelled first, so the copies go back to stock, then their reservations, stock alerts, push devices and the account itself are deleted. 400 `Password is required` / `Password is incorrect`; 401 without a session; 403 for admin and store owner accounts (an administrator removes those). Shares the login rate limit.
- `PATCH /api/auth/password` body `{ current_password, new_password (8-200 chars) }` -> `{ user }` with `must_change_password: false`; 400 when a field is missing, the new password is too short, equals the current one, or the current password is incorrect (`"Current password is incorrect"`); 401 without a session. Any signed-in role may use it.

- `POST /api/auth/forgot-password` body `{ email }` -> **202** `{ "message": "If the email is registered, a link to reset the password was sent" }`, the same answer whether or not the email has an account. A known account gets an email with the link `PASSWORD_RESET_URL?token=<64 hex chars>` (default `CLIENT_URL/restablecer-contrasena`). The link works **once** and for **30 minutes**; asking again replaces the previous link, but a new email is not sent within 1 minute of the last one. 400 if the email is malformed. Limited to **5 requests per 15 minutes per IP** (429).
- `POST /api/auth/reset-password` body `{ token, new_password (8-200 chars) }` -> `{ "message": "Password updated" }`. Sets the new password, clears `must_change_password` and invalidates the link. It does not start a session: the client sends the user to sign in. 400 `Invalid or expired reset link` (malformed, already used, expired or replaced token) or `Password must have at least 8 characters`. Shares the login rate limit. `PATCH /api/auth/password` also invalidates a pending link.

`user` is `{ _id, email, name, role, store_id, must_change_password, created_at }` (`store_id` is `null` unless the role is `store_owner`).

### Forced password change

Accounts created by an admin through `POST /api/users` start with `must_change_password: true`. While it is `true`, every route that needs a session answers **403** `{ "message": "You must change your password first", "code": "PASSWORD_CHANGE_REQUIRED" }`, except `GET /api/auth/me`, `PATCH /api/auth/password` and `POST /api/auth/logout`. Changing the password sets the flag to `false`. Self-registered readers and the seeded admin start with `false`. The frontend redirects such accounts to `/cambiar-contrasena` before opening the panel.

`register`, `login`, `password` and `reset-password` share a rate limit of 20 requests per 15 minutes per IP (429 when exceeded); `forgot-password` has its own limit of 5.

## Roles

| Role          | Who                            | Can                                                                              |
| ------------- | ------------------------------ | -------------------------------------------------------------------------------- |
| `reader`      | Self-registered visitor        | Favorites and profile                                                            |
| `store_owner` | Account created by an admin    | Edit its own store (`PUT /api/stores/:id`) and that store's offers. No favorites |
| `admin`       | General administrator (seeded) | Everything below, including owner accounts                                       |

Store-scoped routes use the middleware `require_store_access(store_id_getter, { optional })` (`middlewares/storeAccess.js`): admins always pass, a `store_owner` passes only when the store id returned by the getter equals `req.user.store_id`, anyone else gets 403. `requireAuth` fills `req.user.store_id`.

## Reader endpoints (reader or admin; `store_owner` gets 403)

- `GET /api/favorites` -> `{ items: [ { _id, title, author, genre, publisher } ] }` (most recently saved first)
- `PUT /api/favorites/:bookId` -> `{ book_ids }` (idempotent; 404 if the book does not exist; max 200 favorites)
- `DELETE /api/favorites/:bookId` -> `{ book_ids }`

## Alerts ("Avisarme"; reader or admin, `store_owner` gets 403)

- `GET /api/alerts` -> `{ items: [ { _id, book_id, book { _id, title, author, genre, publisher }, created_at } ] }` most recent first (max 200)
- `POST /api/alerts` body `{ book_id }` -> 201 `{ alert }`; 200 with the same alert when it already existed. 400 for an invalid `book_id` or when the reader already has 200 alerts; 404 if the book does not exist.
- `DELETE /api/alerts/:bookId` -> 204 (also when there was no alert)
- `GET /api/alerts/count?book_id=` -> `{ book_id, count }` readers waiting for that book. Role `admin` or `store_owner` (store panel).

## Push devices (any signed-in role; mobile app)

The mobile app registers the phone's Firebase Cloud Messaging token after signing in (and again whenever FCM refreshes it), and removes it when signing out.

- `POST /api/devices` body `{ token, platform }` -> `{ device: { _id, token, platform, created_at, updated_at } }`. Idempotent upsert by `token`: registering the same token again only refreshes it, and a token stored for another account is reassigned to the signed-in user. 400 when `token` is missing, not a string or longer than 4096 characters, or `platform` is not `android` or `ios`.
- `DELETE /api/devices/:token` -> 204. Removes the token only if it belongs to the signed-in user; it also answers 204 when the token is unknown or belongs to someone else. URL-encode the token (FCM tokens contain `:`).

### Push notifications sent by the API

Sent through FCM only when `FIREBASE_SERVICE_ACCOUNT` is set (otherwise skipped silently); a failed push never fails the request. Tokens FCM reports as dead are removed.

- Reservation changed by the store or expired: to the reader, `data { type: "reservation", reservation_id, status }` for `confirmada`, `entregada`, `cancelada` and `vencida`.
- A book gets copies again (offer created or updated with `stock > 0`, or a reservation cancelled/expired): to every reader with an alert for it, `data { type: "alert", book_id }`; those alerts are then removed.

## Reservations (signed-in users; no online payment, the reader pays in the store)

- `POST /api/reservations` body `{ offer_id, quantity? (1-5, default 1) }` -> 201 Reservation with status `pendiente`. Role `reader` only (403 otherwise). 404 if the offer does not exist; 409 if the offer has fewer copies than `quantity`; 400 if the reader already has 10 active reservations.
- `GET /api/reservations/mine` -> `{ items: Reservation[] }` of the signed-in user, most recent first (max 200)
- `PATCH /api/reservations/:id/cancel` -> Reservation; the owner cancels a `pendiente` or `confirmada` reservation (copies return to stock). 404 if it is not theirs; 409 if it is no longer active.

Reservation desk (role `admin`, or `store_owner` limited to their own `store_id`):

- `GET /api/reservations/manage?status=&store_id=` -> `{ items: Reservation[] }` most recent first (max 200). Admins see every store and may filter by `store_id`; a store owner only ever sees their store.
- `PATCH /api/reservations/:id/status` body `{ status }` -> Reservation. Allowed changes: `pendiente -> confirmada`, `pendiente|confirmada -> entregada`, `pendiente|confirmada -> cancelada` (copies return to stock). 400 for any other target status; 404 if the reservation does not exist or belongs to another store; 409 if its current status does not allow the change.

## Store management (role `admin`, or `store_owner` on its own store; every write creates an `audit_logs` entry)

- `PUT /api/stores/:id` body any of `{ name, address, phone, schedule, maps_url, lat, lng }` -> Store; a store owner gets 403 for any other store
- `POST /api/offers` body `{ book_id, store_id, price, stock, featured_note? }` -> 201 Offer (with `is_available`); 400 if the book or store does not exist; 409 if that store already has an offer for the book; a store owner gets 403 unless `store_id` is its store
- `PUT /api/offers/:id` (any of `price`, `stock`, `book_id`, `store_id`, `featured_note`) -> Offer; 409 when a sixth offer of the same store would get a `featured_note` (send `''` or `null` to remove it); `DELETE /api/offers/:id` -> 204. A store owner gets 403 when the offer belongs to another store (or does not exist), and when `store_id` would move it to another store

## Admin endpoints (role `admin` only; every write creates an `audit_logs` entry)

- `POST /api/books` body `{ title, author, genre?, publisher?, edition?, isbn?, cover_url?, initial_offer? }` -> 201 Book
  - Optional `initial_offer: { store_id, price (> 0), stock (integer >= 0) }`: the book and its first offer are created together (the book is removed again if the offer fails) and the response includes `offers: [offer]`.
- `PUT /api/books/:id` (any Book field) -> Book; `DELETE /api/books/:id` -> 204 (also deletes its offers)
- `POST /api/stores` body `{ name, address, phone?, schedule?, maps_url?, lat?, lng? }` -> 201 Store
- `DELETE /api/stores/:id` -> 204 (also deletes its offers); 409 while store owner accounts are assigned to it
- `GET /api/audit-logs?limit=50` -> latest entries first (`limit` max 200)

### Store owner accounts (`/api/users`, admin only)

`owner` is `{ _id, email, name, role: 'store_owner', store_id, store: { _id, name } | null, must_change_password, created_at }`.

- `GET /api/users` -> `{ items: owner[] }` (store owners only, sorted by email)
- `POST /api/users` body `{ name, email, password (8-200 chars), store_id }` -> 201 `{ user: owner }`; 400 on validation or when the store does not exist; 409 if the email exists. The role is always `store_owner`.
- `PATCH /api/users/:id` body `{ store_id?, name? }` -> `{ user: owner }` (reassigns the store); 404 if the id is not a store owner
- `DELETE /api/users/:id` -> 204; 404 if the id is not a store owner (admins and readers cannot be deleted here)

Unknown body fields are ignored. Fields with a leading `$` or containing `.` are stripped before reaching the database.

## Errors

| Status | When                                                                                                                                                                 |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | Validation failed, malformed id or JSON body                                                                                                                         |
| 401    | No session, or the session expired / is invalid                                                                                                                      |
| 403    | Signed in without the required role, store owner outside its store, reader on `portal: "admin"`, or password change pending (`code: "PASSWORD_CHANGE_REQUIRED"`)     |
| 404    | Resource or route not found                                                                                                                                          |
| 409    | Duplicate (email, offer for the same book and store), deleting a store with owners, not enough copies to reserve, or a reservation status change that is not allowed |
| 413    | Body larger than 100 KB                                                                                                                                              |
| 429    | Too many register/login/password/reset attempts                                                                                                                      |
| 500    | Unexpected error (details are logged, never returned)                                                                                                                |

## Dev setup

API on port 4000. CORS allows only `CLIENT_URL` (default `http://localhost:5173`) with credentials; the BOOKIA frontend's Vite dev server proxies `/api` -> `http://localhost:4000`.
