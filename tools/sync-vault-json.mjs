#!/usr/bin/env node
/**
 * Regenerate data/vault.json from src/data/seed.ts.
 *
 * vault.json is the live list the app fetches on launch
 * (https://raw.githubusercontent.com/allardrob46/repo-vault-app/master/data/vault.json),
 * so a repo added here shows up on the phone without rebuilding the app.
 * seed.ts stays the source of truth and the offline fallback.
 *
 * Run after any seed change, then commit both files:
 *
 *   node tools/sync-vault-json.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEED_PATH = path.join(ROOT, 'src', 'data', 'seed.ts');
const OUT_PATH = path.join(ROOT, 'data', 'vault.json');

const source = ts.createSourceFile(
  SEED_PATH,
  fs.readFileSync(SEED_PATH, 'utf8'),
  ts.ScriptTarget.Latest,
  true,
);

function literalToValue(node) {
  if (ts.isStringLiteral(node) || ts.isNumericLiteral(node)) return node.text;
  if (node.kind === ts.SyntaxKind.NullKeyword) return null;
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken) {
    return -Number(node.operand.text);
  }
  if (ts.isArrayLiteralExpression(node)) return node.elements.map(literalToValue);
  if (ts.isObjectLiteralExpression(node)) {
    const obj = {};
    for (const prop of node.properties) {
      if (!ts.isPropertyAssignment(prop)) continue;
      const key = prop.name.text || prop.name.getText(source);
      obj[key] = literalToValue(prop.initializer);
    }
    return obj;
  }
  throw new Error(`Unsupported literal in seed.ts: ${node.getText(source)}`);
}

function findArray(name) {
  for (const stmt of source.statements) {
    if (!ts.isVariableStatement(stmt)) continue;
    for (const decl of stmt.declarationList.declarations) {
      if (decl.name.getText(source) === name && decl.initializer && ts.isArrayLiteralExpression(decl.initializer)) {
        return decl.initializer.elements.map(literalToValue);
      }
    }
  }
  throw new Error(`Could not find ${name} in seed.ts`);
}

const categories = findArray('SEED_CATEGORIES');
const repos = findArray('SEED_REPOS');

const out = {
  generated: new Date().toISOString().slice(0, 10),
  categories,
  repos,
};

fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
fs.writeFileSync(OUT_PATH, JSON.stringify(out, null, 2) + '\n');
console.log(`wrote ${OUT_PATH} (${repos.length} repos, ${categories.length} categories)`);
