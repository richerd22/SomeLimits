import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const directory = new URL('./', import.meta.url);
const fixtures = readdirSync(directory).filter(file => file.endsWith('-regression.mjs')).sort();
for (const file of [...fixtures, 'browser-smoke.mjs']) {
  console.log('\n== ' + file + ' ==');
  const result = spawnSync(process.execPath, [fileURLToPath(new URL(file, directory))], {stdio: 'inherit'});
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
