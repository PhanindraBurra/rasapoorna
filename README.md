# RasaPOS Cloud — Module 1: Authentication & User Management

Centralized cloud-based POS and business management platform for **Rasapoorna Foods Private Limited**.

This repository currently implements the minimal project foundation (`frontend/`, `backend/`, `database/`) and **Module 1: Authentication & User Management**.

---

## Project Structure

```
rasapoorna/
├── database/
│   ├── migrations/
│   │   ├── 001_master_data_foundation.sql   # Minimal branches, brands, pos_counters FKs
│   │   └── 002_auth_and_users.sql           # roles, permissions, role_permissions, users, user_sessions, user_activity_logs
│   └── seeds/
│       └── 001_initial_data.sql             # 3 branches, 3 brands, 6 counters, RBAC roles & permissions
├── backend/                                 # Node.js + Express + pg REST API
│   ├── .env.example
│   ├── src/
│   │   ├── config/                          # env validation & PostgreSQL pool
│   │   ├── middleware/                      # auth, RBAC, branch/counter guards, rate limit, error handling
│   │   ├── modules/
│   │   │   ├── auth/                        # admin-login, pos-login, logout, me
│   │   │   ├── users/                       # full user CRUD, status, PIN/password reset, activity logs
│   │   │   └── meta/                        # branches, counters, roles, brands, dashboard summary
│   │   ├── scripts/                         # migrate, seed, secure bootstrapAdmin CLI
│   │   └── utils/                           # bcrypt/JWT helpers, validators, audit logger
│   └── tests/auth-users.test.js             # Automated integration test suite (15 scenarios)
└── frontend/                                # React + Vite + React Router
    ├── .env.example
    └── src/
        ├── components/                      # ProtectedRoute, AppLayout, Modals, Toast, ConfirmDialog
        ├── context/AuthContext.jsx          # Session hydration, RBAC helpers, login/logout
        ├── pages/                           # LoginPage, DashboardPage, UsersPage, UnauthorizedPage
        ├── services/                        # Centralized fetch client with HttpOnly credentials
        └── styles/                          # tokens.css & global.css design system
```

---

## Environment Variables

### Backend (`backend/.env`)

Copy `backend/.env.example` to `backend/.env` and fill in your real values (never commit `.env`):

```env
NODE_ENV=development
PORT=5000
CORS_ORIGINS=http://localhost:5173

DB_HOST=localhost
DB_PORT=5432
DB_NAME=rasapos_cloud
DB_USER=postgres
DB_PASSWORD=your_postgres_password
DB_SSL=false

JWT_SECRET=<generate a random 64-byte hex string>
JWT_EXPIRES_IN=8h
COOKIE_NAME=rasapos_session
COOKIE_SECURE=false
COOKIE_SAME_SITE=lax
```

Generate a secure `JWT_SECRET`:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

### Frontend (`frontend/.env`)

Copy `frontend/.env.example` to `frontend/.env` if you need a custom API origin. By default Vite proxies `/api` to `http://localhost:5000`.

```env
VITE_API_BASE_URL=/api
```

---

## Database Setup Instructions

1. Ensure PostgreSQL is running and create the database:

   ```sql
   CREATE DATABASE rasapos_cloud;
   ```

2. Install backend dependencies and run migrations + seeds:

   ```bash
   cd backend
   npm install
   npm run migrate
   npm run seed
   ```

   > **Note:** `001_master_data_foundation.sql` seeds the 3 sales branches (`Tilak Road`, `Syamala Theatre`, `Syamala Nagar`), 3 brands (`Rasapoorna`, `Makarandan`, `Bakes & Cakes`), and 6 placeholder POS counters (2 per branch). Coordinate final counter names and brand mappings with the Master Data module developer before merging into a shared repository.

---

## Creating the Initial Super Admin (Secure Bootstrap)

No admin passwords or cashier PINs are hardcoded in the repository or seeds.

Run the interactive bootstrap script from `backend/`:

```bash
cd backend
npm run bootstrap:admin
```

You will be prompted for:
- Full name
- Username (3–50 characters)
- Email address
- Phone number (optional)
- Strong password (hidden input; min 8 chars with uppercase, lowercase, number, and special character)

For automated CI/provisioning, you may supply `BOOTSTRAP_ADMIN_FULL_NAME`, `BOOTSTRAP_ADMIN_USERNAME`, `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PHONE`, and `BOOTSTRAP_ADMIN_PASSWORD` as temporary environment variables when running `npm run bootstrap:admin`.

---

## Running the Application

### Backend

```bash
cd backend
npm run dev    # development with watch
# or: npm start
```

Health check: `GET http://localhost:5000/api/health`

