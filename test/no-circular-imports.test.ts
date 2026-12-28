import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const SOURCE_ROOTS = ['shared', 'backend', 'web/app', 'mobile/src'] as const;
const IGNORED_DIRS = new Set(['node_modules', 'build', 'dist', '.react-router']);
const MOBILE_SHARED_DIR = path.join(REPO_ROOT, 'mobile', 'src', 'shared');
const MOBILE_SHARED_PREFIX = `${MOBILE_SHARED_DIR}${path.sep}`;
const ROOT_SHARED_DIR = path.join(REPO_ROOT, 'shared');

type VisitColor = 0 | 1 | 2;

interface FileScanSpec {
  dirPath: string;
  results: string[];
}

interface SourceFileInput {
  filePath: string;
  sourceText: string;
}

interface ConfigLoadSpec {
  configPath: string;
}

interface ModuleResolveSpec {
  specifier: string;
  fromFile: string;
  workspaceOptions: WorkspaceCompilerOptions;
  sourceSet: ReadonlySet<string>;
}

interface WorkspaceCompilerOptions {
  root: ts.CompilerOptions;
  web: ts.CompilerOptions;
  backend: ts.CompilerOptions;
  mobile: ts.CompilerOptions;
}

interface CycleSearchState {
  graph: ReadonlyMap<string, readonly string[]>;
  colors: Map<string, VisitColor>;
  stack: string[];
  stackIndex: Map<string, number>;
  found: Set<string>;
}

interface VisitTargetInput {
  state: CycleSearchState;
  target: string;
}

function isEligibleSourceFile(entryPath: { fullPath: string }): boolean {
  const { fullPath } = entryPath;
  if (fullPath.endsWith('.d.ts')) return false;
  if (!fullPath.endsWith('.ts') && !fullPath.endsWith('.tsx')) return false;
  return !fullPath.startsWith(MOBILE_SHARED_PREFIX);
}

function shouldSkipDirectory(entry: { fullPath: string; name: string }): boolean {
  if (IGNORED_DIRS.has(entry.name)) return true;
  return entry.fullPath === MOBILE_SHARED_DIR;
}

function handleDirectoryEntry(spec: FileScanSpec, entry: fs.Dirent): void {
  const fullPath = path.join(spec.dirPath, entry.name);
  if (entry.isDirectory()) {
    if (!shouldSkipDirectory({ fullPath, name: entry.name })) {
      collectSourceFiles({ dirPath: fullPath, results: spec.results });
    }
    return;
  }
  if (entry.isFile() && isEligibleSourceFile({ fullPath })) {
    spec.results.push(fullPath);
  }
}

function collectSourceFiles(spec: FileScanSpec): void {
  if (!fs.existsSync(spec.dirPath)) return;
  for (const entry of fs.readdirSync(spec.dirPath, { withFileTypes: true })) {
    handleDirectoryEntry(spec, entry);
  }
}

function discoverRepoSourceFiles(config: { repoRoot: string }): string[] {
  const results: string[] = [];
  for (const relRoot of SOURCE_ROOTS) {
    collectSourceFiles({ dirPath: path.join(config.repoRoot, relRoot), results });
  }
  return results.sort();
}

function isRuntimeImportClause(clause: ts.ImportClause | undefined): boolean {
  if (!clause) return true;
  if (clause.isTypeOnly) return false;
  if (clause.name) return true;
  const bindings = clause.namedBindings;
  if (!bindings) return false;
  if (ts.isNamespaceImport(bindings)) return true;
  return bindings.elements.some((el) => !el.isTypeOnly);
}

function isRuntimeExportClause(node: ts.ExportDeclaration): boolean {
  if (node.isTypeOnly) return false;
  const clause = node.exportClause;
  if (!clause || ts.isNamespaceExport(clause)) return true;
  return clause.elements.some((el) => !el.isTypeOnly);
}

function readImportSpecifier(node: ts.ImportDeclaration): string | null {
  if (!ts.isStringLiteral(node.moduleSpecifier)) return null;
  return isRuntimeImportClause(node.importClause) ? node.moduleSpecifier.text : null;
}

function readExportSpecifier(node: ts.ExportDeclaration): string | null {
  if (!node.moduleSpecifier || !ts.isStringLiteral(node.moduleSpecifier)) return null;
  return isRuntimeExportClause(node) ? node.moduleSpecifier.text : null;
}

function readRuntimeSpecifier(node: ts.Node): string | null {
  if (ts.isImportDeclaration(node)) return readImportSpecifier(node);
  if (ts.isExportDeclaration(node)) return readExportSpecifier(node);
  return null;
}

function extractRuntimeImportSpecifiers(input: SourceFileInput): string[] {
  const scriptKind = input.filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(
    input.filePath,
    input.sourceText,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );
  const specifiers: string[] = [];
  for (const statement of sourceFile.statements) {
    const spec = readRuntimeSpecifier(statement);
    if (spec) specifiers.push(spec);
  }
  return specifiers;
}

