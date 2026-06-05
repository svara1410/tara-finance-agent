# Tara — Personal Finance AI Agent

Tara is an AI-powered chatbot that answers natural language questions about personal spending and investment data by querying a PostgreSQL database. Built with Node.js, Express, Groq LLM, and Mastra.

**Live API:** https://tara-finance-agent-mndg.onrender.com  
**GitHub:** https://github.com/svara1410/tara-finance-agent

---

## What Tara Can Answer

- "How much did I spend on food in March 2025?"
- "What were my top 5 merchants by spending?"
- "What is my portfolio worth today?"
- "How much did I spend on travel in Q1 2025?"
- "Which merchants look like recurring subscriptions?"
- "Compare my food and travel spending month by month"
- "Rank all funds by return between 2024-01-01 and 2025-01-01"
- "What is my realised return on my holdings?"
- "How much did I spend on Swiggy?"

---

## Setup

### Prerequisites
- Node.js >= 22.13.0
- PostgreSQL 18
- Groq API key (free at https://console.groq.com)

### Install

```bash
npm install
```

### Configure

Create a `.env` file in the project root:

```
GROQ_API_KEY=your_groq_key_here
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/provue_tara
```

### Create the Database

```sql
CREATE DATABASE provue_tara;
```

Then connect and create tables:

```sql
CREATE TABLE funds (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL
);

CREATE TABLE fund_nav (
  fund_id TEXT NOT NULL REFERENCES funds(id),
  date DATE NOT NULL,
  nav NUMERIC(12,4) NOT NULL,
  PRIMARY KEY (fund_id, date)
);

CREATE TABLE transactions (
  id TEXT PRIMARY KEY,
  date DATE NOT NULL,
  merchant TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'uncategorized',
  amount NUMERIC(12,2) NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  memo TEXT
);

CREATE TABLE holdings (
  id TEXT PRIMARY KEY,
  fund_id TEXT NOT NULL REFERENCES funds(id),
  fund_name TEXT NOT NULL,
  units NUMERIC(12,4) NOT NULL,
  purchase_date DATE NOT NULL,
  purchase_nav NUMERIC(12,4) NOT NULL
);
```

### Load Data

```bash
DATA_DIR=./data/sample_a npx tsx src/mastra/scripts/ingest.ts
```

The `DATA_DIR` environment variable points to a folder containing:
- `transactions.json`
- `funds.json`
- `holdings.json`

### Start Server

```bash
npm start
```

Server runs at `http://localhost:3000`

---

## API Reference

### POST /ask

Ask a natural language question about your finances.

**Request:**
```json
{ "question": "How much did I spend on food in March 2025?" }
```

**Response:**
```json
{ "answer": "You spent ₹4,075.17 on food in March 2025." }
```

**Example (curl):**
```bash
curl -X POST https://tara-finance-agent-mndg.onrender.com/ask \
  -H "Content-Type: application/json" \
  -d '{"question": "What is my portfolio worth today?"}'
```

**Example (PowerShell):**
```powershell
Invoke-WebRequest -Uri "https://tara-finance-agent-mndg.onrender.com/ask" `
  -Method POST `
  -ContentType "application/json" `
  -Body '{"question": "How much did I spend on food in March 2025?"}' `
  -UseBasicParsing
```

---

### GET /health

Returns server status.

**Response:**
```json
{ "status": "ok" }
```

---

### GET /logs

Returns the last 100 request logs with tool calls and latency.

---

## Run Evals

Make sure the server is running first, then:

```bash
npm run eval
```

To run evals against the deployed server:

```bash
EVAL_URL=https://tara-finance-agent-mndg.onrender.com npm run eval
```

Expected output:
```
🧪 Running Tara Eval against https://tara-finance-agent-mndg.onrender.com
============================================================
✅ PASS Food spending March 2025
✅ PASS Top merchants
✅ PASS Portfolio value
...
📊 12 passed, 0 failed out of 12 tests
🎉 All tests passed!
```

---

## Project Structure

```
my-mastra-app/
├── src/
│   ├── server.ts                  # Express server + agent loop
│   └── mastra/
│       ├── db/postgres.ts         # PostgreSQL connection pool
│       ├── scripts/ingest.ts      # Data ingestion script
│       └── tools/
│           ├── transactions.ts    # Spending query tool
│           └── funds.ts           # Investment query tool
├── scripts/
│   └── eval.ts                    # Evaluation suite (12 tests)
├── DESIGN.md                      # Architecture and design decisions
├── README.md
└── package.json
```

---

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `GROQ_API_KEY` | Yes | Groq API key for LLM calls |
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `DATA_DIR` | Ingest only | Path to JSON data folder |
| `EVAL_URL` | Eval only | Base URL for eval target (default: localhost:3000) |
| `PORT` | No | Server port (default: 3000) |

---

## Tech Stack

- **Runtime:** Node.js 22 + TypeScript
- **Server:** Express 5
- **LLM:** Groq API (Llama 3.3 70B Versatile)
- **Database:** PostgreSQL 18 via node-postgres
- **Scaffold:** Mastra SDK
- **Deployment:** Render
