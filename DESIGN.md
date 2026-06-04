# Tara — Design Document

## Architecture

```
User → POST /ask → Express Server → Groq LLM → Tools → PostgreSQL → Answer
```

## Database Schema

**transactions** — id, date, merchant, category, amount, currency, memo  
**funds** — id, name, category  
**fund_nav** — fund_id, date, nav (one row per fund per month)  
**holdings** — id, fund_id, fund_name, units, purchase_date, purchase_nav  

## Tools

### query_transactions
Handles all spending queries with filters for category, merchant, date range.  
Supports aggregations: total, by_month, by_category, top_merchants, recurring, list.  
Automatically excludes transfers unless explicitly asked.

### query_funds
Handles investment queries. Modes:
- **period_return** — NAV change between two dates (fund performance)
- **all_funds_return** — rank all funds by return
- **holding_return** — user's realised P&L (units × current NAV vs units × purchase NAV)
- **portfolio_value** — total current portfolio worth

## Key Design Decisions

**Merchant aliases**: Fuzzy LIKE matching in SQL (e.g. "swiggy" matches "Swiggy", "SWIGGY*ORDER", "Swiggy Instamart") — no hardcoded lists needed.

**Refunds**: Negative amounts reduce net_spend. gross_spend and total_refunds are reported separately so the user can see both.

**Transfers**: Excluded by default from all spending queries via `category NOT IN ('transfer', 'transfers')`. Included only when user explicitly asks.

**Fund returns — two types**:
- Period return = (end NAV - start NAV) / start NAV × 100
- Holding return = (current NAV × units) - (purchase NAV × units)

**Agent loop**: Direct Groq API calls with tool_choice=auto, up to 5 steps. If the model returns an empty answer after tool calls, a follow-up summary prompt forces it to generate a response from the tool results.

**Error handling**: Tool errors are caught and returned as JSON to the model so it can report honestly instead of crashing.

## Tech Stack

| Component | Technology |
|-----------|-----------|
| Language | TypeScript |
| Runtime | Node.js |
| HTTP Server | Express |
| Database | PostgreSQL |
| LLM | Groq API / Llama 3.3 70B |
| Agent scaffold | Mastra SDK |