const configParseHost: ts.ParseConfigHost = {
  useCaseSensitiveFileNames: true,
  readDirectory: () => [],
  fileExists: (filePath) => fs.existsSync(filePath),
  readFile: (filePath) => (fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : undefined),
};

const moduleResolutionHost: ts.ModuleResolutionHost = {
  fileExists: (filePath) => fs.existsSync(filePath),
  readFile: (filePath) => (fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : undefined),
};

function loadCompilerOptions(spec: ConfigLoadSpec): ts.CompilerOptions {
  const loaded = ts.readConfigFile(spec.configPath, (p) => fs.readFileSync(p, 'utf8'));
  if (loaded.error || !loaded.config) {
    throw new Error(`Failed to read tsconfig: ${spec.configPath}`);
  }
  const parsed = ts.parseJsonConfigFileContent(
    loaded.config,
    configParseHost,
    path.dirname(spec.configPath),
  );
  return {
    ...parsed.options,
    moduleResolution: parsed.options.moduleResolution ?? ts.ModuleResolutionKind.Bundler,
  };
}

function loadWorkspaceCompilerOptions(config: { repoRoot: string }): WorkspaceCompilerOptions {
  return {
    root: loadCompilerOptions({ configPath: path.join(config.repoRoot, 'tsconfig.json') }),
    web: loadCompilerOptions({ configPath: path.join(config.repoRoot, 'web', 'tsconfig.json') }),
    backend: loadCompilerOptions({
      configPath: path.join(config.repoRoot, 'backend', 'tsconfig.json'),
    }),
    mobile: loadCompilerOptions({
      configPath: path.join(config.repoRoot, 'mobile', 'tsconfig.json'),
    }),
  };
}

function toRepoRelative(target: { filePath: string }): string {
  return path.relative(REPO_ROOT, target.filePath).replaceAll(path.sep, '/');
}

function selectCompilerOptions(spec: {
  fromFile: string;
  workspaceOptions: WorkspaceCompilerOptions;
}): ts.CompilerOptions {
  const rel = toRepoRelative({ filePath: spec.fromFile });
  if (rel.startsWith('mobile/')) return spec.workspaceOptions.mobile;
  if (rel.startsWith('web/')) return spec.workspaceOptions.web;
  if (rel.startsWith('backend/')) return spec.workspaceOptions.backend;
  return spec.workspaceOptions.root;
}

function canonicalizeResolvedTarget(target: { resolvedPath: string }): string {
  const normalized = path.resolve(target.resolvedPath);
  if (!normalized.startsWith(MOBILE_SHARED_PREFIX)) return normalized;
  return path.join(ROOT_SHARED_DIR, normalized.slice(MOBILE_SHARED_PREFIX.length));
}

function resolveRuntimeTarget(spec: ModuleResolveSpec): string | null {
  const options = selectCompilerOptions({
    fromFile: spec.fromFile,
    workspaceOptions: spec.workspaceOptions,
  });
  const resolved = ts.resolveModuleName(
    spec.specifier,
    spec.fromFile,
    options,
    moduleResolutionHost,
  );
  const resolvedFile = resolved.resolvedModule?.resolvedFileName;
  if (!resolvedFile) return null;
  const canonical = canonicalizeResolvedTarget({ resolvedPath: resolvedFile });
  return spec.sourceSet.has(canonical) ? canonical : null;
}

function collectFileDependencies(spec: {
  filePath: string;
  workspaceOptions: WorkspaceCompilerOptions;
  sourceSet: ReadonlySet<string>;
}): string[] {
  const sourceText = fs.readFileSync(spec.filePath, 'utf8');
  const specifiers = extractRuntimeImportSpecifiers({ filePath: spec.filePath, sourceText });
  const deps = new Set<string>();
  for (const specifier of specifiers) {
    const target = resolveRuntimeTarget({
      specifier,
      fromFile: spec.filePath,
      workspaceOptions: spec.workspaceOptions,
      sourceSet: spec.sourceSet,
    });
    if (target) deps.add(toRepoRelative({ filePath: target }));
  }
  return Array.from(deps).sort();
}

function buildDependencyGraph(config: { repoRoot: string }): Map<string, string[]> {
  const files = discoverRepoSourceFiles(config);
  const sourceSet = new Set(files);
  const workspaceOptions = loadWorkspaceCompilerOptions(config);
  const graph = new Map<string, string[]>();
  for (const filePath of files) {
    graph.set(
      toRepoRelative({ filePath }),
      collectFileDependencies({ filePath, workspaceOptions, sourceSet }),
    );
  }
  return graph;
}

function formatNormalizedCycle(rawCycle: readonly string[]): string {
  let minIndex = 0;
  for (let i = 1; i < rawCycle.length; i++) {
    if (rawCycle[i] < rawCycle[minIndex]) minIndex = i;
  }
  const rotated = [...rawCycle.slice(minIndex), ...rawCycle.slice(0, minIndex)];
  return [...rotated, rotated[0]].join(' -> ');
}

