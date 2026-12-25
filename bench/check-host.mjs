// Checks that a host sends exactly the page that was built here, with its headers.
//   npm run build && npm run check-host -- https://live.daqifi.com/
import { readFile } from 'node:fs/promises';

const address = new URL(process.argv[2] ?? 'http://localhost:4173/');
const dist = new URL('../dist/', import.meta.url);
const read = (name) => readFile(new URL(name, dist), 'utf8');
let failed = false;
const check = (name, right, detail = '') => {
  console.log(`${right ? 'PASS' : 'FAIL'}  ${name}${right || !detail ? '' : `: ${detail}`}`);
  failed ||= !right;
};

const response = await fetch(address, { redirect: 'manual' });
check('the page answers', response.status === 200, `status ${response.status}`);
check('the address is secure', address.protocol === 'https:' || address.hostname === 'localhost');
for (const line of (await read('_headers')).split('\n').slice(1).filter((one) => one !== '')) {
  const [name, wanted] = line.trim().split(/: (.*)/);
  check(name, response.headers.get(name) === wanted, `${response.headers.get(name)}`);
}
// A host can add a script for statistics or for speed. The policy blocks it, but it does not belong here.
check('the page is the one that was built, byte for byte', await response.text() === await read('index.html'));
check('no cookie', response.headers.get('set-cookie') === null);
if (address.hostname !== 'localhost') {
  const licenses = await fetch(new URL('licenses.txt', address));
  check('the licenses are there', licenses.status === 200 && await licenses.text() === await read('licenses.txt'));
  const plain = await fetch(Object.assign(new URL(address), { protocol: 'http:' }), { redirect: 'manual' });
  check('http goes to https', plain.status >= 301 && plain.status <= 308 && plain.headers.get('location')?.startsWith('https://') === true, `status ${plain.status}`);
}
process.exitCode = failed ? 1 : 0;