### Frontend

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`.

---

## REST API Reference

All responses follow the envelope:

```json
{ "success": true, "message": "...", "data": { ... } }
```

Raw JWT tokens, password hashes, and PIN hashes are **never** returned in JSON responses. Sessions use `HttpOnly`, `SameSite=Lax` cookies (`rasapos_session`) backed by the `user_sessions` table for instant revocation on logout, deactivation, or credential reset.

### Authentication

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| `POST` | `/api/auth/admin-login` | Public (rate-limited) | Super Admin login via `identifier` (username/email) + `password` |
| `POST` | `/api/auth/pos-login` | Public (rate-limited) | POS Cashier login via `branch_id` + `pos_counter_id` + `pin` OR `username` + `pin` |
| `POST` | `/api/auth/logout` | Required | Revokes active session and clears cookie |
| `GET` | `/api/auth/me` | Required | Returns current authenticated user, role, branch, counter, permissions |

### User Management (Super Admin / RBAC-Protected)

| Method | Endpoint | Permission | Description |
|--------|----------|------------|-------------|
| `GET` | `/api/users` | `users:view` | List users with filters: `search`, `role_id`, `role`, `branch_id`, `is_active`, `page`, `limit` |
| `GET` | `/api/users/:id` | `users:view` | Get single user + recent activity |
| `GET` | `/api/users/:id/activity` | `users:view` | Paginated activity log for a user |
| `POST` | `/api/users` | `users:create` | Create new user (validates duplicates, role/branch/counter rules, hashes password/PIN) |
| `PUT` | `/api/users/:id` | `users:update` | Update profile/role/branch/counter (self-demotion/self-deactivation blocked) |
| `PATCH` | `/api/users/:id/status` | `users:manage_status` | Activate/deactivate user (`{ is_active: boolean }`); revokes sessions on deactivate |
| `PATCH` | `/api/users/:id/reset-pin` | `users:reset_pin` | Reset 4–6 digit PIN; clears lockout & revokes active sessions |
| `PATCH` | `/api/users/:id/reset-password` | `users:reset_password` | Reset strong password; clears lockout & revokes active sessions |

### Reference / Meta

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| `GET` | `/api/meta/public-login-options` | Public | Non-sensitive active sales branches & counters for POS login |
| `GET` | `/api/meta/roles` | `users:view` | Roles with mapped permissions |
| `GET` | `/api/meta/branches` | Required | All branches for Super Admin; assigned branch only for cashiers |
| `GET` | `/api/meta/counters` | Required | Counters scoped by branch & counter RBAC |
| `GET` | `/api/meta/brands` | Required | Active brands |
| `GET` | `/api/meta/dashboard-summary` | Required | Role-scoped dashboard summary |

---

## Testing Instructions

Run the automated integration test suite (covers all 15 scenarios):

```bash
cd backend
npm test
```

> Make sure PostgreSQL is running, `backend/.env` is configured, and `npm run migrate && npm run seed` have been executed first. The test suite creates isolated `test_<random>_*` accounts and automatically cleans them up when finished.

---

## Integration Notes for Future Modules

Protected routes populate `req.user` with:

```js
{
  id, fullName, username, email, phone,
  roleId, role, roleDisplayName,
  branchId, branchCode, branchName,
  posCounterId, posCounterCode, posCounterName,
  isActive, permissions
}
```

Use the reusable middleware from `backend/src/middleware/`:
- `authenticate`
- `requireRole('SUPER_ADMIN')`
- `requirePermission('pos:billing')`
- `requireBranchAccess()`
- `requireCounterAccess()`


---

## Modules 2, 3, and 4 Implemented

### Additional Database Migrations & Seeds
- `database/migrations/003_shared_master_and_inventory_foundation.sql` — Shared `customers`, `suppliers`, `product_categories`, `products`, `branch_inventory`, `stock_movements`, `payment_methods`, `purchase_invoices`, `supplier_payments`, `invoice_sequences` (atomic concurrency-safe numbering).
- `database/migrations/004_pos_billing.sql` — `pos_sessions`, shared `sales_invoices` (POS + Catering), `sales_invoice_items`, `sales_payments`, `held_bills`, `sales_returns`, `sales_return_items`, `bill_reprint_logs`.
- `database/migrations/005_catering_management.sql` — `catering_enquiries`, `catering_enquiry_items`, `catering_enquiry_follow_ups`, `catering_quotations`, `catering_quotation_items`, `catering_quotation_revisions`, `catering_bookings`, `catering_booking_items`, `catering_payments`, `catering_deliveries`, `catering_status_history`.
- `database/migrations/006_accounting.sql` — `account_categories`, `chart_of_accounts`, `bank_accounts`, `journal_entries`, `journal_entry_lines`, `expenses`, `expense_approvals`, `payment_vouchers`, `receipt_vouchers`, `bank_reconciliations`, `bank_reconciliation_matches`.
- `database/seeds/002_modules_2_3_4_seed.sql` — Additional RBAC roles (`BRANCH_MANAGER`, `CATERING_STAFF`, `ACCOUNTS_STAFF`, `PRODUCTION_STAFF`), permissions, payment methods, sample customers, suppliers, product catalog across all 3 brands, initial branch stock, sample purchase invoice, and default Chart of Accounts + Bank Account.

### Module 2: POS Billing APIs (`/api/pos`, `/api/customers`)
- Products: `GET /api/pos/products`, `GET /api/pos/products/search`, `GET /api/pos/products/barcode/:barcode`, `GET /api/pos/categories`, `GET /api/pos/payment-methods`
- Sessions: `POST /api/pos/sessions/open`, `GET /api/pos/sessions/current`, `POST /api/pos/sessions/:id/close`, `PATCH /api/pos/sessions/:id/review`, `GET /api/pos/sessions`
- Billing: `POST /api/pos/bills` (idempotency key + atomic numbering + backend-recomputed totals + stock validation + auto double-entry journal posting), `GET /api/pos/bills`, `GET /api/pos/bills/:id`, `GET /api/pos/bills/number/:invoiceNumber`, `POST /api/pos/bills/:id/reprint`, `PATCH /api/pos/bills/:id/cancel`
- Held bills: `POST /api/pos/held-bills`, `GET /api/pos/held-bills`, `GET /api/pos/held-bills/:id`, `DELETE /api/pos/held-bills/:id`
- Returns: `POST /api/pos/returns`, `GET /api/pos/returns`, `GET /api/pos/returns/:id`
- Customers: `GET /api/customers`, `GET /api/customers/:id`, `POST /api/customers`

### Module 3: Catering Management APIs (`/api/catering`)
- Enquiries: `POST/GET /api/catering/enquiries`, `GET/PUT /api/catering/enquiries/:id`, `PATCH /api/catering/enquiries/:id/status`, `POST /api/catering/enquiries/:id/follow-ups`
- Quotations: `POST/GET /api/catering/quotations`, `GET/PUT /api/catering/quotations/:id` (archives versioned revision snapshots), `POST /api/catering/quotations/:id/send`, `PATCH /api/catering/quotations/:id/approval`
- Bookings: `POST/GET /api/catering/bookings`, `GET /api/catering/bookings/:id`, `PATCH /api/catering/bookings/:id/status` (strict transition validation)
- Payments: `POST/GET /api/catering/bookings/:id/payments` (auto-posts to `Customer Advances 2200` or `Accounts Receivable 1100`)
- Preparation & Delivery: `GET/PATCH /api/catering/bookings/:id/preparation`, `POST /api/catering/bookings/:id/dispatch`, `PATCH /api/catering/bookings/:id/delivery`
- Final Invoice: `POST /api/catering/bookings/:id/invoice` (shared `sales_invoices`, prevents duplicate final invoices, applies prior advances)
- Reports: `GET /api/catering/reports/dashboard`, `/sales`, `/pending-payments`, `/upcoming-orders`

### Module 4: Accounting APIs (`/api/accounting`)
- Dashboard: `GET /api/accounting/dashboard`
- Chart of Accounts: `GET /api/accounting/account-categories`, `POST/GET /api/accounting/accounts`, `GET/PUT /api/accounting/accounts/:id`, `PATCH /api/accounting/accounts/:id/status`
- Journals: `POST/GET /api/accounting/journals`, `GET /api/accounting/journals/:id`, `PATCH /api/accounting/journals/:id/post`, `POST /api/accounting/journals/:id/reverse`
- Expenses: `POST/GET /api/accounting/expenses`, `PUT /api/accounting/expenses/:id`, `PATCH /api/accounting/expenses/:id/submit`, `/approve`, `/reject`
- Vouchers: `POST/GET /api/accounting/payment-vouchers`, `POST/GET /api/accounting/receipt-vouchers`
- AR / AP: `GET /api/accounting/customer-outstanding`, `GET /api/accounting/supplier-outstanding`, `POST /api/accounting/supplier-payments`
- Bank & Recon: `GET /api/accounting/bank-accounts`, `POST/GET /api/accounting/bank-reconciliations`
- Reports: `GET /api/accounting/reports/trial-balance`, `/profit-loss`, `/balance-sheet`, `/cash-book`, `/bank-book`, `/expenses`, `/customer-outstanding`, `/supplier-outstanding`, `/sales-summary`

### Frontend Routes
- `/login` — Super Admin & POS PIN login
- `/dashboard` — Role-aware overview
- `/users` — User Management (Module 1)
- `/pos` — POS Billing Counter, Held Bills, Bills & Returns, Day Sessions (Module 2)
- `/catering` — Catering Dashboard, Enquiries, Quotations, Bookings, Dispatch & Pending (Module 3)
- `/accounting` — Accounting Dashboard, Chart of Accounts, Journals, Expenses, Vouchers, AR/AP, Bank & Reconciliation, Financial Reports (Module 4)
