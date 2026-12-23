# RasaPOS Cloud — Complete End-to-End Test & Client Presentation Playbook

**Client:** Rasapoorna Foods Private Limited  
**App URL:** `http://localhost:5173`  
**Demo Strategy:** Tell **one real-life business day story** from morning (buying raw materials → cooking sweets → printing barcodes → sending the van to Tilak Road) through daytime (6-counter POS billing + catering order) to evening (day close, accounting, GST returns & owner dashboard).

---

## Logins Cheat Sheet (Clean Fresh Database)

| Role | Tab | Username | Password / PIN | Scope |
|---|---|---|---|---|
| **Owner / Super Admin** | `Super Admin` | `superadmin` | `Admin@12345` | All 3 branches, Central Kitchen, all brands & all 9 modules |
| **Tilak Road C1** | `POS PIN` | `pos_tr1` | `1111` | Tilak Road · `TR-POS-1` · **Rasapoorna only** |
| **Tilak Road C2** | `POS PIN` | `pos_tr2` | `2222` | Tilak Road · `TR-POS-2` · **Makarandan only** |
| **Syamala Theatre C1** | `POS PIN` | `pos_st1` | `3333` | Syamala Theatre · `ST-POS-1` · **Makarandan only** |
| **Syamala Theatre C2** | `POS PIN` | `pos_st2` | `4444` | Syamala Theatre · `ST-POS-2` · **Bakes & Cakes only** |
| **Syamala Nagar C1** | `POS PIN` | `pos_sn1` | `5555` | Syamala Nagar · `SN-POS-1` · **Makarandan only** |
| **Syamala Nagar C2** | `POS PIN` | `pos_sn2` | `6666` | Syamala Nagar · `SN-POS-2` · **Makarandan only** |

> **Pro Demo Tip:** Open **2 windows side by side** — **Chrome (normal)** logged in as `superadmin`, and **Incognito / Edge** logged in as a cashier (`pos_tr1` or `pos_tr2`). It shows real-time multi-branch control!

---

## The 20-Minute Client Demo Story (All 9 Modules Connected)

### Act 1 — First Impression: Login & Role-Based Control (2 mins)
- **Where:** `http://localhost:5173/login`
- **What to show:**
  1. Show the branded white-and-blue **Login Page** (point out Light/Dark toggle, Language switcher, **Super Admin** tab, and **POS PIN** numeric keypad).
  2. Log in as **`superadmin` / `Admin@12345`**.
  3. Show **User Management (`/users`)**: show all 7 clean users (`1 Super Admin` + `6 POS Counter logins`), how each cashier is locked to one branch and counter, and the tamper-proof activity log.
- **What to tell the client:**
  > *"Every staff member only sees what they are allowed to do. Cashiers just tap a 4-digit PIN to open their counter — they can never see another branch's sales, delete old bills, or change GST settings."*

---

### Act 2 — Morning: Inventory & Supplier Purchase with GST ITC (3 mins)
- **Where:** **Inventory & Purchases (`/inventory`)** *(as `superadmin`)*
- **What to do:**
  1. Open **Live Stock** tab — show separate locations: **Central Kitchen**, **Tilak Road**, **Syamala Theatre**, **Syamala Nagar**, and **In Transit**.
  2. Open **Purchases** tab → click **New Purchase** → select Supplier & Location (`Central Kitchen`), add raw material (e.g. `Pure Cow Ghee`, Qty `10`, Rate `580`, GST `12%`) → **Save Draft**.
  3. Point out: **stock did NOT increase yet** (draft only!).
  4. Click **Approve** → **Receive Goods** → **Post Purchase**.
  5. Open **Journal** icon on the purchase → show the balanced double-entry journal (`Dr Inventory`, `Dr Input CGST / SGST`, `Cr Accounts Payable`).
  6. Show **Low-Stock** & **Expiry Alerts** tabs.
- **What to tell the client:**
  > *"When a vendor drops off ghee or sugar, the bill goes Draft → Approved → Received → Posted. Your stock rises only when goods physically arrive, and GST Input Tax Credit automatically posts to your accountant's books — no double entry in Excel."*

---

