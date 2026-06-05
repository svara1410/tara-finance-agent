# Tara — Design Document

## Overview

Tara is a personal finance AI agent that answers natural language questions about spending and investments. It uses an LLM (Llama 3.3 70B via Groq) with tool-calling to translate questions into structured database queries and return human-readable answers.

---

## Architecture

```
User → POST /ask
         │
         ▼
   Express Server (src/server.ts)
         │
         ▼
   Agent Loop (Groq LLM)
   ┌─────────────────────────┐
   │  System Prompt + Tools  │
   │  → LLM decides tool     │
   │  → Tool executes SQL    │
   │  → Result returned      │
   │  → LLM summarizes       │
   └─────────────────────────┘
         │
         ▼
   PostgreSQL (Render)
   ┌──────────────┐
   │ transactions │
   │ funds        │
   │ fund_nav     │
   │ holdings     │
   └──────────────┘
         │
         ▼
   JSON Response { answer: "..." }
```

---

## Database Schema

### `transactions`
| Column     | Type           | Notes                        |
|------------|----------------|------------------------------|
| id         | TEXT (PK)      | Unique transaction ID        |
| date       | DATE           | Transaction date             |
| merchant   | TEXT           | Merchant name (raw)          |
| category   | TEXT           | e.g. food, travel, transfer  |
| amount     | NUMERIC(12,2)  | Positive = debit, Negative = refund |
| currency   | TEXT           | Default: INR                 |
| memo       | TEXT           | Optional description         |

**Index:** `CREATE INDEX idx_txn_date ON transactions(date);`
**Index:** `CREATE INDEX idx_txn_category ON transactions(category);`

### `funds`
| Column     | Type      | Notes                    |
|------------|-----------|--------------------------|
| id         | TEXT (PK) | Unique fund ID           |
| name       | TEXT      | Human-readable fund name |
| category   | TEXT      | e.g. equity, debt        |

### `fund_nav`
| Column   | Type           | Notes                    |
|----------|----------------|--------------------------|
| fund_id  | TEXT (FK)      | References funds(id)     |
| date     | DATE           | NAV date (monthly)       |
| nav      | NUMERIC(12,4)  | Net Asset Value          |

**Primary Key:** `(fund_id, date)`

### `holdings`
| Column        | Type           | Notes                       |
|---------------|----------------|-----------------------------|
| id            | TEXT (PK)      | Unique holding ID           |
| fund_id       | TEXT (FK)      | References funds(id)        |
| fund_name     | TEXT           | Denormalized for display    |
| units         | NUMERIC(12,4)  | Units held                  |
| purchase_date | DATE           | Date of purchase            |
| purchase_nav  | NUMERIC(12,4)  | NAV at time of purchase     |

---

## Tools

### `query_transactions`

Handles all spending/transaction queries.

**Parameters:**
- `date_from`, `date_to` — date range filter
- `category` — category filter (food, travel, etc.)
- `merchant` — merchant name filter (fuzzy LIKE)
- `aggregate` — one of: `total`, `by_month`, `by_category`, `top_merchants`, `recurring`, `list`
- `include_transfers` — boolean, default false
- `limit` — result count limit

**Aggregate modes and SQL formulas:**

**`total`** — Net spending in a date range:
```sql
SELECT
  SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END) AS gross_spend,
  SUM(CASE WHEN amount < 0 THEN ABS(amount) ELSE 0 END) AS refunds,
  SUM(amount) AS net_spend
FROM transactions
WHERE date BETWEEN $date_from AND $date_to
  AND ($category IS NULL OR LOWER(category) = LOWER($category))
  AND category NOT IN ('transfer')
```

**`by_month`** — Monthly breakdown:
```sql
SELECT
  TO_CHAR(date, 'YYYY-MM') AS month,
  category,
  SUM(amount) AS net_spend
FROM transactions
WHERE date BETWEEN $date_from AND $date_to
  AND category NOT IN ('transfer')
GROUP BY month, category
ORDER BY month
```

