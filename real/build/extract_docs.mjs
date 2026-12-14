// Text of every PDF and Word document in ../docs, for the knowledge graph and the agent.
import fs from "fs"; import path from "path"; import mammoth from "mammoth";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
const DIR = path.resolve("../docs"); const out = [];
for (const f of fs.readdirSync(DIR).sort()) {
  const p = path.join(DIR, f); let text = "", pages = null;
  if (f.endsWith(".docx")) text = (await mammoth.extractRawText({ path: p })).value;
  else if (f.endsWith(".pdf")) {
    const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(p)), useSystemFonts: true }).promise;
    pages = doc.numPages;
    for (let i = 1; i <= doc.numPages; i++) text += (await (await doc.getPage(i)).getTextContent()).items.map((x) => x.str + (x.hasEOL ? "\n" : " ")).join("") + "\n\n";
  } else continue;
  text = text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  out.push({ file: f, kind: f.endsWith(".pdf") ? "pdf" : "docx", pages, bytes: fs.statSync(p).size, chars: text.length, text });
}
fs.writeFileSync("../docs_text.json", JSON.stringify(out));
for (const d of out) console.log(d.kind, String(d.chars).padStart(7), d.file, "|", d.text.slice(0, 110).replace(/\s+/g, " "));
