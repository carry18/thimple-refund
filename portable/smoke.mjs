import {tool} from './bridge.mjs';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const file=process.argv[2];
assert.match(tool('pdftotext',['-layout',file,'-']),/1234567890/);
assert.match(tool('pdftotext',['-layout','-','-'],{input:readFileSync(file)}),/1234567890/);
tool('pdftoppm',['-png',file,file]);
const text=tool('tesseract',['stdin','stdout','--psm','6'],{input:readFileSync(file+'-1.png')});
assert.match(text.replace(/\s/g,''),/1234567890/);