function visitEdge(input: VisitTargetInput): void {
  const { state, target } = input;
  const color = state.colors.get(target) ?? 0;
  if (color === 2) return;
  if (color === 1) {
    const startIdx = state.stackIndex.get(target);
    if (startIdx !== undefined) state.found.add(formatNormalizedCycle(state.stack.slice(startIdx)));
    return;
  }
  visitNode({ state, target });
}

function visitNode(input: VisitTargetInput): void {
  const { state, target } = input;
  state.colors.set(target, 1);
  state.stackIndex.set(target, state.stack.length);
  state.stack.push(target);

  for (const neighbor of state.graph.get(target) ?? []) {
    visitEdge({ state, target: neighbor });
  }

  state.stack.pop();
  state.stackIndex.delete(target);
  state.colors.set(target, 2);
}

function findCircularDependencies(graph: ReadonlyMap<string, readonly string[]>): string[] {
  const state: CycleSearchState = {
    graph,
    colors: new Map(),
    stack: [],
    stackIndex: new Map(),
    found: new Set(),
  };
  for (const node of graph.keys()) {
    if ((state.colors.get(node) ?? 0) === 0) visitNode({ state, target: node });
  }
  return Array.from(state.found).sort();
}

function buildGraphFromSources(sources: Readonly<Record<string, string>>): Map<string, string[]> {
  const knownFiles = new Set(Object.keys(sources));
  const graph = new Map<string, string[]>();
  for (const [filePath, sourceText] of Object.entries(sources)) {
    const deps = extractRuntimeImportSpecifiers({ filePath, sourceText })
      .map((spec) => `${spec.replace(/^\.\//, '')}.ts`)
      .filter((target) => knownFiles.has(target));
    graph.set(filePath, deps);
  }
  return graph;
}

function formatCycleFailure(cycles: readonly string[]): string | undefined {
  if (cycles.length === 0) return undefined;
  return `Found ${cycles.length} runtime circular import(s):\n${cycles.map((c) => `  - ${c}`).join('\n')}`;
}

describe('no-circular-imports helper self-tests', () => {
  it('detects a 2-node runtime import cycle', () => {
    const graph = buildGraphFromSources({
      'a.ts': 'import { b } from "./b"; export const a = b;',
      'b.ts': 'import { a } from "./a"; export const b = a;',
    });
    expect(findCircularDependencies(graph)).toEqual(['a.ts -> b.ts -> a.ts']);
  });

  it('detects a 3-node runtime import cycle', () => {
    const graph = buildGraphFromSources({
      'a.ts': 'import "./b";',
      'b.ts': 'import c from "./c"; export default c;',
      'c.ts': 'import * as a from "./a"; export default a;',
    });
    expect(findCircularDependencies(graph)).toEqual(['a.ts -> b.ts -> c.ts -> a.ts']);
  });

  it('detects an export re-export cycle', () => {
    const graph = buildGraphFromSources({
      'a.ts': 'export { fn } from "./b";',
      'b.ts': 'export { fn } from "./a";',
    });
    expect(findCircularDependencies(graph)).toEqual(['a.ts -> b.ts -> a.ts']);
  });

  it('detects a mixed type and runtime import cycle', () => {
    const graph = buildGraphFromSources({
      'a.ts': 'import { type Foo, bar } from "./b"; export const a = bar; export type T = Foo;',
      'b.ts': 'import { a } from "./a"; export type Foo = string; export const bar = a;',
    });
    expect(findCircularDependencies(graph)).toEqual(['a.ts -> b.ts -> a.ts']);
  });

  it('ignores type-only import and export cycles', () => {
    const graph = buildGraphFromSources({
      'a.ts': 'import type { B } from "./b"; export type { B } from "./b"; export type A = B;',
      'b.ts': 'import { type A } from "./a"; export type B = A;',
    });
    expect(findCircularDependencies(graph)).toEqual([]);
  });

  it('allows an acyclic diamond dependency graph', () => {
    const graph = buildGraphFromSources({
      'a.ts': 'import { b } from "./b"; import { c } from "./c"; export const a = [b, c];',
      'b.ts': 'import { d } from "./d"; export const b = d;',
      'c.ts': 'import { d } from "./d"; export const c = d;',
      'd.ts': 'export const d = 1;',
    });
    expect(findCircularDependencies(graph)).toEqual([]);
  });
});

describe('repository runtime dependency graph', () => {
  it('has no circular runtime imports across shared, backend, web/app, and mobile/src', () => {
    const graph = buildDependencyGraph({ repoRoot: REPO_ROOT });
    expect(graph.size).toBeGreaterThan(100);
    const cycles = findCircularDependencies(graph);
    expect(cycles, formatCycleFailure(cycles)).toEqual([]);
  });
});