### Act 3 — Morning: Central Kitchen Production & Recipes (3 mins)
- **Where:** **Production Kitchen (`/production`)** *(as `superadmin`)*
- **What to do:**
  1. Open **Recipes** tab → show seeded recipe (BOM) linking raw materials (`Ghee`, `Sugar`, `Cashew Nuts`, etc.) to a finished sweet.
  2. Create a **New Production Order** (e.g. `20 KG`) → system automatically scales ingredients (including **G → KG** conversion!) and checks Central Kitchen stock.
  3. Click **Approve** → **Start** → **Execute & Complete Batch** (enter e.g. Actual `20`, Accepted `19`, Rejected `1`, Mfg & Best-Before date) → **Confirm & Complete Batch**.
  4. Show the generated finished batch number, **Cost per Unit**, **Raw Material Traceability**, and auto-posted accounting journal (`Dr Finished Goods / Cr Raw Materials`).
- **What to tell the client:**
  > *"Your chef enters how much they cooked. The kitchen automatically deducts exact raw materials (even gram-to-kg), adds ONLY accepted good stock (never burnt/rejected pieces), calculates exact cost per KG, and tracks which ghee/cashew batch went into which sweet batch."*

---

### Act 4 — Mid-Morning: Barcode Labels (2 mins)
- **Where:** **Barcode Labels (`/barcodes`)** *(as `superadmin`)*
- **What to do:**
  1. Generate a **Code-128 batch barcode** for the finished batch produced in Act 3.
  2. Click **Print Labels** → show both previews:
     - **A4 Sheet (24 labels per page)** — mention starting slot position for half-used sheets!
     - **Thermal Roll (50 × 25 mm)** — exact sticker size with Brand, Item, Pack Size, MRP, Batch #, Mfg, Best-Before, and FSSAI no.
  3. Copy the barcode value (e.g. `RPB...`) into **Scanner Lookup Bar** → show it resolves the exact batch, MRP & expiry.
  4. Click **Reprint** and check **Print History** → explain it reuses the exact same barcode and logs `REPRINT_REQUESTED` honestly.
- **What to tell the client:**
  > *"One scan at any of the 6 counters immediately knows the exact batch, MRP, and expiry date — and the system refuses to sell expired or blocked stock."*

---

### Act 5 — Late Morning: Stock Transfer from Kitchen to Branch (3 mins)
- **Where:** **Stock Transfers (`/transfers`)** *(as `superadmin`)*
- **What to do:**
  1. Show **Drivers** tab (`Ramesh Babu`, `Suresh Kumar`) and Vehicle (`AP39TR1001`).
  2. Click **New Stock Transfer** → `Central Kitchen → Tilak Road` → pick/scan a finished batch (e.g. `10 KG`) → save Draft.
  3. Open transfer → **Prepare** → **Dispatch** → choose Vehicle, Driver, **Odometer Start KM** `12000` → confirm!
  4. Point out status is now **`IN_TRANSIT`**: Central Kitchen decreased, **`IN_TRANSIT` increased**, and **Tilak Road has NOT increased yet**.
  5. Click **Challan** → show printable A4 **Delivery Challan** (`CK-DC/...`) with vehicle, driver, batch, signatures (labelled *Internal Delivery Challan — Not a Tax Invoice*).
  6. Open **Pending Branch Receipts** → **Receive** → **Odometer End KM** `12018`, enter e.g. **Accepted `8`, Damaged `1`, Shortage `1`, Reason `Packaging damaged`** → confirm!
  7. Show **Vehicle Movement Log** tab (`18 km` travelled) + **CSV** download.
- **What to tell the client:**
  > *"Nothing disappears between your Central Kitchen and your branches. While the van is on the road, stock sits in 'In Transit'. When the branch receives it, damaged boxes never reach customer shelves, missing items are flagged, and every kilometer the van drives is logged."*

---

### Act 6 — Live Multi-Login Test: 6 Brand-Locked POS Counters (4 mins)
- **Where:** Open **Incognito / Edge window** → `http://localhost:5173/login` → **POS PIN** tab!
- **What to do:**
  1. Log in as **`pos_tr1` (PIN `1111`)** — Tilak Road Counter 1 (**Rasapoorna**).
     - Show that the cashier sees **only Rasapoorna items** (4 products) — cannot see or bill Makarandan or Bakes & Cakes!
  2. Click **Open Session** → Opening Cash `₹1,000`.
  3. Add items to cart, test **Hold Bill** → **Resume**, and complete a **Split Payment** (e.g. `Cash + UPI`) choosing **Place of Supply = Andhra Pradesh** → show invoice number **`TR/26-27/0001`** (`CGST + SGST` split!).
  4. Toggle **80mm Thermal** vs **A4 Tax Invoice** (show GSTIN, FSSAI, HSN, tax breakup, **Amount in Words**).
  5. Now switch to **`pos_tr2` (PIN `2222`)** — Makarandan Counter 2!
     - Show it sees **only Makarandan items**!
     - Create a **Credit Sale (`CREDIT`)** to a named customer (first show **Walk-in Customer is blocked** from credit!). Choose **Telangana** or a `36...` GSTIN customer → show **`IGST`** instead of CGST/SGST and balance posted to **`1100 AR`**.
  6. Test **`pos_st2` (PIN `4444`)** — Syamala Theatre (**Bakes & Cakes only**).
  7. Back on `pos_tr1`, click **Close Session** → enter **Indian Currency Denomination Count** (`₹500`, `₹200`, `₹100`, `coins`) → show live expected vs actual variance!
  8. On `superadmin` window → **POS → Sessions** → show **Reopen** button (blocked for cashiers, allowed for Super Admin with audit reason!).
