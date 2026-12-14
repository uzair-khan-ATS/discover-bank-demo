# ASCEND Discover: banking demo prep

## The one sentence

ASCEND Discover reads a database nobody documented, works out how it connects, which processes its records describe and which rules the data follows, and turns that into context an AI agent and applications can use, with every answer traced to its source.

The demo shows this on real public data for the whole US banking industry. **No Wells Fargo records are in it**: they were left out of the complaint data on purpose, so nothing in the room is about them. Present the findings as proof of capability. The pitch is what the same pipeline does on their own systems.

## Before the meeting

1. Start Docker, then run `Start Discover demo (Banking).cmd`. It starts the database container `bank-ops-postgres` and opens the app at http://127.0.0.1:8730.
2. Sign in to AWS for the agent: `aws sso login --profile forge`. The sidebar's bottom left must say **Agent live**.
3. Ask one question and press **Ask the agent to find another** on the Overview once. Each takes 30 seconds to 2 minutes. That proves Bedrock works and shows you roughly what it will say.
4. Open the Knowledge graph once so its layout is warm.
5. Screen at 1500 px wide or more.

## The data sources

### 1. PostgreSQL database `banking_ops`

Six tables and 530,767 rows of real public records. **The database declares no foreign keys**, like most real client systems.

| Table | Rows | Source | One row is |
|---|---|---|---|
| `institution` | 27,839 | FDIC BankFind | One FDIC-insured bank, active or closed, with its latest totals. Key: `cert` (FDIC certificate number) |
| `branch` | 77,954 | FDIC BankFind | One branch office today, with its position. Key: `uninum` |
| `quarterly_financials` | 149,112 | FDIC Call Reports | One bank in one quarter, 2019 to Q3 2026: assets, deposits, **uninsured deposits**, capital, earnings. Key: `cert` + `repdte` |
| `structure_event` | 68,251 | FDIC BankFind | One change since 2018: branch opened, closed, sold, bought, acquired in a merger, relocated; mergers, failures |
| `bank_failure` | 4,120 | FDIC BankFind | One failure or assistance deal since 1934, with the cost to the Deposit Insurance Fund |
| `consumer_complaint` | 203,491 | CFPB | One consumer complaint, Jan 2023 to Apr 2024, 906 companies. 105k carry the consumer's own narrative |

FDIC amounts are in **thousands of dollars**.

The complaints leave out two things:
- credit-reporting products, which are dominated by the credit bureaus;
- Wells Fargo.

The complaints come from a public mirror of the CFPB database, because CFPB's own servers refuse connections from our network. That's why they end in April 2024.

### 2. Seven supervisory documents (PDF)

| Document | Why it is here |
|---|---|
| Fed **SR 11-7**, model risk management | What a bank must show before an AI model goes live. The one an AI executive knows |
| Interagency third-party risk guidance (2023) | Expectations on vendors, including AI vendors |
| Fed review of **Silicon Valley Bank**'s supervision (Apr 2023) | What went wrong, and what to watch |
| Fed Inspector General's material loss review of SVB (Sep 2023) | The cost and the lessons |
| Fed Supervision and Regulation Report (Nov 2024) | Current supervisory priorities |
| Fed Financial Stability Report (Nov 2024) | System-wide risks |
| OCC Semiannual Risk Perspective (Fall 2024) | The OCC's view of risk in national banks |

Each document is turned into structured data: themes, expectations on banks, figures it cites, the banks it names, and the tables it speaks to. A bank it names is linked only if that bank exists in the database (for example SVB, cert 24735).

### How the tables connect

The identifiers are the FDIC certificate number `cert` and the branch number `uninum`.
- **Discover found 4 links on its own:**
  - failure → bank;
  - branch → bank;
  - quarterly financials → bank;
  - branch → the bank's head-office record.
- **We added 2 it didn't keep:**
  - structure event → bank, with 96% of rows matching;
  - acquired branch → branch, 72% (closed branches have left the branch table).

  The diagram draws these dashed.
- **Complaints connect to banks only by company name.** 23 complaint companies match an FDIC bank by name; most of the 906 are fintechs, servicers and debt collectors, not banks.

## What Discover produced, and what we built

Know this split exactly. A technical listener will probe it, and the answer must hold.

