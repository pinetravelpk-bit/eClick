/**
 * Lists the interface phrases that have no Urdu translation yet.
 *
 *   npm run i18n:check            summary per file
 *   npm run i18n:check -- --all   every missing phrase
 *   npm run i18n:check -- --strict   exit with an error when a phrase is missing (used by CI)
 *
 * Phrases are found in the source: <T>…</T>, t('…'), and plain-text props of the shared interface
 * pieces (title, description, label, hint, eyebrow). Text built from values at run time cannot be
 * found this way and stays in English.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { UR } from '../src/lib/i18n-ur';
import { ROLE_LABELS } from '../src/server/auth/rbac';
import { PLANS } from '../src/server/plans';
import { TEMPLATES } from '../src/server/templates';
import { TOOLS } from '../src/server/tools/registry';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const PROPS = new Set(['title', 'description', 'label', 'hint', 'eyebrow']);
const TEXT_PARENTS = new Set(['Notice', 'EmptyState', 'Button', 'Badge', 'T']);
const found = new Map<string, Set<string>>();
const add = (phrase: string, file: string) => {
  const text = phrase.trim();
  if (!/[A-Za-z]{2}/.test(text)) return;
  if (!found.has(text)) found.set(text, new Set());
  found.get(text)!.add(file);
};
const jsxText = (raw: string) =>
  raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ');

function scan(file: string) {
  const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const rel = path.relative(root, file);
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 't' && node.arguments.length) {
      const first = node.arguments[0];
      if (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first)) add(first.text, rel);
    }
    if (ts.isJsxAttribute(node) && PROPS.has(node.name.getText(sf)) && node.initializer) {
      const owner = node.parent.parent.tagName.getText(sf);
      const value = ts.isStringLiteral(node.initializer) ? node.initializer : ts.isJsxExpression(node.initializer) && node.initializer.expression && ts.isStringLiteral(node.initializer.expression) ? node.initializer.expression : null;
      if (value && /^[A-Z]/.test(owner)) add(value.text, rel);
    }
    if (ts.isJsxElement(node) && TEXT_PARENTS.has(node.openingElement.tagName.getText(sf))) {
      const kids = node.children.filter((child) => !(ts.isJsxText(child) && child.containsOnlyTriviaWhiteSpaces));
      if (kids.length === 1 && ts.isJsxText(kids[0])) add(jsxText(kids[0].getText(sf)), rel);
      if (kids.length === 1 && ts.isJsxExpression(kids[0]) && kids[0].expression && ts.isStringLiteral(kids[0].expression)) add(kids[0].expression.text, rel);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}
function walk(dir: string) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/\.tsx?$/.test(entry.name) && !/i18n-ur\.ts$/.test(entry.name)) scan(full);
  }
}
walk(path.join(root, 'app'));
walk(path.join(root, 'components'));

// Lists whose text reaches the screen through t(value) rather than as a literal.
for (const template of TEMPLATES) {
  add(template.name, 'server/templates.ts');
  add(template.department, 'server/templates.ts');
  add(template.description, 'server/templates.ts');
}
for (const plan of Object.values(PLANS)) add(plan.name, 'server/plans.ts');
for (const tool of Object.values(TOOLS)) {
  add(tool.title, 'server/tools/registry.ts');
  add(tool.description, 'server/tools/registry.ts');
}
for (const label of Object.values(ROLE_LABELS)) add(label, 'server/auth/rbac.ts');
const shell = readFileSync(path.join(root, 'components/shell.tsx'), 'utf8');
for (const match of shell.matchAll(/label: '([^']+)'|group: '([^']+)'/g)) add(match[1] ?? match[2], 'components/shell.tsx');

const missing = [...found.entries()].filter(([phrase]) => !(phrase in UR));
const unused = Object.keys(UR).filter((phrase) => !found.has(phrase));
const perFile = new Map<string, string[]>();
for (const [phrase, files] of missing) {
  const file = [...files][0];
  perFile.set(file, [...(perFile.get(file) ?? []), phrase]);
}
console.log(`${found.size} phrases found, ${found.size - missing.length} translated, ${missing.length} missing, ${unused.length} translations not found in the source.`);
for (const [file, phrases] of [...perFile.entries()].sort()) {
  console.log(`\n${file} (${phrases.length})`);
  if (process.argv.includes('--all')) for (const phrase of phrases) console.log(`  ${JSON.stringify(phrase)}`);
}
if (process.argv.includes('--unused')) console.log('\nNot found in the source:\n' + unused.map((phrase) => `  ${JSON.stringify(phrase)}`).join('\n'));
// For CI: a phrase added to the interface without a translation fails the check.
if (process.argv.includes('--strict') && missing.length) process.exit(1);
