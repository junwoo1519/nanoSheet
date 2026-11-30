// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT_DIR = process.cwd();
const CORE_DIR = path.join(ROOT_DIR, 'src', 'core');
const PLUGINS_DIR = path.join(ROOT_DIR, 'src', 'plugins');
const PACKAGE_JSON_PATH = path.join(ROOT_DIR, 'package.json');

function collectTsFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      results.push(fullPath);
    }
  }
  return results;
}

function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

function isTypeOnlyImport(node: ts.ImportDeclaration): boolean {
  const clause = node.importClause;
  if (!clause) return false; // side-effect import `import '...'`
  if (clause.isTypeOnly) return true;
  if (clause.name) return false; // runtime default import
  if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
    return (
      clause.namedBindings.elements.length > 0 &&
      clause.namedBindings.elements.every((el) => el.isTypeOnly)
    );
  }
  return false;
}

function isTypeOnlyExport(node: ts.ExportDeclaration): boolean {
  if (node.isTypeOnly) return true;
  if (node.exportClause && ts.isNamedExports(node.exportClause)) {
    return (
      node.exportClause.elements.length > 0 &&
      node.exportClause.elements.every((el) => el.isTypeOnly)
    );
  }
  return false;
}

describe('Architecture Invariants', () => {
  const coreFiles = collectTsFiles(CORE_DIR);
  const pluginFiles = collectTsFiles(PLUGINS_DIR);

  it('has TypeScript source files in src/core/ and src/plugins/', () => {
    expect(coreFiles.length).toBeGreaterThan(0);
    expect(pluginFiles.length).toBeGreaterThan(0);
  });

  it('Invariant 1 (Headless Purity): src/core/ must never reference browser DOM APIs', () => {
    const forbiddenDomGlobals = [
      /\bwindow\b/,
      /\bdocument\b/,
      /\bHTMLElement\b/,
      /\bHTMLDivElement\b/,
      /\bHTMLInputElement\b/,
      /\bSVGElement\b/,
      /\brequestAnimationFrame\b/,
      /\bcancelAnimationFrame\b/,
      /\blocalStorage\b/,
      /\bsessionStorage\b/,
      /\bnavigator\b/,
    ];

    const violations: string[] = [];

    for (const file of coreFiles) {
      const rel = path.relative(ROOT_DIR, file).replace(/\\/g, '/');
      const source = stripComments(fs.readFileSync(file, 'utf8'));

      for (const pattern of forbiddenDomGlobals) {
        if (pattern.test(source)) {
          violations.push(`${rel} matches forbidden DOM API ${pattern}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('Invariant 2 (Unidirectional Dependencies): src/core/ must never import from src/renderer/ or src/plugins/', () => {
    const violations: string[] = [];

    for (const file of coreFiles) {
      const rel = path.relative(ROOT_DIR, file).replace(/\\/g, '/');
      const code = fs.readFileSync(file, 'utf8');
      const sf = ts.createSourceFile(file, code, ts.ScriptTarget.ES2022, true);

      const visit = (node: ts.Node): void => {
        if (
          (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
          node.moduleSpecifier &&
          ts.isStringLiteral(node.moduleSpecifier)
        ) {
          const spec = node.moduleSpecifier.text;
          if (/(?:^|\/)(?:renderer|plugins)(?:\/|$)/.test(spec)) {
            violations.push(`${rel} has forbidden import/export: "${spec}"`);
          }
        }
        ts.forEachChild(node, visit);
      };

      visit(sf);
    }

    expect(violations).toEqual([]);
  });

  it('Invariant 2b (Zero Duplicate Bundling / Plugin DI): src/plugins/ must never perform runtime imports from src/core/ or src/renderer/', () => {
    const isForbiddenTarget = (specifier: string): boolean => {
      return (
        /(?:^|\/)(?:core|renderer)(?:\/|$)/.test(specifier) ||
        /^\.\.\/\.\.\/index(?:\.[cm]?[jt]s)?$/.test(specifier)
      );
    };

    const violations: string[] = [];

    for (const file of pluginFiles) {
      const rel = path.relative(ROOT_DIR, file).replace(/\\/g, '/');
      const code = fs.readFileSync(file, 'utf8');
      const sf = ts.createSourceFile(file, code, ts.ScriptTarget.ES2022, true);

      const visit = (node: ts.Node): void => {
        if (
          ts.isImportDeclaration(node) &&
          ts.isStringLiteral(node.moduleSpecifier)
        ) {
          const spec = node.moduleSpecifier.text;
          if (isForbiddenTarget(spec) && !isTypeOnlyImport(node)) {
            violations.push(
              `${rel} has forbidden runtime import from "${spec}"`
            );
          }
        } else if (
          ts.isExportDeclaration(node) &&
          node.moduleSpecifier &&
          ts.isStringLiteral(node.moduleSpecifier)
        ) {
          const spec = node.moduleSpecifier.text;
          if (isForbiddenTarget(spec) && !isTypeOnlyExport(node)) {
            violations.push(
              `${rel} has forbidden runtime export from "${spec}"`
            );
          }
        } else if (
          ts.isCallExpression(node) &&
          node.expression.kind === ts.SyntaxKind.ImportKeyword
        ) {
          const arg = node.arguments[0];
          if (arg && ts.isStringLiteral(arg) && isForbiddenTarget(arg.text)) {
            violations.push(
              `${rel} has forbidden dynamic import("${arg.text}")`
            );
          }
        }
        ts.forEachChild(node, visit);
      };

      visit(sf);
    }

    expect(violations).toEqual([]);
  });

  it('Zero-Dependency Guarantee: package.json must have zero runtime dependencies', () => {
    const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON_PATH, 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    const depCount = pkg.dependencies ? Object.keys(pkg.dependencies).length : 0;
    expect(depCount).toBe(0);
  });
});