**`top_merchants`** — Merchants ranked by total spending:
```sql
SELECT
  merchant,
  COUNT(*) AS txn_count,
  SUM(amount) AS total_spent
FROM transactions
WHERE date BETWEEN $date_from AND $date_to
  AND category NOT IN ('transfer')
GROUP BY merchant
ORDER BY total_spent DESC
LIMIT $limit
```

**`recurring`** — Merchants appearing in 3+ distinct months:
```sql
SELECT
  merchant,
  COUNT(DISTINCT TO_CHAR(date, 'YYYY-MM')) AS active_months,
  AVG(amount) AS avg_amount,
  SUM(amount) AS total_spent
FROM transactions
WHERE date BETWEEN $date_from AND $date_to
  AND category NOT IN ('transfer')
GROUP BY merchant
HAVING COUNT(DISTINCT TO_CHAR(date, 'YYYY-MM')) >= 3
ORDER BY active_months DESC
```

**`by_category`** — Spending grouped by category:
```sql
SELECT
  category,
  SUM(amount) AS net_spend,
  COUNT(*) AS txn_count
FROM transactions
WHERE date BETWEEN $date_from AND $date_to
  AND category NOT IN ('transfer')
GROUP BY category
ORDER BY net_spend DESC
```

---

### `query_funds`

Handles all investment/portfolio queries.

**Parameters:**
- `mode` — one of: `period_return`, `all_funds_return`, `holding_return`, `portfolio_value`
- `fund_id` — optional specific fund filter
- `date_from`, `date_to` — date range for NAV lookup

**Modes and formulas:**

**`period_return`** — Fund NAV performance between two dates:
```
period_return (%) = ((nav_end - nav_start) / nav_start) × 100
```
```sql
SELECT
  f.name,
  nav_start.nav AS start_nav,
  nav_end.nav AS end_nav,
  ROUND(((nav_end.nav - nav_start.nav) / nav_start.nav) * 100, 2) AS return_pct
FROM funds f
JOIN fund_nav nav_start ON nav_start.fund_id = f.id
  AND nav_start.date = (
    SELECT MAX(date) FROM fund_nav
    WHERE fund_id = f.id AND date <= $date_from
  )
JOIN fund_nav nav_end ON nav_end.fund_id = f.id
  AND nav_end.date = (
    SELECT MAX(date) FROM fund_nav
    WHERE fund_id = f.id AND date <= $date_to
  )
```

**`all_funds_return`** — All funds ranked by return:
Same formula as above applied to all funds, ordered by `return_pct DESC`.

**`holding_return`** — User's realised P&L on holdings:
```
current_value = units × current_nav
cost_basis    = units × purchase_nav
realised_gain = current_value - cost_basis
return_pct    = (realised_gain / cost_basis) × 100
```
```sql
SELECT
  h.fund_name,
  h.units,
  h.purchase_nav,
  fn.nav AS current_nav,
  ROUND(h.units * fn.nav, 2) AS current_value,
  ROUND(h.units * h.purchase_nav, 2) AS cost_basis,
  ROUND((h.units * fn.nav) - (h.units * h.purchase_nav), 2) AS gain,
  ROUND(((fn.nav - h.purchase_nav) / h.purchase_nav) * 100, 2) AS return_pct
FROM holdings h
JOIN fund_nav fn ON fn.fund_id = h.fund_id
  AND fn.date = (
    SELECT MAX(date) FROM fund_nav WHERE fund_id = h.fund_id
  )
```

**`portfolio_value`** — Total portfolio worth today:
```
portfolio_value = Σ (units × latest_nav) for all holdings
```

---

## Key Design Decisions

### Merchant Matching (Fuzzy LIKE)
Merchant names in raw data are inconsistent (e.g. "SWIGGY*ORDER#123", "Swiggy Instamart", "swiggy"). Rather than a hardcoded alias table, we use case-insensitive LIKE matching:
```sql
WHERE LOWER(merchant) LIKE '%' || LOWER($merchant) || '%'
```
This catches all variants without maintenance overhead.

### Refunds (Negative Amounts)
Negative transaction amounts represent refunds/credits. All spend calculations report:
- `gross_spend` — sum of positive amounts only
- `refunds` — sum of absolute values of negative amounts
- `net_spend` — gross_spend minus refunds (the actual cost to the user)

