import { test } from "node:test";
import assert from "node:assert/strict";
import { acceptable, materialOf } from "./ai-writer";

const brief = { title: "Gane", snippet: "court", link: "https://lasueur.com/a", publisher: "La Sueur" };

test("materialOf : page trop mince et extrait court, pas de résumé", () => {
  assert.equal(materialOf(brief, { paragraphs: ["Un paragraphe."] }), null);
});

test("materialOf : paragraphes de la page", () => {
  const p = "x".repeat(300);
  assert.equal(materialOf(brief, { paragraphs: [p, p] }), `${p}\n\n${p}`);
});

test("acceptable : lien vers la source, ligne Sources et longueur", () => {
  const body = `${"mot ".repeat(90)}selon [La Sueur](https://lasueur.com/a).\n\nSources : [La Sueur](https://lasueur.com/a).`;
  assert.equal(acceptable(body, brief.link), true);
  assert.equal(acceptable("RIEN", brief.link), false);
  assert.equal(acceptable(body.replace(/\(https:\/\/lasueur.com\/a\)/g, ""), brief.link), false);
});