- **What to tell the client:**
  > *"Every counter gets its own brand items, its own branch invoice series (`TR`, `ST`, `SN`), instant 80mm/A4 GST bills, credit protection, and note-by-note cash counting at closing time."*

---

### Act 7 — Catering Order, Advance Receipt & SAC `996334` Invoice (2 mins)
- **Where:** **Catering (`/catering`)** *(as `superadmin`)*
- **What to do:**
  1. Walk through **Enquiry → Quotation → Approve → Convert to Booking** (or create Booking directly).
  2. Click **Record Payment** (`ADVANCE`, e.g. `₹2,000` UPI).
  3. Click **Receipt** on that payment row → show printable **Advance Receipt** with order balance remaining & Amount in Words!
  4. Click **Generate Final Invoice** → click **View SAC 996334 Invoice** (`TR-CAT/26-27/0001`) showing advance automatically deducted from the receivable!
- **What to tell the client:**
  > *"Big wedding and event orders never get lost in diaries. Every advance prints a proper receipt, and when the event finishes, the final SAC 996334 tax invoice automatically adjusts all prior advances."*

---

### Act 8 — Accounting, Contra Voucher, AR Collection & BI Owner View (3 mins)
- **Where:** **Accounting (`/accounting`)** → **GST & Reports (`/gst-reports`)** → **Dashboard (`/dashboard`)**
- **What to do:**
  1. **Accounting → Vouchers → + Contra Voucher:** Move `₹500` from `Cash (1010)` → `Bank (1020)`.
  2. **Accounting → Outstanding → Collect:** Collect payment on the `CREDIT` sale from Act 6 → balance drops and posts to `1100 AR`!
  3. **Accounting → Reports:** Show **Trial Balance (Strictly Balanced!)**, **P&L**, and **Balance Sheet**.
  4. **GST & Reports (`/gst-reports`):**
     - **GST Dashboard** — CGST/SGST/IGST Doughnut Chart + Monthly Bar Chart.
     - **GSTR-1** — B2B / B2CL / B2CS / Credit Notes + validation warnings + **CSV** & **GST JSON**.
     - **GSTR-3B** — Outward tax, **real ITC from Act 2's purchase**, green **Reconciled** badges!
     - **HSN/SAC Summary** (shows `996334` + goods HSNs), **Document Register** (`TR`, `TR-CAT`, `CK-DC`, gaps), **Branch Analytics**, **Day Book**, **Cash Book per Counter**, **Customer Party Ledger** (matches `1100 AR`).
  5. **Finish on Home Dashboard (`/dashboard`):** Click **Refresh** — watch the **real Sales Overview area chart**, **Payment Summary doughnut**, **Branch Performance bars**, **KPI sparklines**, and **Recent Transactions** reflect every single transaction you just performed live!
  6. Show **`Ctrl+K`** quick search from anywhere!
- **What to tell the client:**
  > *"You never have to wait till month-end to ask 'how much did we sell?'. One glance at the Dashboard shows live sales, cash, UPI, credit due, low stock, expiring sweets, vans on the road, and your CA gets ready GSTR-1/3B CSV files that balance with your ledgers."*

---

## Important Client-Data Notes Before Go-Live
- **Current DB uses test/placeholder GSTIN & FSSAI** (`company_profile.is_test_data = TRUE`) and placeholder item prices/recipes.
- **After your demo**, collect from Rasapoorna Foods: real GSTIN/FSSAI/address, final item list & HSN/GST rates, recipes, opening stock, bank details, and confirm **Syamala Theatre / Syamala Nagar counter-to-brand mapping**.
- **Resetting after testing:** To wipe your practice bills before the real client demo, just re-run the DB reset + `npm run migrate` + `npm run seed` + `npm run seed:demo-logins`.