### Transfer Exclusion
All spending queries exclude `category = 'transfer'` by default. This prevents internal fund transfers from inflating spend figures. The parameter `include_transfers` can override this.

### Date Range Handling
The dataset covers January 2024 to March 2025. The system prompt instructs the LLM to map relative dates ("last month", "this year", "Q1") to absolute dates within this range.

### Agent Loop (Multi-turn Tool Use)
The server runs an agentic loop of up to 5 steps:
1. LLM receives user question + tools definition
2. LLM selects a tool and parameters
3. Tool executes SQL and returns data
4. Result is fed back to LLM as tool output
5. LLM generates final natural language answer

If the LLM returns an empty answer after tool calls (a known Groq model quirk), a follow-up prompt forces summarization: *"Based on the tool results above, please provide a clear answer..."*

### Rate Limit Handling
Groq's free tier has per-minute token limits. The `callGroq` function includes retry logic with exponential backoff (15s, 30s, 45s) on HTTP 429 responses.

---

## Observability

Every request is logged with a unique `req_<timestamp>` ID:

```
[req_1780659483763] Question: How much did I spend on food in March 2025?
[req_1780659483763] Tool: query_transactions {"aggregate":"total","category":"food","date_from":"2025-03-01","date_to":"2025-03-31"}
[req_1780659483763] ✅ Done in 1095ms
[req_1780659483763] Answer: You spent ₹4075.17 on food in March 2025.
```

**GET /logs** endpoint returns the last 100 request logs in JSON for debugging.

**Example — Successful run:**
```
[req_abc] Question: What is my portfolio worth?
[req_abc] Tool: query_funds {"mode":"portfolio_value"}
[req_abc] ✅ Done in 989ms
[req_abc] Answer: Your portfolio is currently worth ₹1,19,983.45.
```

**Example — No data run (April 2025 rent, outside data range):**
```
[req_xyz] Question: Do I have any rent transactions in April 2025?
[req_xyz] Tool: query_transactions {"category":"rent","date_from":"2025-04-01","date_to":"2025-04-30"}
[req_xyz] ✅ Done in 562ms
[req_xyz] Answer: No rent transactions found in April 2025. The data available only covers up to March 2025.
```

---

## Known Failure Modes

| Failure | Cause | Mitigation |
|---------|-------|------------|
| Empty answer | Groq model returns text after tool call but omits content | Follow-up summarization prompt |
| Rate limit (429) | Groq free tier exhausted | Retry with backoff; use new API key |
| Wrong date range | LLM interprets "recent" as current date (2026) | System prompt explicitly maps date phrases to 2024–2025 range |
| 0.00 spending | DATABASE_URL points to wrong DB | Verified via `SELECT COUNT(*) FROM transactions` |
| SSL error on Render | pg default SSL mismatch | `rejectUnauthorized: false` in Pool config |
| Tool not called | 8B model too weak for tool-use | Using 70B model (llama-3.3-70b-versatile) |

---

## Tech Stack

| Layer | Technology |
|-------|------------|
| Runtime | Node.js 22+ / TypeScript |
| HTTP Server | Express 5 |
| LLM | Groq API — Llama 3.3 70B Versatile |
| Database | PostgreSQL 18 |
| ORM/Client | node-postgres (pg) |
| Scaffold | Mastra SDK |
| Deployment | Render (web service + PostgreSQL) |
| CI/CD | GitHub → Render auto-deploy |

---

## File Structure

```
my-mastra-app/
├── src/
│   ├── server.ts              # Express server, agent loop, tool execution
│   ├── mastra/
│   │   ├── db/
│   │   │   └── postgres.ts    # pg Pool connection
│   │   ├── scripts/
│   │   │   └── ingest.ts      # Data loading script
│   │   └── tools/
│   │       ├── transactions.ts # query_transactions tool definition
│   │       └── funds.ts        # query_funds tool definition
├── scripts/
│   └── eval.ts                # 12-question eval suite
├── README.md
├── DESIGN.md
└── railway.json               # Deploy config
```
