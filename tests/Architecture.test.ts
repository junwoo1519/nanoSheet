// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT_DIR = process.cwd();
const CORE_DIR = path.join(ROOT_DIR, 'src', 'core');
const PLUGINS_DIR = path.join(ROOT_DIR, 'src', 'plugins');
const REACT_PLUGIN_DIR = path.join(PLUGINS_DIR, 'react');
const PACKAGE_JSON_PATH = path.join(ROOT_DIR, 'package.json');
const TSUP_CONFIG_PATH = path.join(ROOT_DIR, 'tsup.config.ts');

function collectSourceFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(fullPath));
    } else if (
      entry.isFile() &&
      (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx'))
    ) {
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
  if (!clause) return false;
  if (clause.isTypeOnly) return true;
  if (clause.name) return false;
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

function createAst(file: string): ts.SourceFile {
  const code = fs.readFileSync(file, 'utf8');
  const scriptKind = file.endsWith('.tsx')
    ? ts.ScriptKind.TSX
    : ts.ScriptKind.TS;
  return ts.createSourceFile(file, code, ts.ScriptTarget.ES2022, true, scriptKind);
}

describe('Architecture Invariants', () => {
  const coreFiles = collectSourceFiles(CORE_DIR);
  const allPluginFiles = collectSourceFiles(PLUGINS_DIR);
  const reactPluginFiles = collectSourceFiles(REACT_PLUGIN_DIR);
  const vanillaPluginFiles = allPluginFiles.filter(
    (f) => !f.startsWith(REACT_PLUGIN_DIR + path.sep)
  );

  it('has TypeScript source files in src/core/, vanilla plugins, and src/plugins/react/', () => {
    expect(coreFiles.length).toBeGreaterThan(0);
    expect(vanillaPluginFiles.length).toBeGreaterThan(0);
    expect(reactPluginFiles.length).toBeGreaterThan(0);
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
      const sf = createAst(file);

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

  it('Invariant 2b (Vanilla Plugin DI): vanilla plugins must never perform runtime imports from src/core/ or src/renderer/', () => {
    const isForbiddenTarget = (specifier: string): boolean => {
      return (
        /(?:^|\/)(?:core|renderer)(?:\/|$)/.test(specifier) ||
        /^\.\.\/\.\.\/index(?:\.[cm]?[jt]s)?$/.test(specifier)
      );
    };

    const violations: string[] = [];

    for (const file of vanillaPluginFiles) {
      const rel = path.relative(ROOT_DIR, file).replace(/\\/g, '/');
      const sf = createAst(file);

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

  it('Invariant 3 (React Plugin Isolation): src/plugins/react/ must only import public package subpaths or sibling files (never ../../core/*)', () => {
    const violations: string[] = [];

    for (const file of reactPluginFiles) {
      const rel = path.relative(ROOT_DIR, file).replace(/\\/g, '/');
      const sf = createAst(file);

      const visit = (node: ts.Node): void => {
        if (
          (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
          node.moduleSpecifier &&
          ts.isStringLiteral(node.moduleSpecifier)
        ) {
          const spec = node.moduleSpecifier.text;
          if (spec.startsWith('../')) {
            violations.push(
              `${rel} imports internal relative path "${spec}" instead of public package subpath`
            );
          }
        } else if (
          ts.isCallExpression(node) &&
          node.expression.kind === ts.SyntaxKind.ImportKeyword
        ) {
          const arg = node.arguments[0];
          if (arg && ts.isStringLiteral(arg) && arg.text.startsWith('../')) {
            violations.push(
              `${rel} dynamically imports internal relative path "${arg.text}"`
            );
          }
        }
        ts.forEachChild(node, visit);
      };

      visit(sf);
    }

    expect(violations).toEqual([]);
  });

  it('Invariant 3b (Next.js App Router "use client" directive): React bundle must start with "use client" and vanilla bundles must not', () => {
    const tsupConfigSource = fs.readFileSync(TSUP_CONFIG_PATH, 'utf8');
    expect(tsupConfigSource).toContain('"use client";');

    const reactBundlePath = path.join(ROOT_DIR, 'dist', 'plugins', 'react', 'index.js');
    if (fs.existsSync(reactBundlePath)) {
      const reactBundle = fs.readFileSync(reactBundlePath, 'utf8').trimStart();
      expect(reactBundle.startsWith('"use client"')).toBe(true);
    }

    const vanillaBundles = [
      path.join(ROOT_DIR, 'dist', 'index.js'),
      path.join(ROOT_DIR, 'dist', 'plugins', 'configurator', 'index.js'),
      path.join(ROOT_DIR, 'dist', 'plugins', 'exporter', 'index.js'),
    ];
    for (const bundlePath of vanillaBundles) {
      if (fs.existsSync(bundlePath)) {
        const content = fs.readFileSync(bundlePath, 'utf8').trimStart();
        expect(content.startsWith('"use client"')).toBe(false);
      }
    }
  });

  it('Zero-Dependency & Optional Peer Dependency Guarantee', () => {
    const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON_PATH, 'utf8')) as {
      dependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
      peerDependenciesMeta?: Record<string, { optional?: boolean }>;
    };
    const depCount = pkg.dependencies ? Object.keys(pkg.dependencies).length : 0;
    expect(depCount).toBe(0);
    expect(pkg.peerDependencies?.react).toBe('>=18.0.0');
    expect(pkg.peerDependencies?.['react-dom']).toBe('>=18.0.0');
    expect(pkg.peerDependenciesMeta?.react?.optional).toBe(true);
    expect(pkg.peerDependenciesMeta?.['react-dom']?.optional).toBe(true);
  });
});
