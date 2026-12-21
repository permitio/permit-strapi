import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const directory = mkdtempSync(resolve('.verify-'));
const packageName = '@permitio/permit-strapi';

try {
  const archive = process.argv[2] ? resolve(process.argv[2]) : join(directory, 'plugin.tgz');
  if (!process.argv[2]) {
    execFileSync('pnpm', ['pack', '--ignore-scripts', '--out', archive]);
  }
  const entries = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' }).trim().split('\n');
  const root = join(directory, 'node_modules', packageName);
  for (const entry of entries) {
    assert.match(entry, /^package\/(?:README\.md|LICENSE(?:\.md)?|package\.json|dist\/[\w./-]+)$/u);
    assert.ok(!entry.split('/').includes('..'), 'Unexpected package path');
    if (entry.endsWith('/')) continue;
    const dest = join(root, entry.slice('package/'.length));
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, execFileSync('tar', ['-xOzf', archive, entry]));
  }
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.equal(manifest.name, packageName);
  assert.equal(manifest.strapi.name, 'permit-strapi');
  assert.equal(manifest.strapi.kind, 'plugin');

  for (const target of ['admin', 'server']) {
    const name = `${packageName}/strapi-${target}`;
    const methods = target === 'admin' ? ['register', 'registerTrads'] : ['register', 'bootstrap'];
    const checks = methods.map((method) => `plugin.${method}.bind(plugin);`).join('\n');
    const esm = `import plugin from "${name}";\n${checks}`;
    const cjs = `const plugin = require("${name}");\n${checks}`;
    const options = { cwd: directory, stdio: 'inherit' };
    execFileSync(process.execPath, ['--input-type=module', '--eval', esm], options);
    execFileSync(process.execPath, ['--input-type=commonjs', '--eval', cjs], options);
    writeFileSync(join(directory, `${target}.mts`), esm);
    writeFileSync(join(directory, `${target}.cts`), cjs.replace('const plugin', 'import plugin'));
  }
  writeFileSync(
    join(directory, 'tsconfig.json'),
    JSON.stringify({
      extends: resolve('tsconfig.json'),
      include: ['*.mts', '*.cts'],
      compilerOptions: { module: 'NodeNext', moduleResolution: 'NodeNext', paths: {} },
    }),
  );
  execFileSync(resolve('node_modules/.bin/tsc'), ['--noEmit', '-p', directory], {
    stdio: 'inherit',
  });
  process.stdout.write(
    'Verified ESM, CommonJS and type declarations for both packaged entry points.\n',
  );
} finally {
  rmSync(directory, { recursive: true });
}
