import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = await readFile(new URL("../app/mcdev/pdf-export.ts", import.meta.url), "utf8");
const ast = ts.createSourceFile("pdf-export.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const start = ast.statements.find((node) => ts.isTypeAliasDeclaration(node) && node.name.text === "PdfFontTheme");
const end = ast.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === "drawPdfText");
const code = ts.transpileModule(source.slice(start.pos, end.end), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

test("mixed Chinese and Latin use matched optical heights and the same measured layout", () => {
  const drawn = [];
  const ctx = {
    font: "", textBaseline: "alphabetic",
    measureText(text) {
      const size = Number(this.font.match(/ ([\d.]+)px/)[1]);
      const latin = this.font.includes("Bodoni");
      const topOffset = this.textBaseline === "top" ? .907 * size : 0;
      return {
        width: Array.from(text).length * size * (latin ? .5 : 1),
        actualBoundingBoxAscent: (latin ? .71 : .82) * size - topOffset,
        actualBoundingBoxDescent: (latin ? .02 : .11) * size + topOffset,
      };
    },
    fillText(text, x, y) {
      assert.equal(this.textBaseline, "alphabetic");
      const metrics = this.measureText(text);
      drawn.push({ text, x, y, metrics, font: this.font });
    },
  };
  const context = vm.createContext({ document: { createElement: () => ({ getContext: () => ctx }) } });
  vm.runInContext(code, context);
  const page = context.createCanvasPdfPage();
  const style = { size: 12, theme: "song", weight: 600, align: "right" };
  const text = "自定义UI商店";
  const measured = context.measurePdfCanvasText(page, text, style);
  context.drawPdfText(page, text, 500, 30, style);
  page.commands.forEach((draw) => draw(ctx));
  assert.equal(drawn.length, 3);
  const center = (run) => run.y + (run.metrics.actualBoundingBoxDescent - run.metrics.actualBoundingBoxAscent) / 2;
  assert.ok(Math.abs(center(drawn[0]) - center(drawn[1])) < .001);
  const height = (run) => run.metrics.actualBoundingBoxAscent + run.metrics.actualBoundingBoxDescent;
  assert.ok(Math.abs(height(drawn[1]) / height(drawn[0]) - .92) < .001);
  assert.match(drawn[1].font, /Bodoni 72/);
  assert.ok(Math.abs(drawn[0].x - (500 - measured)) < .001);
  assert.ok(Math.abs(drawn[2].x + drawn[2].metrics.width - 500) < .001);
});
