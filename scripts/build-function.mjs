// Bundle della Neon Function "api": esbuild ESM -> index.mjs -> zip in /tmp.

// pronto per il deploy tramite il connettore Neon (deploy_function).
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const outDir = '/tmp/cral-cinema-function';
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: ['functions/api/index.ts'],
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  outfile: `${outDir}/index.mjs`,
  // pg carica moduli nativi opzionali: restano esterni, il runtime li ignora.
});

execFileSync('python3', [
  '-c',
  `import zipfile; z=zipfile.ZipFile('/tmp/cral-cinema-api.zip','w',zipfile.ZIP_DEFLATED); z.write('${outDir}/index.mjs','index.mjs'); z.close()`,
]);
const size = fs.statSync('/tmp/cral-cinema-api.zip').size;
console.log(`zip pronto: /tmp/cral-cinema-api.zip (${(size / 1024).toFixed(0)} KB)`);
