import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import { Pool } from "pg";

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pool = new Pool({
  connectionString: process.env.DATABASE_URL || "postgresql://postgres:postgres@localhost:5432/provue_tara",
  ssl: process.env.DATABASE_URL?.includes("render.com") ? { rejectUnauthorized: false } : false,
});

const DATA_DIR = process.env.DATA_DIR ||
  "C:/Users/Svara/Downloads/data-20260603T120050Z-3-001/data/sample_a";

async function ingestTransactions() {
  const data = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "transactions.json"), "utf-8"));
  await pool.query("TRUNCATE transactions CASCADE");
  for (const t of data) {
    await pool.query(
      `INSERT INTO transactions (id, date, merchant, category, amount, currency, memo)
       VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (id) DO NOTHING`,
      [t.id, t.date, t.merchant, t.category || "uncategorized", t.amount, t.currency || "INR", t.memo || ""]
    );
  }
  console.log(`✅ Inserted ${data.length} transactions`);
}

async function ingestFunds() {
  const data = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "funds.json"), "utf-8"));
  await pool.query("TRUNCATE fund_nav CASCADE");
  await pool.query("TRUNCATE funds CASCADE");
  for (const f of data) {
    await pool.query(
      `INSERT INTO funds (id, name, category) VALUES ($1,$2,$3) ON CONFLICT (id) DO NOTHING`,
      [f.id, f.name, f.category]
    );
    const navHistory = f.nav_history || f.nav || [];
    for (const n of navHistory) {
      const navDate = n.date || n.nav_date;
      const navValue = n.nav || n.nav_value || n.value;
      if (navDate && navValue) {
        await pool.query(
          `INSERT INTO fund_nav (fund_id, date, nav) VALUES ($1,$2,$3) ON CONFLICT (fund_id, date) DO NOTHING`,
          [f.id, navDate, navValue]
        );
      }
    }
  }
  console.log(`✅ Inserted ${data.length} funds`);
}

async function ingestHoldings() {
  const data = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "holdings.json"), "utf-8"));
  await pool.query("TRUNCATE holdings CASCADE");
  for (let i = 0; i < data.length; i++) {
    const h = data[i];
    const id = h.id || `holding_${i + 1}`;
    await pool.query(
      `INSERT INTO holdings (id, fund_id, fund_name, units, purchase_date, purchase_nav)
       VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING`,
      [id, h.fund_id, h.fund_name, h.units, h.purchase_date, h.purchase_nav]
    );
  }
  console.log(`✅ Inserted ${data.length} holdings`);
}

async function main() {
  console.log(`📂 Loading from: ${DATA_DIR}`);
  try {
    await ingestTransactions();
    await ingestFunds();
    await ingestHoldings();
    console.log("🎉 Ingest complete!");
  } catch (err) {
    console.error("❌ Error:", err);
  } finally {
    await pool.end();
  }
}

main();