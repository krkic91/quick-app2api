import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXTENSIONS = ['pi', 'opencode', 'openclaw', 'mcp', 'cli'];

for (const name of EXTENSIONS) {
  const dir = path.join(root, 'extensions', name);
  const metaPath = path.join(dir, 'package-meta.json');
  const meta = JSON.parse(await fs.readFile(metaPath, 'utf8'));
  if (meta.type !== 'module') throw new Error(`${name}: expected type=module`);
  if (Object.keys(meta.dependencies ?? {}).length !== 0) {
    throw new Error(`${name}: expected zero runtime dependencies`);
  }
  const entryPath = path.resolve(dir, meta.main);
  await fs.access(entryPath);
  console.log(`[ok] extension ${name} (${meta.name}@${meta.version}) -> ${meta.main}`);
}