| On screen | Produced by |
|---|---|
| Solid links on the ER diagram | **Discover**, from the data alone |
| 80 of the rules (the page shows all rules alike; the split is in the agent's data and here) | **Discover** |
| The other 22 rules, including most of the business rules about the order of events | **Us**, written and checked on every row of the live database |
| Branch network process and what-if | **Us**, built from the database's own event dates (`structure_event`); not mined |
| Dashed joins | Us, measured on the data |
| The four decisions on the Overview | Queries we wrote on the context |
| The extra decision from the agent's button | **The agent**, live |
| Branch map, structured documents, vocabulary (ontology), knowledge graph | Built by us on Discover's links and Claude's document extraction |
| Ask Discover | Claude on our AWS Bedrock, with read-only tools over all of it |

Discover also mined two processes, the lifecycles of branches and of banks. We don't show them: their longest "waits" are a branch's working life (a median of 22 years from opening to acquisition), not a delay anyone can act on. Its run on this database took about 30 minutes, then stopped at its last step on a date overflow (banks founded in 1824). Its rules were saved before that.

**How to say it:** "Discover does the understanding: the links, and the rules hidden in the data. On top of that, the team checked the business rules that matter and built the process view in days, and the agent uses all of it directly."

## The demo (about 12 minutes)

The sidebar tells the story in two groups:
- **Enterprise Context** is the context layer: Data sources, Knowledge graph, Rules, Vocabulary.
- **Applications** run on it: Overview, Branch map, Process & what-if, Ask Discover.

Click **Data sources** first.

### Part 1: the context

#### 1. Data sources (2 min)

- "Six tables, half a million rows, every insured bank in the country. No keys declared: nobody told us how it connects."
- Point at the solid lines: "Discover found these from the data."
- Open **Documents**, then **Fed Review of Silicon Valley Bank Supervision**. "A 118-page supervisory review as structured data: what it found, what it expects of banks, and it's linked to SVB's record in the database." Point at the **For AI and models** box.
- Then **SR 11-7**: "The guidance every bank's AI model goes through. It's context too."

#### 2. Knowledge graph (1 min)

- "Every active bank and every failure since 2000, by state and holding company. The companies consumers complain about, with their products and issues. And the documents, with the banks they name and what they expect."
- Search **Silicon Valley Bank**: its failure, its acquirer, and the two documents that review it.

#### 3. Rules (1 min)

- "Rules nobody wrote down: 102 of them, none declared in the database. Discover mined 80, and we checked the business rules that matter on every row."
- The data-quality box lists the records that break a rule the rest of the data follows: for example, 5 branches recorded as older than their bank without an acquisition, and 2 closed branches still listed as open.
- **Vocabulary** (the page is titled Ontology): show it only if asked. It holds 16 concepts tied to their tables and columns, a **Relations** tab, and an OWL download.

### Part 2: applications on that context

#### 4. Overview (3 min)

- "Because the context exists, these took minutes each."
  - **46 banks over $1B hold more than 60% of their deposits uninsured.** Before they failed, SVB was at 86%, Signature at 90% and First Republic at 68%. Press **Show on map**. Don't call any bank at risk: it's a screen, not a verdict (see Avoid).
  - **Debt-collection complaints more than doubled**, from 8,701 to 21,315 (Jan–Apr 2024 against 2023).
  - **Branch closings outpaced openings** every year since 2018, by 12,627 in total.
  - **The CFPB renamed six complaint products in August 2023.** This is the AI point: "An agent without this context reports credit-card complaints rising from zero. With it, the agent knows to map old names to new." Ask it the question on screen.

#### 5. Branch map (2 min)

- Press **Play** for 2018–2026 and watch closings (terracotta) against openings (green).
- The failures since 2018 are diamonds. SVB, Signature and First Republic are labelled.
- Click any branch to open its bank: assets, deposits, the uninsured share by quarter (with the 60% line), branch openings and closings, and the documents that name it.
- Scroll to zoom and drag to move. **Reset** or a double-click returns to the whole country.

#### 6. Process & what-if (2 min)

- **Branch network changes**: 9,968 branches with two or more changes since 2018.
- "The most common path is a branch acquired in a merger and then closed. The median from merger to closure is 15 to 16 months."
- The selected step is that wait. Move **Shorten this wait by**: "A what-if on the real cases, not a model."
- **Show the banks behind these cases on the map.**

#### 7. Ask Discover (2 min)

- Chip **Deposit risk**, then send. In testing, it took 37 seconds:
  - it named four banks over $1B with SVB-like uninsured deposits and large securities books;
  - it compared them with SVB's December 2022 profile;
  - it cited the Fed's review;
  - it recommended a funding-stability test.
- Chip **Model risk**: "What would an examiner ask for before an AI model goes live?" It answers from SR 11-7.
- Close with **Ask the agent to find another** on the Overview: "This one isn't written by us."

## Questions you'll get

| Question | Answer |
|---|---|
| Is this our data? | "No. It's public FDIC and CFPB data for the whole industry, and your records are deliberately left out." |
| Did Discover find all of this? | "The links and 80 of the rules, yes. The checked rules and the branch process we built on its context, and we can show which is which." |
| Are these banks in trouble? | "No. A share of uninsured deposits is a screen, not a verdict. SVB had it together with a large book of securities losing value. The agent checks both." |
| Why does complaint data end in April 2024? | "It's the public copy we could reach. Your own complaint system would be live." |
| Where does the AI run? | "Claude on Bedrock in our AWS account. Database access is read-only, limited to 8 seconds and 200 rows, and every answer cites its source." |
| How does it scale? | "This is half a million rows and Discover's run took about 30 minutes. It uses database statistics and sampling, and model calls grow with the schema, not the rows." Don't claim more. |
| What does it mean for model risk? | "The context layer is what SR 11-7 asks for: what data a model uses, where it came from, what rules it follows, all documented and traceable." |

## Avoid

- **Calling any named bank risky or failing.** Say "holds more than 60% uninsured, the level SVB was at".
- **Saying Discover mined the checked rules or the branch process.** It didn't.
- **Complaint trends across August 2023** without the renamed-product caveat.
- **"Digital twin" and "simulation".** Say branch map and what-if.
- **Mining library names.** Say "Discover".
- **Promises about the agent's exact words.** Answers vary between runs.

## Known limits

- **Discover's processes** on this database are lifecycles, which is why the demo uses the process built from event dates. It also produced junk object types from ID prefixes (`cert`, `uni`, `fi_uni`). Both are open Discover work.
- **Discover's last step** failed on a date overflow from 1824 dates. Its links and rules were saved first.
- **Complaints → banks** match by name only: 23 companies.
- **The map** shows the contiguous US only: branches in Alaska, Hawaii and the territories are left out.
- **The network to AWS sign-in is flaky from this machine.** The app retries, but sign in shortly before the meeting.
