// Write the firmware renders' hashes into app/test_cz.cjs and app/test_cas.cjs (their GOLDEN), from a goldens.json
// made by rendering the tests' scripts with the firmwares' own C hosts (fm1-cz tests/cz_host.c, CAS I/O TONE
// tests/cas_host.c), as { cz: { "TONE SCRIPT": { sha } }, cas: { ... } }.
//   node tools/fw_goldens.cjs goldens.json
const fs = require('fs'), path = require('path');
const g = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
for (const [file, key] of [['test_cz.cjs', 'cz'], ['test_cas.cjs', 'cas']]) {
  const p = path.join(__dirname, '..', 'app', file), s = fs.readFileSync(p, 'utf8');
  const body = '{\n' + Object.entries(g[key]).map(([k, v]) => `  '${k}': '${v.sha}',`).join('\n') + '\n}';
  fs.writeFileSync(p, s.replace(/\/\*GOLDEN\*\/\{[^}]*\}/, '/*GOLDEN*/' + body));
  console.log('wrote', p);
}
