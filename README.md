# ASCEND Discover · US banking demo

A live demo of ASCEND Discover on real public data for the whole US banking industry: every FDIC-insured bank, branch, quarterly Call Report, structure change and failure, 203,491 CFPB consumer complaints, and 7 supervisory documents from the Fed and the OCC. No Wells Fargo records are included.

Everything needed to run it is in this repo: the database (as a dump), Discover's output, the built context and the app. `DEMO_PREP.md` is the presenter's script.

## Run it

Full guide, with checks and fixes for common problems: [HOW_TO_RUN.md](HOW_TO_RUN.md).

Needs Docker Desktop, Node.js 20 or later, and the AWS CLI with access to the `forge` profile (for the agent).

1. **Once per machine:** run `Setup demo.cmd`. It creates the Postgres container `bank-ops-postgres` on 127.0.0.1:5441, restores `db/banking_ops.dump`, and installs the app's packages.
2. **Before each demo:** run `aws sso login --profile forge`.
3. Run `Start Discover demo (Banking).cmd`. It opens http://127.0.0.1:8730.

The app works without AWS too; only Ask Discover and the agent button need it.

## What is where

| Path | What |
|---|---|
| `app/` | The demo: `server.js` (API and agent), `public/` (the UI), `build/` (scripts that built `data/`) |
| `app/data/` | Built context: knowledge graph and layout, documents as structured records, ontology (OWL), vocabulary, rules checked on the data, the branch process, the branch map |
| `discover_out/` | ASCEND Discover's output on this database: links (`ocel/decisions.json`, `structure/structure.json`) and mined rules (`ir/ir.json`) |
| `db/banking_ops.dump` | The Postgres database (`pg_dump` custom format) |
| `real/docs/` | The 7 supervisory PDFs; `real/docs_text.json` is their text |
| `real/build/` | How the data was fetched and loaded: `fetch_fdic.js`, `load_pg.js`, `extract_docs.mjs` |

## Rebuilding from the sources

Not needed to run the demo. To refresh the data:

1. `node real/build/fetch_fdic.js` downloads the FDIC data from api.fdic.gov into `real/raw/fdic/`.
2. The complaints come from a public mirror of the CFPB database (Hugging Face `sovai/cfpb_complaints`), filtered with DuckDB to Jan 2023 onward, without credit reporting or Wells Fargo, into `real/raw/cfpb/complaints_2023_2024.jsonl`. CFPB's own site refuses our network.
3. `node real/build/load_pg.js` loads Postgres.
4. In `app/`, run in order: `build/structure_docs.js`, `build/graph.js`, `build/ontology.js`, `build/glossary.js`, `build/labels.js`, `build/rules.js`, `build/processes.js`, `build/map.js`, `build/layout.js`. The scripts that call Claude need the AWS sign-in.
