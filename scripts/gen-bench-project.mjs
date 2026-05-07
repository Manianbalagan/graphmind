#!/usr/bin/env node
/**
 * Generates a synthetic TypeScript project for GraphMind benchmarking.
 * Usage: node scripts/gen-bench-project.mjs [--files N]
 */
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'fs';
import { join } from 'path';

const fileCount = parseInt(process.argv[process.argv.indexOf('--files') + 1] ?? '200');
const outDir = join(process.cwd(), 'bench-project', 'src');

if (existsSync(outDir)) {
  rmSync(outDir, { recursive: true, force: true });
}
mkdirSync(outDir, { recursive: true });

// Create a realistic module dependency graph (not fully random — layered)
const layers = [
  { name: 'utils',    count: Math.floor(fileCount * 0.15) },
  { name: 'models',   count: Math.floor(fileCount * 0.20) },
  { name: 'services', count: Math.floor(fileCount * 0.25) },
  { name: 'handlers', count: Math.floor(fileCount * 0.20) },
  { name: 'routes',   count: Math.floor(fileCount * 0.12) },
  { name: 'cli',      count: Math.floor(fileCount * 0.08) },
];

let idx = 0;
const allFiles = [];

for (const layer of layers) {
  mkdirSync(join(outDir, layer.name), { recursive: true });
  for (let i = 0; i < layer.count; i++) {
    allFiles.push({ layer: layer.name, i, idx: idx++ });
  }
}

for (const { layer, i, idx: fileIdx } of allFiles) {
  // Each file imports 1-4 files from earlier layers
  const prevLayerFiles = allFiles.filter(f => f.idx < fileIdx).slice(-20);
  const importCount = Math.min(Math.floor(Math.random() * 4) + 1, prevLayerFiles.length);
  const chosen = prevLayerFiles
    .sort(() => Math.random() - 0.5)
    .slice(0, importCount);

  const importLines = chosen.map(f =>
    `import { ${f.layer}Fn${f.i}, ${capitalise(f.layer)}Model${f.i} } from '../${f.layer}/module-${f.i}.js';`
  ).join('\n');

  const className = `${capitalise(layer)}Service${i}`;
  const interfaceName = `${capitalise(layer)}Model${i}`;

  const content = `${importLines ? importLines + '\n\n' : ''}/** Auto-generated module: ${layer}/module-${i} */

export interface ${interfaceName} {
  id: number;
  name: string;
  active: boolean;
  metadata: Record<string, unknown>;
}

export class ${className} {
  private items: ${interfaceName}[] = [];

  constructor(private readonly config: { maxItems: number; timeout: number }) {}

  async getById(id: number): Promise<${interfaceName} | null> {
    return this.items.find(item => item.id === id) ?? null;
  }

  async save(item: ${interfaceName}): Promise<${interfaceName}> {
    const existing = this.items.findIndex(i => i.id === item.id);
    if (existing >= 0) {
      this.items[existing] = item;
    } else {
      if (this.items.length >= this.config.maxItems) {
        throw new Error(\`Max items (\${this.config.maxItems}) reached in ${className}\`);
      }
      this.items.push(item);
    }
    return item;
  }

  async delete(id: number): Promise<boolean> {
    const before = this.items.length;
    this.items = this.items.filter(i => i.id !== id);
    return this.items.length < before;
  }

  list(): ${interfaceName}[] {
    return [...this.items];
  }
}

export function ${layer}Fn${i}(x: number): number {
  return x * ${i + 1} + ${i};
}

export const ${layer}Config${i} = {
  version: '${i}.0.0',
  enabled: ${i % 2 === 0},
  weight: ${(i * 0.1).toFixed(2)},
} as const;
`;

  writeFileSync(join(outDir, layer, `module-${i}.ts`), content);
}

// Create a root index that exports everything
const indexContent = layers.map(l =>
  Array.from({ length: l.count }, (_, i) =>
    `export * from './${l.name}/module-${i}.js';`
  ).join('\n')
).join('\n\n');

writeFileSync(join(outDir, '..', 'index.ts'), `// Auto-generated barrel export\n${indexContent}\n`);

console.log(`✓ Generated ${allFiles.length} TypeScript files in bench-project/src/`);
console.log(`  Layers: ${layers.map(l => `${l.name}(${l.count})`).join(', ')}`);
console.log(`  Root:   bench-project/index.ts`);

function capitalise(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
