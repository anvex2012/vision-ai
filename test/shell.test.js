// Created by anvex2012
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeCommand, redact } from '../core/shell.js';

const del = (c, cwd = '/w') => analyzeCommand(c, cwd).deletes.map((d) => d.path);

test('rm: percorsi, virgolette, opzioni e cd', () => {
  assert.deepEqual(del('rm -rf dist "my file.txt"'), ['/w/dist', '/w/my file.txt']);
  assert.deepEqual(del('cd sub && rm a.txt; rm /tmp/x'), ['/w/sub/a.txt', '/tmp/x']);
  assert.deepEqual(del('sudo rm -f -- -strano'), ['/w/-strano']);
  assert.deepEqual(del('FOO=1 /bin/rm x 2>/dev/null'), ['/w/x']);
});
test('non segnala rm quando è solo testo', () => {
  for (const c of ['echo "rm -rf /"', 'grep -n "rm -rf" a.sh', 'npm run build', 'ls # rm x', "cat <<'E'\nrm -rf x\nE"])
    assert.deepEqual(del(c), [], c);
});
test('cancellazioni indirette', () => {
  assert.equal(del('find . -name "*.log" -delete').length, 1);
  assert.equal(del('find logs -exec rm {} \\;').length, 1);
  assert.equal(del('ls | xargs rm -f').length, 1);
  assert.deepEqual(del('bash -lc "rm a"'), ['/w/a']);
  assert.deepEqual(del('echo $(rm b)'), ['/w/b']);
  assert.deepEqual(del('if true; then rm c; fi'), ['/w/c']);
  assert.equal(del("python3 - <<'E'\nimport os\nos.remove('x')\nE").length, 1);
  assert.equal(del('node -e "fs.unlinkSync(1)"').length, 1);
  assert.deepEqual(del("bash <<'E'\nrm d\nE"), ['/w/d']);
});
test('git: rimozioni e modifiche scartate', () => {
  assert.deepEqual(del('git rm a.js'), ['/w/a.js']);
  assert.equal(analyzeCommand('git -C repo reset --hard', '/w').deletes[0].path, '/w/repo');
  assert.equal(del('git clean -fd').length, 1);
  assert.equal(del('git clean -n').length, 0);
  assert.equal(del('git status').length, 0);
});
test('script eseguiti', () => {
  const s = (c) => analyzeCommand(c, '/w').scripts.map((x) => x.target);
  assert.deepEqual(s('python3 -I tools/a.py --x'), ['/w/tools/a.py']);
  assert.deepEqual(s('./run.sh && npm run build'), ['/w/run.sh', 'npm run build']);
  assert.deepEqual(s('node -e "1"'), ['codice inline']);
  assert.deepEqual(s('node --version'), []);
});
test('letture e scritture', () => {
  const a = analyzeCommand("sed -n 's/a/b/p' src/x.js > out/y.txt; cat ~/.zshrc", '/w', '/h');
  assert.deepEqual(a.reads, ['/w/src/x.js', '/h/.zshrc']);
  assert.deepEqual(a.writes, ['/w/out/y.txt']);
});
test('sed -i: il pattern non è un file', () => {
  const w = (c) => analyzeCommand(c, '/w').writes;
  assert.deepEqual(w("sed -i '' '/^x$/d' a.txt"), ['/w/a.txt']);
  assert.deepEqual(w("sed -i '' -e '/^x$/d' a.txt"), ['/w/a.txt']);
});
test('oscura i segreti', () => {
  const r = redact('API_KEY=abcdef123456 curl -H "Authorization: Bearer abcdefghijklmnop" sk-ant-abcdefghijklmnopqrst');
  assert.ok(!/abcdef/.test(r), r);
});
test('variabili definite nel comando', () => {
  assert.deepEqual(del('S=/tmp/z; rm -rf "$S/a" ${S}/b'), ['/tmp/z/a', '/tmp/z/b']);
  assert.deepEqual(del('cd $X && rm a'), ['$X/a']);
});
