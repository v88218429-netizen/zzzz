const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{test}=require('node:test');
const c=fs.readFileSync(path.join(__dirname,'SELLMONITOR_GITHUB_WORKER.gs'),'utf8');
const a=c.indexOf('function sellmonitorGithubAirLightTrafficAppend_'),b=c.indexOf('function sellmonitorGithubWriteWbTrafficLiteTables_',a);
assert.ok(a>=0&&b>a);const fn=new Function('SpreadsheetApp',c.slice(a,b)+'\nreturn sellmonitorGithubAirLightTrafficAppend_;')({flush(){}});
const hdr=Array.from({length:17},(_,i)=>'h'+i),headers=hdr.concat(['Состояние дня']),day=x=>String(x).slice(0,10),target='1-j79hqo5cKfz72SVqWzgFTV4eJeaNH2W5RsPr1P4rNg',book={getId:()=>target};
function mock(rows,max=8){const mem=rows.map(r=>r.slice());return {mem,getLastRow:()=>mem.length,getMaxRows:()=>max,getRange(r,c,h,w){return{getDisplayValues(){return mem.slice(r-1,r-1+h).map(x=>x.slice(c-1,c-1+w).map(String))},getValues(){return mem.slice(r-1,r-1+h).map(x=>x.slice(c-1,c-1+w))},setValues(v){for(let i=0;i<h;i++){let p=mem[r-1+i]??[];for(let j=0;j<w;j++)p[c-1+j]=v[i][j];mem[r-1+i]=p}}}}}}
const row=(d,n)=>[d,...Array(16).fill(n)];
test('new AIR date appends without overwriting existing history',()=>{let m=mock([headers,row('2026-12-22',9).concat('old')]);let z=fn(book,m,hdr,[row('2026-12-22',0),row('2026-12-23',8)],day);assert.equal(z.inserted,1);assert.equal(m.mem[1][1],9);assert.equal(m.mem[2][1],8);assert.match(m.mem[2][17],/^Предварительно/)});
test('replay is idempotent',()=>{let m=mock([headers,row('2026-12-22',9).concat('old')]);fn(book,m,hdr,[row('2026-12-23',8)],day);assert.equal(fn(book,m,hdr,[row('2026-12-23',8)],day).inserted,0);assert.equal(m.mem.length,3)});
test('rejects wrong book',()=>assert.throws(()=>fn({getId:()=>'old'},mock([headers]),hdr,[row('2026-12-23',8)],day),/DESTINATION/));
test('rejects wrong header',()=>assert.throws(()=>fn(book,mock([['bad']]),hdr,[row('2026-12-23',8)],day),/HEADER/));
test('rejects duplicates',()=>assert.throws(()=>fn(book,mock([headers,row('2026-12-22',1),row('2026-12-22',2)]),hdr,[row('2026-12-23',8)],day),/DUPLICATE/));
test('reserved rows gate',()=>assert.throws(()=>fn(book,mock([headers],1),hdr,[row('2026-12-23',8)],day),/ROWS_EXHAUSTED/));
test('legacy RNP id is absent and old matrix fenced',()=>{assert.equal(c.includes('1fc6fYdNojj02T597-T0pyCjpiWmhvAr45r1_jiyabIk'),false);assert.match(c,/AIR_LEGACY_MATRIX_FROZEN_USE_LIGHT_PUBLISHER/);});
