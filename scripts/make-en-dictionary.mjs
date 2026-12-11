// Rebuilds web/src/lib/shared/en-dictionary.json from the dictionary-en package (Hunspell en_US,
// MIT/BSD licensed, see its licence file). Run from web/: node ../scripts/make-en-dictionary.mjs
import fs from "node:fs";
const dir = new URL("../web/node_modules/dictionary-en/", import.meta.url);
const aff = fs.readFileSync(new URL("index.aff", dir), "utf8");
const dic = fs.readFileSync(new URL("index.dic", dir), "utf8");
fs.writeFileSync(new URL("../web/src/lib/shared/en-dictionary.json", import.meta.url), JSON.stringify({ source: "dictionary-en 4.0.0 (Hunspell en_US 2020.12.07, MIT AND BSD)", aff, dic }));
console.log("Wrote en-dictionary.json");
