import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as core from '../src/lib/spcCore.js';
import { isViewer } from '../src/lib/ncrRoles.js';
import {createHash} from 'node:crypto';
const source=p=>readFileSync(new URL(`../${p}`,import.meta.url),'utf8');
function stats(api,fetch=()=>{throw new Error('network forbidden in offline tests');}) {
    const code=source('src/lib/inboundStats.js').replace(/^import .*;$/m,'').replace('export default','const defaultExports =').replaceAll('export ','');
    return new Function('api','LOCAL_API_URL','supabase','fetch',`${code}\nreturn {summarize,monthly,bySupplier,ppm,filterByPeriod,rangeFilter,loadInspections,loadMeasurements,clearInboundStatsCache,runSheetSync,bucketBy,recentRows};`)(api,'http://offline.invalid',{auth:{getSession:async()=>({data:{session:{access_token:'offline-fixture'}}})}},fetch);
}
const rows=[{id:'a',date:'2026-01-01',supplier:'S1',totalQuantity:100,inspectionQuantity:5,defectQuantity:2,result:'불합격',inspectionReportNo:'RI-260101-1'},
    {id:'b',date:'2026-02-01',supplier:'S2',totalQuantity:100,inspectionQuantity:10,defectQuantity:0,result:'합격',inspectionReportNo:'RI-260201-1'}];
test('inbound exact denominator/quantity/count/month/provider aggregates + null zero denominator',()=>{
    const s=stats({});const a=s.summarize(rows);assert.equal(a.count,2);assert.equal(a.inQty,200);assert.equal(a.inspQty,15);assert.equal(a.ngCount,1);assert.equal(a.ngQty,2);assert.equal(a.defectRate,1);assert.equal(a.ppm,10000);
    assert.equal(s.summarize([]).defectRate,null);assert.equal(s.ppm(1,0),null);
    assert.equal(s.monthly(rows).length,2);assert.equal(s.bySupplier(rows).length,2);
    assert.equal(s.rangeFilter(rows,{start:'2026-01-01',end:'2026-01-31'}).length,1);
    assert.equal(s.filterByPeriod(rows,'month',new Date(2026,0,15)).length,1);
});
test('inbound loader is cached per table; failure not cached; >20k truncation never presented as ALL',async()=>{
    let calls=0;let mode='ok';const s=stats({fetch:async()=>{calls++;if(mode==='error')throw new Error('offline failure');return {ok:true,truncated:mode==='truncated',json:async()=>rows};}});
    await Promise.all([s.loadInspections(),s.loadInspections()]);assert.equal(calls,1);await s.loadInspections();assert.equal(calls,1);
    mode='error';s.clearInboundStatsCache();await assert.rejects(s.loadInspections());mode='ok';assert.equal((await s.loadInspections()).length,2);assert.equal(calls,3);
    mode='truncated';s.clearInboundStatsCache();await assert.rejects(s.loadMeasurements(),/20,000행 조회 상한/);
});
function spcFixture() {
    const code=source('src/lib/inboundSpc.js').replace(/^import .*;$/gm,'').replace('export default','const defaultExports =').replaceAll('export ','');
    const keys=['buildD','normPct','pyRound','pyMean','pyStdev','grade'];
    return new Function(...keys,'loadInspections','loadMeasurements','ymd',`${code}\nreturn {buildRows,riYmd,rowsInRange,measurementLedgerLookup};`)(...keys.map(k=>core[k]),()=>{},()=>{},v=>v);
}
test('SPC known bad/missing/nonnumeric rows do not turn missing into numeric zero',()=>{
    const spc=spcFixture();
    const base={ri_no:'RI-260101-1',part_no:'P',item_name:'Synthetic',inspect_point:'x',kind:'수치',nominal:10,tol_upper:1,tol_lower:-1,x1:'0',x2:'10',x3:'',x4:'n/a',x5:null,source_row:1};
    const m=[base,{...base,source_row:2,nominal:''},{...base,source_row:3,kind:'문자'},{...base,source_row:4,missing_since:'2020-01-01',missing_seen:20},{...base,source_row:5,missing_confirmed_at:'2026-01-02'},{...base,source_row:6,review_reason:'정정 확인 대상'}];
    const {rows:actual,stat}=spc.buildRows(m,rows);assert.equal(actual.length,3);assert.deepEqual(actual[0].xs,[0,10]);assert.equal(actual[0].usl,11);assert.equal(actual[0].lsl,9);assert.equal(stat.dropMissing,1);
});

test('measurements keep original facts and require a unique RI + part match, not the last vendor or earliest date',()=>{
    const f=spcFixture();
    const ledger=[
        {inspectionReportNo:'RI-260701-1',item_code:'P1',supplier:'A',date:'2026-07-01'},
        {inspectionReportNo:'RI-260701-1',item_code:'P1',supplier:'B',date:'2026-07-02'},
        {inspectionReportNo:'RI-260701-1',item_code:'P2',supplier:'C',date:'2026-07-03'}
    ];
    const measurements=['P1','P2',null,'P3'].map((part_no,i)=>({ri_no:'RI-260701-1',seq:i+1,
        part_no,source_row:i+2,item_name:'raw',inspect_point:'X',kind:'수치',nominal:1,tol_lower:0,tol_upper:1,
        x1:'1.20',judgment:'OK',note:'original'}));
    const snapshot=structuredClone(measurements);
    const {rows,stat}=f.buildRows(measurements,ledger);
    assert.equal(stat.unlinked,3);
    assert.deepEqual(rows.map(r=>r.vendor),['(대장미연결)','C','(대장미연결)','(대장미연결)']);
    assert.deepEqual(f.rowsInRange(rows,new Map([['RI-260701-1','2026-07-01']]),
        {start:'2026-07-03',end:'2026-07-03'}).rows.map(r=>r.vendor),['C']);
    assert.deepEqual(measurements,snapshot);
});

test('manual sync unit path: explicit token POST, confirmed failure propagates (network stub only)',async()=>{
    let calls=0;const s=stats({},async(url,opts)=>{calls++;assert.equal(url,'/api/sync-sheets');assert.equal(opts.method,'POST');assert.equal(opts.headers.Authorization,'Bearer offline-fixture');return {ok:false,status:401};});
    await assert.rejects(s.runSheetSync({timeoutMs:1000}));assert.equal(calls,1);
});
test('selected routes only and sync mock fallback absent; only ten-minute inbound cron',()=>{
    const d=source('src/components/Dashboard.jsx');for(const name of ['inbound_overview','inbound_suppliers','inbound_items','inbound_records'])assert.match(d,new RegExp(`case '${name}'`));
    assert.match(d,/case 'inbound_status': return <InboundItems initialTab="ncr"/);assert.doesNotMatch(d,/qms_test_account/);
    assert.doesNotMatch(source('api/sync-sheets.js'),/MOCK_CSV|가상 Mock/);
    assert.deepEqual(JSON.parse(source('vercel.json')).crons,[{path:'/api/sync-sheets',schedule:'*/10 22-23 * * 0-4'},{path:'/api/sync-sheets',schedule:'*/10 0-8 * * 1-5'},{path:'/api/sync-sheets',schedule:'0 9 * * 1-5'}]);
});
const ledgerUrl='https://docs.google.com/spreadsheets/d/offline-old/export?gid=0&format=csv';
const rawRow=(date='2026-07-13')=>({'업체명':'동일업체접두길게-가상','제품명':'Synthetic','입고일':date,'입고':'100','검사(함수)':'5','부적합':'0','인수검사 보고서 번호':`RI-${date.replaceAll('-','').slice(2)}-1`});
const csv=row=>Object.keys(row).join(',')+'\n'+Object.values(row).join(',');
function syncFixture({main=false,measurementMissing=false,existing=[],role=null}={}) {
    const calls={fetch:0,auth:0,businessWrites:0,monitorWrites:0};
    const client={auth:{getUser:async()=>{calls.auth++;return {data:{user:{id:'offline-actor'}},error:null};}},from:table=>{
        const q={verb:'select',start:0,end:999,select(){return this;},order(){return this;},eq(){return this;},limit(){return this;},range(a,b){this.start=a;this.end=b;return this;},insert(){this.verb='insert';return this;},update(){this.verb='update';return this;},upsert(){this.verb='upsert';return this;},single(){return this.run(true);},maybeSingle(){return this.run(true);},then(resolve,reject){return this.run().then(resolve,reject);},async run(single){
            if(this.verb!=='select'){if(table==='sync_logs')calls.monitorWrites++;else{calls.businessWrites++;throw new Error('business writes forbidden in bad-source fixtures');}}
            return {data:single?(table==='users'?(role?{role}:null):{id:'offline-log'}):table==='inspections'?existing.slice(this.start,this.end+1):[],error:null};
        }};return q;
    }};
    const env={VITE_SUPABASE_URL:main?'https://zuahpjdsypovxdplxryw.supabase.co':'https://offline.invalid',VITE_SUPABASE_ANON_KEY:'public-placeholder',SUPABASE_SERVICE_ROLE_KEY:'synthetic-noncredential',GOOGLE_SHEETS_CSV_URL:ledgerUrl};
    const fetch=async url=>{calls.fetch++;return String(url).includes('gid=40080222')
        ? {ok:!measurementMissing,status:measurementMissing?400:200,text:async()=>',품번,제품명,검사포인트,측정유형,기준치수,공차상,공차하,X1\nRI-260714-1,P,Synthetic,point,수치,10,1,-1,10'}
        : {ok:true,status:200,text:async()=>csv(rawRow('2026-07-14'))};};
    const code=source('api/sync-sheets.js').replace(/^import .*;$/gm,'').replace('export default','').replaceAll('export ','');
    const mod=new Function('dotenv','fetch','createClient','createHash','process','isViewer',`${code}\nreturn {handler,buildLedgerRecord,planLedgerSync,prepareMeasurementSnapshot,parseCSV,splitLedgerRows,buildMeasurementRecords,ledgerLookup,holdLedgerRows};`)({config(){}},fetch,()=>client,createHash,{env},isViewer);
    return {...mod,env,calls,async request(){const res={statusCode:200,setHeader(){},status(n){this.statusCode=n;return this;},json(v){this.body=v;return this;}};await mod.handler({method:'POST',headers:{authorization:'Bearer offline-fixture'}},res);return res;}};
}
test('MAIN unconditional source HOLD executes before any Auth/Sheets/DB write',async()=>{
    const f=syncFixture({main:true});assert.equal((await f.request()).statusCode,503);assert.deepEqual(f.calls,{fetch:0,auth:0,businessWrites:0,monitorWrites:0});
});
test('missing measurement tab(400) executes before ledger/cache/business writes',async()=>{
    const f=syncFixture({measurementMissing:true});assert.ok((await f.request()).statusCode>=400);assert.equal(f.calls.businessWrites,0);assert.equal(f.calls.fetch,2);
});
test('legacy source collision / unapproved corrections execute before ledger/cache writes',async()=>{
    const factory=syncFixture();const before=factory.buildLedgerRecord(rawRow(),0);const after=factory.buildLedgerRecord(rawRow('2026-07-14'),0);
    assert.equal(before.id,after.id);assert.throws(()=>factory.planLedgerSync([after],[before],ledgerUrl),/HOLD/);
    const f=syncFixture({existing:[before]});assert.ok((await f.request()).statusCode>=400);assert.equal(f.calls.businessWrites,0);
    assert.throws(()=>factory.planLedgerSync([{...before,inspectionQuantity:7}],[before],ledgerUrl),/HOLD/);
});
test('local source-namespace candidate preserves legacy IDs, full hash separates sources, repeat adds zero',()=>{
    const f=syncFixture();const old=f.buildLedgerRecord(rawRow(),0);assert.equal(f.planLedgerSync([old],[old],ledgerUrl)[0].id,old.id);
    const incoming=f.buildLedgerRecord(rawRow('2026-07-14'),0);const newUrl=ledgerUrl.replace('offline-old','offline-new');
    const planned=f.planLedgerSync([incoming],[old],newUrl,'source');assert.notEqual(planned[0].id,old.id);assert.match(planned[0].id,/^sheet_[a-f0-9]{64}$/);
    const db=new Map([[old.id,old],...planned.map(r=>[r.id,r])]);for(const r of f.planLedgerSync([incoming],[...db.values()],newUrl,'source'))db.set(r.id,r);assert.equal(db.size,2);assert.deepEqual(db.get(old.id),old);
    assert.notEqual(f.planLedgerSync([incoming],[],ledgerUrl,'source')[0].id,planned[0].id);
    // Current-source corrections keep their identity; an old row's changed key or part is held row by row, never written.
    const corrected=f.planLedgerSync([{...incoming,inspectionQuantity:7}],[...db.values()],newUrl,'source');
    assert.equal(corrected[0].id,planned[0].id);assert.equal(corrected[0].inspectionQuantity,7);
    for (const next of [{...incoming,item_code:'another-part'},{...incoming,date:'2026-07-15'}]) {
        const p=f.holdLedgerRows(f.planLedgerSync([next],[...db.values()],newUrl,'source'),[...db.values()],[],[]);
        assert.equal(p.length,0);assert.deepEqual(p.removed,[]);assert.ok(p.held.some(h=>/7일 지난 줄/.test(h.why)));
    }
});


const sourceHeader = [
    '', '제품명', '입고일', '업체명', '입고수량', '검사수량', '부적합수량', '인수검사 보고서 번호',
    'I', 'J', '업태', '업태', '도면 표기 (자동)', '검사자', '검사자', '부적합 유형', '도면 표기 (자동)'
];
const inbound = (seq, mark, qty, date='2026-11-03', defect='') =>
    ['P', 'Synthetic', date, 'Supplier', qty, '2', defect ? '1' : '0', '-', '', '', '', '', mark, 'A', seq, defect, 'ignored'];
const ledgerCSV = (items, heads=sourceHeader) => [heads, ...items].map(r=>r.join(',')).join('\n');
const held=p=>[...p.bad.values()];   // 이번 판에서 뺄 줄의 이유(줄 id 하나에 하나)
const f0=(plan,db)=>syncFixture().holdLedgerRows(plan,db,[],[]);
const other=(ri,n,qty,date)=>{const x=inbound(String(n),'D'+n,qty,date);x[0]='P-other';x[1]='Other';x[3]='C';x[7]=ri;return x;};   // 문제 줄과 닮은 데가 없는 새 입고
function originalPlan(items, existing=[], heads=sourceHeader, today) {
    const f = syncFixture();
    const {ready,pending,undated} = f.splitLedgerRows(f.parseCSV(ledgerCSV(items, heads), true), true);
    const records = ready.map(({row,index})=>f.buildLedgerRecord(row,index));
    return {planned:f.planLedgerSync(records,existing,ledgerUrl,'source',{},undated.map(({row,index})=>f.buildLedgerRecord(row,index)),today),pending};
}


test('a dash in the defect quantity means pending, not a zero or a pass; corrections retain the receipt',()=>{
    const dash=inbound('7','D',100);
    dash[6]='-';
    const {planned}=originalPlan([dash]);
    assert.equal(planned[0].defectQuantity,null);
    assert.equal(planned[0].result,'판정 보류');
    const corrected=originalPlan([inbound('7','D',100)],planned).planned[0];
    assert.equal(corrected.id,planned[0].id);
    assert.equal(corrected.result,'합격');assert.equal(corrected.defectQuantity,0);
    const all=[...rows,planned[0]];
    const {summarize,bucketBy,recentRows}=stats({});
    const s=summarize(all);
    assert.equal(s.count,3); assert.equal(s.pendingCount,1);
    assert.equal(s.passCount,1);assert.equal(s.ngCount,1);
    assert.equal(bucketBy(all,'year')[0].passCount,1);
    assert.equal(recentRows(planned)[0].ngQty,null);
});

test('pending defects never carry a pass classification or propagate a pending label after correction',()=>{
    const dash=inbound('7','D',100,'2026-11-03','외관');dash[6]='-';
    const f=syncFixture();
    const raw=f.parseCSV(ledgerCSV([dash]),true)[0];
    const pending=f.buildLedgerRecord(raw,0,{'외관':'합격'});
    assert.doesNotMatch(pending.defectType,/\[합격\]/);
    const initial=originalPlan([dash]).planned;
    assert.equal(initial[0].result,'판정 보류');assert.match(initial[0].defectType,/외관/);
    const corrected=originalPlan([inbound('7','D',100,'2026-11-03','외관')],initial).planned;
    assert.equal(corrected[0].result,'불합격');
    assert.equal(corrected[0].defectType,'[외관부적합] 외관');
    const heldAgain=originalPlan([dash],corrected).planned[0];
    assert.equal(heldAgain.result,'판정 보류');assert.doesNotMatch(heldAgain.defectType,/\[합격\]/);
});

test('pending to resolved must not silently reuse a conflicting category for the same term',()=>{
    const a=inbound('1','A',1,'2026-11-03','외관');
    const b=inbound('2','B',1,'2026-11-03','외관');
    const c=inbound('3','C',1,'2026-11-03','외관');
    const dash=[...a];dash[6]='-';
    const existing=originalPlan([dash,b,c]).planned;
    existing[1].defectType='[기타] 외관';
    existing[2].defectType='[외관부적합] 외관';
    assert.throws(()=>originalPlan([a,b,c],existing),/HOLD/);
});

test('source identity uses O + M positions independently despite duplicate headers, never quantity or row order',()=>{
    const pair = [inbound('5','_05',9),inbound('6','_06',3)];
    const {planned} = originalPlan(pair);
    assert.deepEqual(planned.map(r=>r.totalQuantity),[9,3]);
    assert.notEqual(planned[0].id,planned[1].id);
    const reversed = originalPlan([pair[1],inbound('5','_05',10)],planned).planned;
    assert.deepEqual(reversed.map(r=>r.id),[planned[1].id,planned[0].id]);
    assert.equal(reversed[1].totalQuantity,10);
    for (const row of [inbound('5','_06',9),inbound('6','_05',9)]) {
        assert.notEqual(originalPlan([row]).planned[0].id,planned[0].id);
    }
    const oldHeaders = [...sourceHeader]; oldHeaders[14] = '도면순번 ⌨️';
    assert.deepEqual(originalPlan(pair,planned,oldHeaders).planned,planned);
    const db=[planned[0],planned[1]], twice=f0(originalPlan([pair[0],inbound('5','_05',3),pair[1]],planned).planned,db);   // 똑같은 열쇠 두 줄은 둘 다 빼고 옛 값 유지
    assert.deepEqual(twice.removed,[]);assert.ok(!twice.some(r=>r.id===planned[0].id));assert.ok(twice.held.some(h=>h.why==='구분 안 되는 같은 줄'));
    assert.deepEqual(held(originalPlan([pair[0]],planned).planned),['7일 지난 줄의 삭제·정정']);
    assert.throws(()=>originalPlan(pair,[],sourceHeader.slice(0,12)),/HOLD/);
});

test('skip and report missing dates wherever they occur; invalid nonempty dates and missing required fields wait row by row',()=>{
    const f=syncFixture();
    const a=inbound('1','_01',1);
    const b=inbound('2','_02',2,'');
    const {ready,pending}=f.splitLedgerRows(f.parseCSV(ledgerCSV([b,a,b]),true),true);
    assert.deepEqual(ready.map(v=>v.index),[1]);
    assert.deepEqual(pending.map(v=>v.source_row),[2,4]);
    assert.ok(!JSON.stringify(pending).includes('fingerprint'));
    for (const [i,x] of [[2,'2026-02-30'],[2,'oops'],[3,''],[1,'']]) {
        const bad=[...a];bad[i]=x;const r=originalPlan([bad,a]);
        assert.equal(r.planned.length,1);assert.deepEqual(r.pending,[{source_row:2,reason:'입고일·업체·품명 미완성 또는 형식 오류'}]);
    }
});

// Full handler + deterministic running-UNIQUE adapter. Not actual DB concurrency.
function concurrentSyncFixture({delayLedgerFinalize=false,measurementError=null,measurementMissing=false,ledgerError=null,main=false,ledger=null,emptyMeasurements=false,delayMeasurementWrite=false,throwAt=null,breakMarks=false}={}) {
    const db={sync_logs:[],inspections:[],inspection_measurements:[],defect_category_map:[],users:[]};   // users = 보기 전용 확인(역할 없음 → 통과)
    const state={value:'10',reverse:false,measurementReads:0,lockedReads:0,ledgerReads:0,mapOps:[]};let nlog=0,nmeasurement=0;
    let resume,signalDelayed;const gate=new Promise(r=>{resume=r;});const delayed=new Promise(r=>{signalDelayed=r;});
    const client={auth:{getUser:async()=>({data:{user:{id:'offline-actor'}}})},from:table=>{
        const q={filters:[],verb:'select',payload:null,start:0,end:Infinity,
            eq(k,v){this.filters.push(r=>r[k]===v);return this;},gt(k,v){this.filters.push(r=>r[k]>v);return this;},in(k,values){this.filters.push(r=>values.includes(r[k]));return this;},
            order(){return this;},limit(n){this.end=n-1;return this;},range(a,b){this.start=a;this.end=b;return this;},select(cols){this.cols=cols;return this;},
            insert(p){this.verb='insert';this.payload=p;return this;},update(p){this.verb='update';this.payload=p;return this;},upsert(p){this.verb='upsert';this.payload=p;return this;},delete(){this.verb='delete';return this;},
            single(){return this.run(true);},maybeSingle(){return this.run(true);},then(resolve,reject){return this.run(false).then(resolve,reject);},async run(single){
                if(state.cut) { state.cut.calls.push(`${table} ${this.verb}`); if(state.cut.at===state.cut.calls.length) { if(state.cut.lost) throw new Error('응답 유실'); return {error:{code:'57014',message:'거절'},data:null}; } }   // n번째 DB 요청을 끊는다
                if(table==='defect_category_map') state.mapOps.push(this.verb);
                const rows=db[table];let hits=rows.filter(r=>this.filters.every(f=>f(r)));
                if(this.verb==='insert') {
                    if(table==='sync_logs'&&rows.some(r=>r.sheet_gid===this.payload.sheet_gid&&r.status==='running')) return {error:{code:'23505',message:'sync_logs_one_running_per_gid'},data:null};
                    const row={...this.payload,id:`log${++nlog}`,started_at:new Date().toISOString()};rows.push(row);hits=[row];
                } else if(this.verb==='update') {
                    if(table==='sync_logs' && this.payload.status==='success' &&
                        throwAt===(hits[0]?.sheet_gid==='0'?'no-ledger-receipt':'no-measurement-receipt')) {
                        return {data:null,error:null};
                    }
                    if(delayLedgerFinalize&&table==='sync_logs'&&this.payload.status==='success'&&hits[0]?.sheet_gid==='0') {delayLedgerFinalize=false;signalDelayed();await gate;}
                    for(const row of hits) Object.assign(row,this.payload);
                } else if(this.verb==='delete') {
                    for(const row of hits) rows.splice(rows.indexOf(row),1);
                } else if(this.verb==='upsert') {
                    if(table==='inspection_measurements'&&delayMeasurementWrite){signalDelayed();await gate;}
                    if(table===throwAt) throw new Error('transport interrupted');
                    if(table==='inspection_measurements'&&measurementError) return {error:measurementError,data:null};
                    if(table==='inspections'&&ledgerError) return {error:ledgerError,data:null};
                    for(const p of Array.isArray(this.payload)?this.payload:[this.payload]) {
                        let row=rows.find(r=>table==='inspection_measurements'?r.ri_no===p.ri_no&&r.seq===p.seq:r.id===p.id);
                        if(row) Object.assign(row,p);
                        else rows.push({...p,...(table==='inspection_measurements'?{id:`m${++nmeasurement}`,missing_since:null,missing_seen:0,missing_confirmed_at:null,review_reason:null,assignee:'Synthetic owner'}:{})});
                    }
                }
                // 측정 표는 실제 조회처럼 달라고 한 칸만 준다 — 다 주면 빈 자리를 빈 자리로 못 본다(12-24 예림 지적).
                const cols=table==='inspection_measurements'&&this.verb==='select'&&this.cols&&this.cols!=='*'?this.cols.split(',').map(k=>k.trim()):null;
                const data=hits.slice(this.start,this.end+1).map(r=>cols?Object.fromEntries(cols.map(k=>[k,r[k]??null])):{...r});return {data:single?data[0]:data,count:hits.length,error:null};
            }};return q;
    }};
    const fetch=async url=>{
        if(!String(url).includes('gid=40080222')) {state.ledgerReads++;return {ok:true,status:200,text:async()=>state.ledger ?? ledger ?? csv(rawRow('2026-07-14'))};}
        state.measurementReads++;if(db.sync_logs.some(r=>r.sheet_gid==='40080222'&&r.status==='running'))state.lockedReads++;
        return {ok:!measurementMissing,status:measurementMissing?400:200,text:async()=>{
            if(emptyMeasurements)return '';
            const records=Array.from({length:800},(_,i)=>`RI-260714-1,P,Synthetic,point${i},수치,10,1,-1,${state.value}`).concat(state.extraMeas||[]);
            return ',품번,제품명,검사포인트,측정유형,기준치수,공차상,공차하,X1\n'+(state.reverse?records.reverse():records).join('\n');
        }};
    };
    let text=source('api/sync-sheets.js').replace(/^import .*;$/gm,'').replace('export default','').replaceAll('export ','');
    const {env}=syncFixture({main});
    env.QMS_SYNC_MAINTENANCE='off';
    env.CRON_SECRET=crypto.randomUUID();
    if (main) {
        // Pin only these synthetic URLs in the isolated module, not in application code.
        const urls=[ledgerUrl,ledgerUrl.replace('gid=0','gid=40080222')];
        text=text.replace(/(digest\('hex'\) !== ')[a-f0-9]{64}'/g,(_,prefix)=>
            prefix+createHash('sha256').update(urls.shift()).digest('hex')+"'");
        assert.equal(urls.length,0);
    }
    if(breakMarks) { const cut=text.replace(/function sheetMarks\([^)]*\) \{/,'$& throw new Error("안내 고장");');assert.notEqual(cut,text);text=cut; }
    const handler=new Function('dotenv','fetch','createClient','createHash','process','isViewer',`${text};return handler;`)({config(){}},fetch,()=>client,createHash,{env},isViewer);
    return {db,state,delayed,resume,async request(method='POST'){
        const res={statusCode:0,setHeader(){},status(n){this.statusCode=n;return this;},json(v){this.body=v;return this;}};
        const auth=method==='GET' ? env.CRON_SECRET : 'offline-fixture';
        await handler({method,headers:{authorization:`Bearer ${auth}`}},res);return res;
    }};
}


test('MAIN bound source: position-aware dual receipts, blank dates audited, cache hit + miss read only',async()=>{
    const pair=[inbound('5','_05',9),inbound('6','_06',3)];
    const pending=inbound('0','',1,'');
    const linked=inbound('1','A',100,'2026-07-14','치수');linked[7]='RI-260714-1';
    const another=inbound('9','B',1,'2026-11-03','외관');
    const f=concurrentSyncFixture({main:true,ledger:ledgerCSV([...pair,pending,linked,another])});
    f.db.defect_category_map.push({normalized_term:'치수',standard_category:'가공부적합',use_count:6});
    f.db.inspections.push({id:'history',defectType:'[기타] 외관'});
    const before=structuredClone(f.db.defect_category_map);
    const a=await f.request();
    assert.equal(a.statusCode,200);assert.equal(a.body.pendingCount,1);
    assert.deepEqual(a.body.pending,[{source_row:4,reason:'입고일 공란'}]);
    const ledgerLog=f.db.sync_logs.find(r=>r.sheet_gid==='0');
    assert.deepEqual(JSON.parse(ledgerLog.error_message).pending,a.body.pending);
    assert.equal(ledgerLog.processed_rows,4);
    assert.equal(ledgerLog.new_terms,1);assert.equal(a.body.classification.ruleClassified,1);
    assert.deepEqual(f.state.mapOps,['select']);
    assert.deepEqual(f.db.defect_category_map,before);
    const saved=f.db.inspections.filter(r=>r.id.startsWith('sheet_'));
    assert.equal(saved.length,4);assert.deepEqual(saved.slice(0,2).map(r=>r.totalQuantity),[9,3]);
    assert.ok(saved.every(r=>!('receiptOrder' in r) && !('drawingMark' in r)));
    assert.equal(saved[2].defectType,'[가공부적합] 치수');
    assert.equal(saved[3].defectType,'[외관부적합] 외관');
    const b=await f.request('GET');assert.equal(b.statusCode,200);
    assert.equal(f.db.inspections.length,5);assert.deepEqual(f.state.mapOps,['select','select']);
});


test('empty ledger, only pending dates, or empty measurements fail without success or business writes',async()=>{
    const missing=ledgerCSV([inbound('5','A',1,'')]);
    for(const opts of [{ledger:'',main:true},{ledger:ledgerCSV([]),main:true},{ledger:missing,main:true},{emptyMeasurements:true}]) {
        const f=concurrentSyncFixture(opts);
        const r=await f.request();
        assert.ok(r.statusCode>=400);assert.equal(r.body.success,false);
        assert.ok(f.db.sync_logs.length>0 && f.db.sync_logs.every(x=>x.status==='failed'));
        assert.equal(f.db.inspections.length+f.db.inspection_measurements.length,0);
        if(opts.ledger===missing) assert.match(f.db.sync_logs[0].error_message,/source_row.*2/);
    }
});

test('ledger is not reported or logged as success if measurement fails after the ledger write',async()=>{
    for(const code of ['42501','08007']) {
        const f=concurrentSyncFixture({measurementError:{code,message:'offline failure'}});
        const r=await f.request();
        assert.equal(f.db.inspections.length,1);assert.equal(r.statusCode,503);
        assert.equal(r.body.success,false);assert.equal(r.body.processedCount,1);
        const log=f.db.sync_logs.find(x=>x.sheet_gid==='0');
        assert.equal(log.status,'failed');assert.equal(log.upsert_count,1);
        assert.match(log.error_message,/측정/);
        assert.equal(f.db.sync_logs.some(x=>x.status==='success'),false);
    }
});

test('manual and scheduler cannot overlap at the measurement write, in either order',async()=>{
    for(const method of ['POST','GET']) {
        const f=concurrentSyncFixture({delayMeasurementWrite:true});
        const first=f.request(method);
        try {
            await f.delayed;
            const second=await f.request(method==='POST'?'GET':'POST');
            assert.equal(second.body.skipped,true);assert.equal(second.body.reason,'SYNC_ALREADY_RUNNING');
            assert.equal(f.state.ledgerReads,1);assert.equal(f.state.measurementReads,1);
            assert.equal(f.db.sync_logs.filter(r=>r.status==='running').length,2);
            assert.equal(f.db.sync_logs.some(r=>r.status==='success'),false);
        } finally { f.resume(); await first; }
        assert.equal((await first).body.success,true);
        assert.deepEqual(f.db.sync_logs.map(r=>r.status),['success','success']);
    }
});


test('transport exceptions keep unresolved ownership and finalization without a row is not success', async()=>{
    for(const throwAt of ['inspections','inspection_measurements','no-measurement-receipt','no-ledger-receipt']) {
        const f=concurrentSyncFixture({throwAt});
        const r=await f.request();
        assert.equal(r.body.success,false);
        const blockedGid=['inspections','no-ledger-receipt'].includes(throwAt)?'0':'40080222';
        assert.equal(f.db.sync_logs.find(x=>x.sheet_gid===blockedGid).status,'running');
        assert.equal((await f.request('GET')).body.skipped,true);
        assert.equal(f.state.measurementReads,1);
    }
});

test('MAIN keeps the real URL pin even when maintenance is off',async()=>{
    const f=syncFixture({main:true}); f.env.QMS_SYNC_MAINTENANCE='off';
    const r=await f.request();assert.equal(r.statusCode,503);assert.match(r.body.error,/binding/);
    assert.deepEqual(f.calls,{fetch:0,auth:0,businessWrites:0,monitorWrites:0});
});


test('legacy reads existing classification on cache miss and never writes it back',async()=>{
    const f=concurrentSyncFixture({ledger:ledgerCSV([inbound('5','M',9,'2026-11-03','외관')])});
    f.db.inspections.push({id:'historical',defectType:'[기타] 외관'});
    const r=await f.request();assert.equal(r.statusCode,200);
    assert.equal(f.db.inspections.at(-1).defectType,'[기타] 외관');
    assert.deepEqual(f.state.mapOps,['select']);
});

test('blank headers: preserve legacy interpretation while MAIN reads the first column',()=>{
    const row=inbound('5','M',9);
    const input=ledgerCSV([[...row,'legacy-column']],[...sourceHeader,'']);
    const f=syncFixture();
    assert.equal(f.parseCSV(input)[0]['품목번호'],'legacy-column');
    assert.equal(f.parseCSV(input,true)[0]['품목번호'],'P');
});

test('MAIN records item-only and quantity-only rows without dates, but not formula-only blanks',()=>{
    const part=sourceHeader.map(()=>''), quantity=[...part], formula=[...part];
    part[0]='P';quantity[4]='7';formula[8]='-';formula[10]='#N/A';
    const ordinal=[...part],drawing=[...part];
    ordinal[0]='';ordinal[14]='5';drawing[0]='';drawing[12]='_05';
    const r=originalPlan([part,formula,quantity,ordinal,drawing,inbound('2','B',1)]);
    assert.deepEqual(r.pending.map(p=>p.source_row),[2,4,5,6]);assert.equal(r.planned.length,1);
    quantity[2]='2026-12-10';assert.equal(originalPlan([quantity]).pending.length,1);
});

test('legacy empty input is a skipped no-op; neither its response nor the receipt claims a successful sync',async()=>{
    const f=concurrentSyncFixture({ledger:''});
    const r=await f.request();
    assert.equal(r.statusCode,200);assert.equal(r.body.skipped,true);assert.equal(r.body.success,false);
    assert.deepEqual(f.db.sync_logs.map(x=>x.status),['failed']);
    assert.equal(f.db.inspections.length+f.db.inspection_measurements.length,0);
});

test('non-MAIN split preserves its legacy undated input contract',()=>{
    const f=syncFixture();const {ready,pending}=f.splitLedgerRows([rawRow('')],false);
    assert.equal(ready.length,1);assert.equal(pending.length,0);
});

test('two handlers: delayed ledger finalize cannot let a newer snapshot be overwritten by old 800 rows',async()=>{
    const f=concurrentSyncFixture({delayLedgerFinalize:true});const a=f.request();
    try {
        await f.delayed;f.state.value='11';const b=await f.request();
        assert.equal(b.statusCode,200);assert.equal(b.body.skipped,true);assert.equal(b.body.reason,'SYNC_ALREADY_RUNNING');
        // Ledger ownership now outlasts the entire measurement write, until the final outcome is known.
        assert.equal(f.state.ledgerReads,1);assert.equal(f.state.measurementReads,1);assert.equal(f.state.lockedReads,1);
        assert.equal(f.db.inspection_measurements.length,800);assert.ok(f.db.inspection_measurements.every(r=>r.x1==='10'));
        assert.equal(f.db.sync_logs.filter(r=>r.sheet_gid==='0'&&r.status==='running').length,1);
    } finally {f.resume();await a;}
    const keys=f.db.inspection_measurements.map(r=>[r.id,r.seq,r.inspect_point]);
    assert.equal(f.db.inspection_measurements.length,800);assert.ok(f.db.inspection_measurements.every(r=>r.x1==='10'));
    f.state.reverse=true;
    for(let i=0;i<2;i++) {
        const latest=await f.request();assert.equal(latest.statusCode,200);assert.equal(latest.body.measurements.status,'success');
        assert.equal(latest.body.measurements.seqInherited,800);assert.equal(latest.body.measurements.seqNew,0);
        assert.equal(f.db.inspection_measurements.length,800);assert.ok(f.db.inspection_measurements.every(r=>r.x1==='11'&&r.assignee==='Synthetic owner'));
        assert.deepEqual(f.db.inspection_measurements.map(r=>[r.id,r.seq,r.inspect_point]),keys);
    }
    assert.equal(f.state.measurementReads,f.state.lockedReads);assert.equal(f.db.sync_logs.filter(r=>r.status==='running').length,0);
});
test('measurement definite failure closes its lock; unknown write retains it and next handler skips before observation',async()=>{
    for(const code of ['42501','08007','40003']) {
        const f=concurrentSyncFixture({measurementError:{code,message:'offline injected error'}});const failed=await f.request();
        assert.equal(failed.statusCode,503);assert.equal(failed.body.success,false);assert.equal(f.db.inspection_measurements.length,0);
        const log=f.db.sync_logs.find(r=>r.sheet_gid==='40080222');assert.equal(log.status,code==='42501'?'failed':'running');
        assert.equal(f.state.measurementReads,1);assert.equal(f.state.lockedReads,1);
        if(code!=='42501') {const retry=await f.request();assert.equal(retry.body.skipped,true);assert.equal(f.state.measurementReads,1);}
    }
});
test('preflight source/definite ledger failure releases owned guards; uncertain ledger write retains both',async()=>{
    for(const options of [{measurementMissing:true},{ledgerError:{code:'42501',message:'offline denied'}},{ledgerError:{code:'08007',message:'offline completion unknown'}}]) {
        const f=concurrentSyncFixture(options);assert.equal((await f.request()).statusCode,500);
        assert.equal(f.db.inspections.length,0);assert.equal(f.db.inspection_measurements.length,0);
        assert.equal(f.state.measurementReads,1);assert.equal(f.state.lockedReads,1);
        assert.equal(f.db.sync_logs.length,2);
        assert.ok(f.db.sync_logs.every(r=>r.status===(options.ledgerError?.code==='08007'?'running':'failed')));
        if(options.ledgerError?.code==='08007') {assert.equal((await f.request()).body.skipped,true);assert.equal(f.state.measurementReads,1);}
    }
});

// 최근 정정(입고일·RI 날짜 ±7일, 10행 이하)은 HOLD 없이 교체, 그 밖은 HOLD. 날짜는 인자로 고정한다.
const TODAY='2026-12-16';
const withRi=(row,ri)=>{const r=[...row];r[7]=ri;return r;};
test('recent ledger edits replace old sheet_ ids; old rows are held, >10 HOLDs, history_ rows never get deleted',()=>{
    const a=withRi(inbound('1','A',1,'2026-12-15'),'RI-261215-01'), b=inbound('2','B',1,'2026-12-15');
    const first=originalPlan([a,b],[],sourceHeader,TODAY).planned;
    assert.deepEqual(first.removed,[]);
    // ① 최근 줄 RI 수정 → HOLD 없음, 옛 id 만 삭제 대상
    const edited=originalPlan([withRi(a,'RI-261215-09'),b],first,sourceHeader,TODAY).planned;
    assert.notEqual(edited[0].id,first[0].id);assert.equal(edited[1].id,first[1].id);
    assert.deepEqual(edited.removed,[first[0].id]);
    // 같은 id 의 품번 정정: 최근이면 갱신, 8일 지나면 HOLD
    const part=[...a];part[0]='Q';
    assert.equal(originalPlan([part,b],first,sourceHeader,TODAY).planned[0].item_code,'Q');
    assert.deepEqual(held(originalPlan([part,b],first,sourceHeader,'2026-12-23').planned),['7일 지난 줄의 품번 변경']);
    // ② 8일 전 줄이 사라지면 HOLD, 7일 전은 허용
    for (const [date,ok] of [['2026-12-08',false],['2026-12-09',true]]) {
        const old=originalPlan([inbound('1','A',1,date)],[],sourceHeader,TODAY).planned;
        const now=originalPlan([withRi(inbound('2','A',1,date),'RI-9')],[{...old[0],inspectionReportNo:'RI-1'}],sourceHeader,TODAY).planned;
        assert.deepEqual(now.removed,[old[0].id]);assert.deepEqual(held(now),ok?[]:['7일 지난 줄의 삭제·정정']);
    }
    // ③ 최근 줄 11행이 사라지면 HOLD, 10행은 허용
    for (const n of [10,11]) {
        const items=Array.from({length:n},(_,i)=>inbound(String(i+1),'A',1,'2026-12-15'));
        const base=originalPlan(items,[],sourceHeader,TODAY).planned;
        const moved=items.map((r,i)=>{const x=[...r];x[14]=String(i+100);return x;});
        const run=()=>originalPlan(moved,base,sourceHeader,TODAY).planned;
        if (n===10) assert.equal(run().removed.length,10); else assert.throws(run,/HOLD/);
    }
    // ④ history_ 는 최근·오래됨·개수와 무관하게 삭제 대상이 아니다
    const history=Array.from({length:12},(_,i)=>({id:`history_${i}`,date:i%2?TODAY:'2026-01-02',item_code:'P'}));
    const kept=originalPlan([withRi(a,'RI-261215-09'),b],[...history,...first],sourceHeader,TODAY).planned;
    assert.deepEqual(kept.removed,[first[0].id]);
});

test('⑤ MAIN: a vanished active measurement holds only its RI; more than 10 RIs HOLD the whole run',()=>{
    const f=syncFixture();
    const meas=(ri,n)=>Array.from({length:n},(_,i)=>({ri_no:ri,part_no:'P',item_name:'Synthetic',inspect_point:`pt${i}`,kind:'수치',nominal:'10',tol_upper:'1',tol_lower:'-1',x1:'10',__source_row:i+2}));
    const snap=rows=>({rows:rows.map((r,i)=>({...r,seq:i+1,id:`m${i}`})),byRi:new Map()});
    const sheet=meas('RI-261216-01',1).map(r=>({...r,part_no:'P-other',x1:'11'}));
    for (const gone of [meas('RI-261215-01',1),meas('RI-261208-01',1),meas('RI-BAD-01',1)]) {
        const heldRi=new Map();assert.equal(f.buildMeasurementRecords(sheet,'b',snap(gone),true,heldRi).records.length,1);
        assert.deepEqual([...heldRi.keys()],[gone[0].ri_no]);
    }
    const many=n=>snap(Array.from({length:n},(_,i)=>meas(`RI-261215-${i+10}`,1)[0]));
    assert.equal(f.buildMeasurementRecords(sheet,'b',many(10),true).records.length,1);
    assert.throws(()=>f.buildMeasurementRecords(sheet,'b',many(11),true),/active measurement identity change\/deletion: HOLD/);
    const alreadyMissing=snap(meas('RI-261208-01',1));alreadyMissing.rows[0].missing_since='2026-12-09T00:00:00Z';
    assert.equal(f.buildMeasurementRecords(sheet,'b',alreadyMissing,true).records.length,1);
});

test('⑤-2 MAIN: RI만 적힌 빈 자리는 채운 줄이 시트 순서대로 물려받고, 남은 빈 자리가 지워져도 멈추지 않는다 (12-18 RI-261215-18 사례)',()=>{
    const f=syncFixture();
    const blank=s=>({ri_no:'RI-261215-18',seq:s,id:`b${s}`,part_no:'P',item_name:'Synthetic',inspect_point:null,kind:'수치',nominal:null,tol_upper:null,tol_lower:null,x1:null});
    const snapOf=rows=>({rows,byRi:new Map([['RI-261215-18',{maxSeq:rows.length,entries:rows.map(r=>({seq:r.seq,id:r.id,key:`blank${r.seq}`,exact:`blank${r.seq}`,point:'',kind:'수치',specText:'',placeholder:true,empty:!r.inspect_point&&!r.x1&&!r.note&&!r.judgment}))}]])});
    const filled=[['외경','7.8','7.66'],['두께','6.5','6.5']].map(([pt,nom,x],i)=>({ri_no:'RI-261215-18',part_no:'P',item_name:'Synthetic',inspect_point:pt,kind:'수치',nominal:nom,tol_upper:'0.3',tol_lower:'-0.3',x1:x,__source_row:i+2}));
    const out=f.buildMeasurementRecords(filled,'b',snapOf([1,2,3].map(blank)),true);
    assert.deepEqual(out.records.map(r=>[r.seq,r.inspect_point]),[[1,'외경'],[2,'두께']]);
    // 측정값이 하나라도 적혀 있던 줄이 사라지면 그 RI 는 한 줄도 쓰지 않는다
    const holdsRi=(rows,prior)=>{const heldRi=new Map();assert.equal(f.buildMeasurementRecords(rows,'b',snapOf(prior),true,heldRi).records.length,0);assert.deepEqual([...heldRi],[['RI-261215-18','측정값이 있던 줄이 시트에서 사라짐']]);};
    const withValue=[1,2,3].map(blank); withValue[2].x1='7.7';
    holdsRi(filled,withValue);
    // 예림 07:30 반례 — 첫 자리에 측정값이나 비고가 있으면 그 자리는 채우지 않는다(덮어쓰기 금지) → 그 줄이 남아 HOLD
    // 예림 08:56 반례 — 판정(NG)만 있는 자리도 값 있는 자리다
    for (const k of ['x1','note','judgment']) {
        const last=[1,2,3].map(blank); last[2][k]='NG';
        holdsRi(filled,last);
        const first=[1,2,3].map(blank); first[0][k]='NG';
        holdsRi(filled,first);
        const extra=[...filled,{...filled[0],inspect_point:'높이',__source_row:9}];
        assert.deepEqual(f.buildMeasurementRecords(extra,'b',snapOf(first),false).records.map(r=>r.seq),[2,3,4]);
    }
});

test('MAIN handler: 순번을 고치거나 RI 를 채운 줄은 옛 id 를 바꿔 끼워 줄 수가 그대로; 사라진 측정은 그 RI 만 뺀다',async()=>{
    const today=new Date(Date.now()+9*3600e3).toISOString().slice(0,10);
    const linked=withRi(inbound('1','A',100,today),'RI-260714-1'), x=inbound('2','B',1,today);
    const f=concurrentSyncFixture({main:true,ledger:ledgerCSV([linked,x])});
    f.db.inspections.push({id:'history_keep',date:today,defectType:''});
    assert.equal((await f.request()).statusCode,200);
    const before=f.db.inspections.map(r=>r.id);
    const x1=[...x];x1[14]='3';f.state.ledger=ledgerCSV([linked,x1]);
    const one=await f.request();assert.equal(one.statusCode,200);assert.deepEqual(one.body.held,[]);
    assert.equal(f.db.inspections.length,3);assert.ok(!f.db.inspections.some(r=>r.id===before[2]));
    const x2=withRi(x1,'RI-9'),x9=withRi(x1,'RI-8');f.state.ledger=ledgerCSV([linked,x2]);assert.equal((await f.request()).statusCode,200);
    assert.deepEqual(f.db.inspections.filter(r=>r.supplier==='Supplier').map(r=>r.inspectionReportNo),['RI-260714-1','RI-9']);   // 비어 있던 보고서 번호를 채운 줄도 같은 줄
    f.state.ledger=ledgerCSV([linked,x9]);
    const r=await f.request();assert.equal(r.statusCode,200);
    const after=f.db.inspections.map(r=>r.id);
    assert.equal(after.length,3);assert.ok(after.includes('history_keep')&&after.includes(before[1]));assert.ok(!after.includes(before[2]));
    assert.equal(f.db.inspection_measurements.length,800);assert.ok(f.db.inspection_measurements.every(m=>!m.missing_since));
    const log=f.db.sync_logs.filter(l=>l.sheet_gid==='0').at(-1);
    assert.deepEqual(JSON.parse(log.error_message),{pending:[],removed:1});
    // 입고일만 지운 판은 그 줄만 빼고(옛 값 유지), 날짜를 다시 채우면 다음 판 정상(핸들러 연결 확인)
    const x3=[...x9];x3[2]='';f.state.ledger=ledgerCSV([linked,x3]);
    const blank=await f.request();assert.equal(blank.statusCode,200);assert.deepEqual(blank.body.held.map(h=>[h.ri,h.why]),[['RI-8','입력 중인 줄과 겹침']]);
    assert.deepEqual(f.db.inspections.map(r=>r.id),after);
    f.state.ledger=ledgerCSV([linked,x9]);assert.equal((await f.request()).statusCode,200);
    assert.deepEqual(f.db.inspections.map(r=>r.id),after);
    // 측정이 사라지면 RI 가 최근이든 오래됐든 그 RI 만 뺀다: 값도 누락 표시도 그대로, 나머지는 반영
    for (const ri of [`RI-${today.replaceAll('-','').slice(2)}-01`,'RI-260101-01']) {
        const g=concurrentSyncFixture({main:true,ledger:ledgerCSV([linked])});
        g.db.inspection_measurements.push({id:'gone',ri_no:ri,seq:1,part_no:'Q',inspect_point:'gone',x1:'7.7',missing_since:null,missing_confirmed_at:null});
        const r2=await g.request();assert.equal(r2.statusCode,200);assert.deepEqual(r2.body.held,[{where:'측정값',ri,why:'측정값이 있던 줄이 시트에서 사라짐'}]);
        assert.equal(g.db.inspections.length,1);assert.equal(g.db.inspection_measurements.length,801);assert.equal(g.db.inspection_measurements[0].missing_since,null);
        assert.deepEqual(JSON.parse(g.db.sync_logs.find(l=>l.sheet_gid==='0').error_message).held,r2.body.held);
    }
});

test('예림 r1 사례: 엄격한 RI·입고일, 입고일 공란 겹침은 그 줄만 보류, 품번 정정 10행 상한, 순번 10/11행',()=>{
    const f=syncFixture();
    const meas=(ri,n)=>Array.from({length:n},(_,i)=>({ri_no:ri,part_no:'P',item_name:'Synthetic',inspect_point:`pt${i}`,kind:'수치',nominal:'10',tol_upper:'1',tol_lower:'-1',x1:'10',__source_row:i+2}));
    const snap=rows=>({rows:rows.map((r,i)=>({...r,seq:i+1,id:`m${i}`})),byRi:new Map()});
    // ① RI 가 날짜 문자열뿐 ② 달력에 없는 RI 날짜(3/1 기준 2/31) → 사라진 그 RI 만 보류
    for (const [now,prior] of [['RI-261216-01','2026-12-15'],['RI-260301-01','RI-260231-01']]) {
        const heldRi=new Map();f.buildMeasurementRecords(meas(now,1),'b',snap(meas(prior,1)),true,heldRi);assert.deepEqual([...heldRi.keys()],[prior,now]);   // 옮겨 적은 것일 수 있는 줄도 같이
    }
    // 대장 쪽도 같은 엄격 검사: 형식이 어긋난 입고일은 최근 아님 → 지우지 않고 보류
    const a=inbound('1','A',1,'2026-12-15'), b=inbound('2','B',1,'2026-12-15');
    const base=originalPlan([a,b],[],sourceHeader,TODAY).planned;
    assert.deepEqual(held(originalPlan([b],[{...base[0],date:'2026-12-15T00:00'},base[1]],sourceHeader,TODAY).planned),['7일 지난 줄의 삭제·정정']);
    // ③ 최근 줄 입고일만 공란 → 그 줄만 보류, 날짜를 다시 채우면 다음 판 원래 id 로 정상
    const blank=[...a];blank[2]='';
    assert.deepEqual(held(originalPlan([blank,b],base,sourceHeader,TODAY).planned),['입력 중인 줄과 겹침']);
    const refilled=originalPlan([a,b],base,sourceHeader,TODAY).planned;
    assert.deepEqual(refilled.map(r=>r.id),base.map(r=>r.id));assert.deepEqual(refilled.removed,[]);
    // ④ 최근 품번 정정: 10행 갱신, 11행 HOLD
    for (const n of [10,11]) {
        const items=Array.from({length:n},(_,i)=>inbound(String(i+1),'A',1,'2026-12-15'));
        const old=originalPlan(items,[],sourceHeader,TODAY).planned;
        const run=()=>originalPlan(items.map(r=>{const x=[...r];x[0]='Q';return x;}),old,sourceHeader,TODAY).planned;
        if (n===10) assert.ok(run().every(r=>r.item_code==='Q')); else assert.throws(run,/HOLD/);
    }
    // ⑤⑥ 최근 순번 정정: 10행 교체, 11행 HOLD
    for (const n of [10,11]) {
        const items=Array.from({length:n},(_,i)=>inbound(String(i+1),'A',1,'2026-12-15'));
        const old=originalPlan(items,[],sourceHeader,TODAY).planned;
        const run=()=>originalPlan(items.map((r,i)=>{const x=[...r];x[14]=String(i+100);return x;}),old,sourceHeader,TODAY).planned;
        if (n===10) assert.equal(run().removed.length,10); else assert.throws(run,/HOLD/);
    }
});

test('예림 r2 사례: 입고일 공란 줄이 같은 업체·품명·RI 의 다른 정정을 가리지 못한다(이어진 줄 전부 보류, 10행 넘으면 HOLD)',()=>{
    const blankOf=r=>{const x=[...r];x[2]='';return x;}, moveO=(r,o)=>{const x=[...r];x[14]=o;return x;};
    // ① 같은 업체·품명·RI(-), 도면·순번 다른 두 행: 한 행 공란 + 다른 행 순번 정정
    // ② 한 행 공란 + 나머지 11행 순번 정정  ③ 12/1 과거 두 행 같은 정정
    for (const [n,date] of [[2,'2026-12-15'],[12,'2026-12-15'],[2,'2026-12-01']]) {
        const items=Array.from({length:n},(_,i)=>inbound(String(i+1),`M${i}`,1,date));
        const base=originalPlan(items,[],sourceHeader,TODAY).planned;
        const next=[blankOf(items[0]),...items.slice(1).map((r,i)=>moveO(r,String(i+100)))];
        if (n>11) { assert.throws(()=>originalPlan(next,base,sourceHeader,TODAY),/HOLD/); continue; }
        const p=syncFixture().holdLedgerRows(originalPlan(next,base,sourceHeader,TODAY).planned,base,[],[]);
        assert.equal(p.length,0);assert.deepEqual(p.removed,[]);assert.equal(p.held.length,3);
    }
    // 사라진 행이 없으면 공란 줄은 영향 없음(391행처럼)
    const items=[inbound('1','A',1,'2026-12-15')];
    const base=originalPlan(items,[],sourceHeader,TODAY).planned;
    assert.deepEqual(originalPlan([...items,inbound('2','B',1,'')],base,sourceHeader,TODAY).planned.removed,[]);
});

test('server ledger link rule matches the SPC screen rule (inboundSpc.measurementLedgerLookup)',()=>{
    const ledger=[{inspectionReportNo:'RI-1',item_code:'P',supplier:'A'},{inspectionReportNo:'RI-2',item_code:'P',supplier:'B'},{inspectionReportNo:'RI-2',item_code:'P',supplier:'C'},
        {inspectionReportNo:'-',item_code:'P',supplier:'D'},{inspectionReportNo:'RI-3',item_code:'없음',supplier:'E'},{inspectionReportNo:' RI-4 ',item_code:'Q',supplier:'F'},
        ...[['5','G','12-28'],['5','G','12-22'],['6','G','12-22'],['6','G','12-22'],['6','G','12-28'],['7','G','12-22'],['7','H','12-28'],['8','G',undefined],['8','G','12-28']].map(([n,supplier,d])=>({inspectionReportNo:`RI-${n}`,item_code:'P',supplier,date:d&&`2026-${d}`}))];
    const server_=(f=>(...rows)=>f(rows))(syncFixture().ledgerLookup), screen_=(f=>(...rows)=>f(rows))(spcFixture().measurementLedgerLookup), server=server_(...ledger), screen=screen_(...ledger);
    for (const m of [['RI-1','P'],['RI-2','P'],['-','P'],['RI-3','없음'],['RI-4','Q'],['RI-5','P'],['RI-6','P'],['RI-7','P'],['RI-8','P'],['RI-9','P'],['RI-1','']].map(([ri_no,part_no])=>({ri_no,part_no})))
        assert.equal(server(m),screen(m));
    // 업체가 같고 입고일만 다르면 처음 입고한 행. 처음 날이 둘이거나 업체가 다르거나 날이 비면 가리지 않는다.
    assert.deepEqual(['5','6','7','8'].map(n=>server({ri_no:`RI-${n}`,part_no:'P'})?.date),['2026-12-22',undefined,undefined,undefined]);
    // 12-29 예림 a0 반례: 두 줄의 날짜·업체를 모두 짝지어 본다. 둘 다 연월일이고 업체가 같을 때만 이른 쪽, 하나라도 아니면 null.
    const row=(date,supplier)=>({inspectionReportNo:'RI-1',item_code:'P',date,supplier}), m={ri_no:'RI-1',part_no:'P'}, good=['2026-12-22','2026-12-28'];
    const all=[...good,'46378','46384','2026-13-44','2026-2-3','',null,undefined,46378].flatMap(d=>['G','H','미지정업체','',null,undefined].map(s=>row(d,s)));
    for (const x of all) { assert.equal(server_(x)(m),x); assert.equal(screen_(x)(m),x);   // 한 줄뿐이면 예전처럼 그 줄
        for (const y of all) { const a=x===y?{...y}:y, want=good.includes(x.date)&&good.includes(a.date)&&x.date!==a.date&&x.supplier===a.supplier&&['G','H'].includes(x.supplier)?(x.date<a.date?x:a):null;
            assert.equal(server_(x,a)(m),want,JSON.stringify([x,a])); assert.equal(screen_(x,a)(m),want,JSON.stringify([x,a])); } }
});

test('12-28 정지 2건: 나눠 들어온 부품에 같은 보고서 번호 · 검사포인트 이름만 있던 측정 줄 지움 = 정상 입력',async()=>{
    const day=n=>new Date(Date.now()+9*3600e3+n*864e5).toISOString().slice(0,10), T='RI-260714-2,P,Synthetic,target,수치,10,1,-1,10';
    const row=(sup,ri,o,d,part='P')=>{const r=withRi(inbound(o,`M${o}`,1,d),ri);r[3]=sup;r[0]=part;return r;};
    const base=[row('A','RI-260714-1','1',day(0)),row('B','RI-260714-2','2',day(-6))], more=row('B','RI-260714-2','3',day(0));
    const start=async meas=>{const f=concurrentSyncFixture({main:true,ledger:ledgerCSV(base)});f.state.extraMeas=meas;assert.equal((await f.request()).statusCode,200);return f;};
    const pt=(f,name)=>f.db.inspection_measurements.find(m=>m.inspect_point===name);
    // 6일 뒤 1개 더 들어와 같은 번호를 적음 → 반영, 측정은 그대로. 그 번호로 더 잰 값도 받는다. 번호를 새로 고쳐도 받는다.
    const f=await start([T]), id=pt(f,'target').id;
    f.state.ledger=ledgerCSV([...base,more]);assert.equal((await f.request()).statusCode,200);assert.equal(f.db.inspections.length,3);
    f.state.extraMeas=[T,T.replace('target','more')];assert.equal((await f.request()).statusCode,200);assert.ok(pt(f,'more'));
    f.state.extraMeas=[T];f.db.inspection_measurements.splice(f.db.inspection_measurements.indexOf(pt(f,'more')),1);
    f.state.ledger=ledgerCSV([...base,row('B','RI-260714-9','3',day(0))]);assert.equal((await f.request()).statusCode,200);
    assert.deepEqual(f.db.inspections.map(r=>r.inspectionReportNo).sort(),['RI-260714-1','RI-260714-2','RI-260714-9']);
    assert.equal(pt(f,'target').id,id);assert.equal(pt(f,'target').missing_since??null,null);
    // 업체가 다르거나 입고일까지 같으면 예전처럼 막는다
    for (const [name,extra,want] of [['다른 업체',row('C','RI-260714-2','3',day(0)),/같은 보고서 번호·품번이 여럿/],['같은 입고일',row('B','RI-260714-2','3',day(-6)),/같은 보고서 번호·품번이 여럿/]]) {
        const f=await start([T]);const before=structuredClone(f.db.inspections);
        f.state.ledger=ledgerCSV([...base,extra]);const r=await f.request();
        assert.equal(r.statusCode,200,name);assert.match(JSON.stringify(r.body.held),want,name);assert.equal(f.db.inspections.filter(x=>x.supplier!=='A').length,1,name);
    }
    // 이름만 있던 줄이 지워지면 누락 표시만 하고 지나간다. 값이 하나라도 있던 줄은 막는다.
    const g=await start([T,'RI-260714-2,P,Synthetic,내경,수치,,,,']);assert.ok(pt(g,'내경'));
    g.db.inspection_measurements.push({...pt(g,'내경'),id:'bare',seq:9,part_no:null,item_name:null,inspect_point:'외경',kind:null});   // 품번도 없던 줄(RI-261124-01)
    g.state.extraMeas=[T];assert.equal((await g.request()).statusCode,200);assert.ok(pt(g,'내경').missing_since&&pt(g,'외경').missing_since);
    for (const v of ['RI-260714-2,P,Synthetic,둘레,수치,10,,,','RI-260714-2,P,Synthetic,둘레,수치,,,,9.9']) {
        const h=await start([T,v]);h.state.extraMeas=[T];const r=await h.request();
        assert.equal(r.statusCode,200);assert.match(JSON.stringify(r.body.held),/사라짐/);
    }
});

// 12-22: 측정이 연결된 대장 행의 정정은 그 줄만 빼고(DB 옛 값 유지) 나머지는 반영한다. 순번·도면만 바뀐 줄은 같은 줄이라 정상 반영.
const LINKED=/측정이 연결된 줄의/, RELINK=/같은 보고서 번호·품번이 여럿/;
test('예림 r3 사례(12-24 기대): 측정 붙은 대장 행 정정은 그 줄만 보류하고 다른 새 줄은 반영',async()=>{
    const today=new Date(Date.now()+9*3600e3).toISOString().slice(0,10);
    const row=(sup,ri,o,m,part='P')=>{const r=withRi(inbound(o,m,1,today),ri);r[3]=sup;r[0]=part;return r;};
    const base=[row('A','RI-260714-1','1','MA'),row('B','RI-260714-2','2','MB')];   // 측정 800행은 A(RI-260714-1·P)에만 붙는다
    for (const [name,next,hold] of [
        ['품번 P→Q',[row('A','RI-260714-1','1','MA','Q'),base[1]],LINKED],
        ['RI 변경',[row('A','RI-260714-9','1','MA'),base[1]],LINKED],
        ['A·B RI 맞교환',[row('A','RI-260714-2','1','MA'),row('B','RI-260714-1','2','MB')],LINKED],
        ['순번·도면만 변경',[row('A','RI-260714-1','7','MZ'),base[1]],null],
        ['같은 RI·품번 새 줄',[...base,row('A','RI-260714-1','5','MN')],RELINK],
        ['측정 없는 줄 순번·도면',[base[0],row('B','RI-260714-2','7','MZ')],null],
        ['측정 없는 줄 품번',[base[0],row('B','RI-260714-2','2','MB','Q')],null]]) {
        const f=concurrentSyncFixture({main:true,ledger:ledgerCSV(base)});
        assert.equal((await f.request()).statusCode,200,name);
        const before=structuredClone(f.db.inspections);
        const fresh=other('RI-260714-7',8,99,today);                          // 같은 판에 새로 입력한 다른 줄은 언제나 들어가야 한다
        f.state.ledger=ledgerCSV([...next,fresh]);const r=await f.request();
        assert.equal(r.statusCode,200,name);assert.ok(f.db.inspections.some(x=>x.supplier==='C'),name);
        const rest=f.db.inspections.filter(x=>x.supplier!=='C');
        if (!hold) { assert.equal(rest.length,next.length,name);assert.deepEqual(r.body.held.filter(h=>h.where==='대장'),[],name); }
        else { assert.ok(r.body.held.some(h=>hold.test(h.why)),name);assert.deepEqual(rest,before,name); }
    }
});

test('예림 r4 사례(12-22 기대): 누락 표시 뒤 돌아오는 측정이 붙은 줄의 정정도 그 줄만 보류',async()=>{
    const today=new Date(Date.now()+9*3600e3).toISOString().slice(0,10);
    const row=(sup,ri,o,m,part='P')=>{const r=withRi(inbound(o,m,1,today),ri);r[3]=sup;r[0]=part;return r;};
    const A=row('A','RI-260714-1','1','MA'), B=row('B','RI-260714-2','2','MB'), C=row('C','RI-260714-3','3','MC');
    for (const [name,next,hold] of [
        ['품번 P→Q',[A,row('B','RI-260714-2','2','MB','Q'),C],LINKED],
        ['B·C RI 맞교환',[A,row('B','RI-260714-3','2','MB'),row('C','RI-260714-2','3','MC')],LINKED],
        ['동일 RI·품번 2건',[A,B,C,row('B','RI-260714-2','4','MD')],RELINK],
        ['순번·도면만 변경 = 같은 줄',[A,row('B','RI-260714-2','7','MZ'),C],null]]) {
        const f=concurrentSyncFixture({main:true,ledger:ledgerCSV([A,B,C])});
        f.state.extraMeas=['RI-260714-2,P,Synthetic,target,수치,10,1,-1,10'];
        assert.equal((await f.request()).statusCode,200,name);
        const target=f.db.inspection_measurements.find(m=>m.inspect_point==='target');
        Object.assign(target,{missing_since:new Date(Date.now()-3600e3).toISOString(),missing_seen:1});   // 직전 판에 빠졌다가
        const before=structuredClone(f.db.inspections);
        f.state.ledger=ledgerCSV(next);const r=await f.request();                                          // 이번 판에 돌아온다
        const body=rows=>rows.map(({id,...x})=>x).sort((a,b)=>a.inspectionReportNo.localeCompare(b.inspectionReportNo));   // 순번을 고친 줄은 id 만 바뀐다
        assert.equal(r.statusCode,200,name);assert.deepEqual(hold?f.db.inspections:body(f.db.inspections),hold?before:body(before),name);
        if (hold) assert.ok(r.body.held.some(h=>hold.test(h.why)),name); else assert.deepEqual(r.body.held,[],name);
    }
});

test('보기 전용(경영진 viewer·열람 reader) 토큰은 403 — 시트도 안 읽고 아무것도 안 씀', async () => {
    for (const role of ['viewer', 'reader']) {
        const f = syncFixture({ role });
        const res = await f.request();
        assert.equal(res.statusCode, 403);
        assert.equal(f.calls.fetch, 0);
        assert.equal(f.calls.businessWrites + f.calls.monitorWrites, 0);
    }
});

test('12-22 사례: 측정이 붙은 줄의 빈 순번·도면을 채우면 같은 줄로 바꿔 끼운다. 품번도 바뀌거나 후보가 둘이면 그 줄만 뺀다', async () => {
    const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
    const make = (n, mark, part = 'P') => { const x = withRi(inbound(n, mark, 10, today), 'RI-260714-1'); x[0] = part; return x; };
    for (const [name, next, ok] of [['채움', [make('13', 'D13')], true], ['채우면서 품번 변경', [make('13', 'D13', 'Q')], false], ['후보 둘', [make('13', 'D13'), make('14', 'D14')], false]]) {
        const f = concurrentSyncFixture({ main: true, ledger: ledgerCSV([make('', '')]) });
        assert.equal((await f.request('GET')).statusCode, 200, name);
        const strip = ({ id, ...rest }) => rest, old = structuredClone(f.db.inspections), meas = f.db.inspection_measurements.length;
        f.state.ledger = ledgerCSV(next);
        const res = await f.request('GET'); assert.equal(res.statusCode, 200, name); assert.equal(!res.body.held.length, ok, name);
        if (!ok) { assert.deepEqual(f.db.inspections, old, name); continue; }
        assert.notEqual(f.db.inspections[0].id, old[0].id);
        assert.deepEqual(f.db.inspections.map(strip), old.map(strip));
        assert.equal(f.db.inspection_measurements.length, meas);
        assert.equal((await f.request('GET')).statusCode, 200, '다음 판도 정상');
    }
});

test('12-24 예림 PR #14 사례: 입고일 공란과 겹침·이미 번호 있던 다른 입고·수량 다름은 채움이 아니다(그 줄만 빼고 옛 값 그대로)', async () => {
    const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
    const make = (n, mark, qty, date = '2026-12-01') => withRi(inbound(n, mark, qty, date), 'RI-261201-02');
    const base = withRi(inbound('1', 'A1', 10, today), 'RI-260714-1'), blank = make('', '', 10), other = make('9', 'D9', 4), undated = make('', '', 10, '');
    for (const [name, prev, next, ok] of [
        ['채움', [base, blank], [base, make('9', 'D9', 10)], true],
        ['입고일 공란과 겹침', [base, blank], [base, undated, other], false],
        ['입고일 공란과 겹침(수량 같음)', [base, blank], [base, undated, make('9', 'D9', 10)], false],
        ['이미 번호 있던 다른 입고', [base, blank, other], [base, other], false],
        ['이미 번호 있던 같은 수량 입고', [base, blank, make('9', 'D9', 10)], [base, make('9', 'D9', 10)], false],
        ['수량 다름', [base, blank], [base, other], false],
    ]) {
        const f = concurrentSyncFixture({ main: true, ledger: ledgerCSV(prev) });
        assert.equal((await f.request('GET')).statusCode, 200, name);
        const old = structuredClone(f.db.inspections), meas = structuredClone(f.db.inspection_measurements);
        f.state.ledger = ledgerCSV(next);
        const res = await f.request('GET'); assert.equal(res.statusCode, 200, name); assert.equal(!res.body.held.length, ok, name);
        assert.equal(f.db.inspections.length, ok ? 2 : old.length, name);
        const facts = rows => rows.map(({ sync_batch_id, ...x }) => x);
        if (!ok) { assert.deepEqual(f.db.inspections, old, name); assert.deepEqual(facts(f.db.inspection_measurements), facts(meas), name); }
    }
});

test('12-24 사례(RI-261223-30): 측정이 붙은 줄의 순번·도면을 다른 번호로 고치면 같은 줄이다. 다른 칸도 바뀌거나 짝이 여럿이면 그 줄만 뺀다', async () => {
    const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
    const make = (n, mark, { ri = 'RI-260714-1', qty = 10, part = 'P', sup = 'Supplier', date = today } = {}) => { const x = withRi(inbound(n, mark, qty, date), ri); x[0] = part; x[3] = sup; return x; };
    const old = [make('1', 'D_01')], strip = ({ id, ...rest }) => rest;
    for (const [name, prev, next, ok] of [
        ['1 → 30', old, [make('30', 'D_30')], true],
        ['수량도 바뀜', old, [make('30', 'D_30', { qty: 11 })], false],
        ['품번도 바뀜', old, [make('30', 'D_30', { part: 'Q' })], false],
        ['업체도 바뀜', old, [make('30', 'D_30', { sup: 'Z' })], false],
        ['보고서 번호도 바뀜', old, [make('30', 'D_30', { ri: 'RI-260714-9' })], false],
        ['새 줄이 둘', old, [make('30', 'D_30'), make('31', 'D_31')], false],
        ['번호를 이미 있던 줄과 같게 고침', [make('1', 'D_01'), make('2', 'D_02', { ri: 'RI-260714-2' })], [make('2', 'D_02', { ri: 'RI-260714-2' })], false],
        ['입고일 공란 줄과 겹침', old, [make('30', 'D_30'), make('', '', { date: '' })], false],
    ]) {
        const f = concurrentSyncFixture({ main: true, ledger: ledgerCSV(prev) });
        assert.equal((await f.request('GET')).statusCode, 200, name);
        const before = structuredClone(f.db.inspections), meas = f.db.inspection_measurements.length;
        f.state.ledger = ledgerCSV(next);
        const res = await f.request('GET');
        assert.equal(res.statusCode, 200, name); assert.equal(res.body.held.length > 0, !ok, name);
        assert.deepEqual(f.db.inspections.map(strip), before.map(strip), name);   // 바뀌는 것은 id 뿐
        assert.equal(f.db.inspection_measurements.length, meas, name);
        if (!ok) assert.deepEqual(f.db.inspections, before, name); else assert.equal((await f.request('GET')).statusCode, 200, '다음 판도 정상');
    }
});

// 예림 r3 반례(12-24 11:08): 행수 하한에 걸려 회차가 실패하면 대장도 한 줄도 바뀌지 않아야 한다.
for (const mode of ['기준선 대조', '빈 측정 한 줄 누락', '한 줄 품번 변경']) {
    test(`행수 하한에서 전체 실패면 대장도 무변경: ${mode}`, async () => {
        const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
        const make = (ri, n, q, s, p) => { const x = withRi(inbound(String(n), 'D' + n, q, today), ri); x[0] = p; x[1] = p === 'P' ? 'Synthetic' : 'part' + p; x[3] = s; return x; };
        const a = n => make('RI-260714-1', n, 10, 'A', 'P');
        const b = make('RI-261222-02', 2, 10, 'B', 'PB'), c = make('RI-261224-90', 90, 5, 'C', 'PC');
        const bins = Array.from({ length: 34 }, (_, i) => make('RI-261223-' + (i + 40), i + 14, i + 18, 'F' + i, 'PK' + i));
        const extra = Array.from({ length: 201 }, (_, i) => { const x = bins[Math.trunc(i / 6)]; return `${x[7]},${x[0]},${x[1]},,,,,,`; });
        const f = concurrentSyncFixture({ main: true, ledger: ledgerCSV([a(1), b, ...bins]) });
        const val = 'RI-261222-02,PB,partPB,q0,수치,10,1,-1,1';
        const one = mode === '빈 측정 한 줄 누락' ? 'RI-261222-02,PB,partPB,,,,,,' : val;
        const tick = async lines => { f.state.extraMeas = lines; return f.request('GET'); };
        assert.equal((await tick([one, ...extra])).statusCode, 200);
        assert.equal((await tick([one])).statusCode, 200);
        assert.equal(f.db.inspection_measurements.filter(x => !x.missing_since).length, 801);
        const before = structuredClone([f.db.inspections, f.db.inspection_measurements]);
        f.state.ledger = ledgerCSV([a(7), b, ...bins, c]);
        const res = await tick(mode === '빈 측정 한 줄 누락' ? [] : [mode === '한 줄 품번 변경' ? val.replace(',PB,', ',PX,') : val]);
        const hasC = f.db.inspections.some(x => x.supplier === 'C');
        if (mode === '기준선 대조') { assert.equal(res.statusCode, 200); assert.ok(hasC); return; }
        if (mode === '한 줄 품번 변경') { assert.equal(res.statusCode, 200); assert.ok(hasC); assert.ok(res.body.held.some(x => x.ri === 'RI-261222-02')); assert.deepEqual(f.db.inspection_measurements.find(x => x.ri_no === 'RI-261222-02'), before[1].find(x => x.ri_no === 'RI-261222-02')); return; }
        assert.notEqual(res.statusCode, 200);
        assert.equal(hasC, false, '실패했는데 신규 C가 남음');
        assert.deepEqual([f.db.inspections, f.db.inspection_measurements], before);
    });
}
test('12-22 사례: 빈칸이던 순번을 채워도 같은 줄, 대장보다 먼저 적힌 측정은 그 RI 만 기다렸다가 대장이 오면 들어간다',async()=>{
    const today=new Date(Date.now()+9*3600e3).toISOString().slice(0,10);
    const linked=withRi(inbound('','',1,today),'RI-260714-1');                       // 순번·도면 빈칸으로 먼저 들어온 줄
    const f=concurrentSyncFixture({main:true,ledger:ledgerCSV([linked])});assert.equal((await f.request()).statusCode,200);
    const filled=withRi(inbound('13','S_13',1,today),'RI-260714-1'), late=withRi(inbound('14','S_14',1,today),'RI-261221-3');
    f.state.ledger=ledgerCSV([filled,inbound('15','S_15',1,today)]);f.state.extraMeas=['RI-261221-3,P,Synthetic,외경,수치,10,1,-1,10'];
    const a=await f.request();assert.equal(a.statusCode,200);
    assert.deepEqual(a.body.held,[{where:'측정값',ri:'RI-261221-3',why:'대장에 짝이 되는 줄이 없거나 여럿'}]);
    assert.equal(f.db.inspections.length,2);assert.equal(f.db.inspection_measurements.length,800);
    assert.equal(f.db.inspections.filter(r=>r.inspectionReportNo==='RI-260714-1').length,1);
    f.state.ledger=ledgerCSV([filled,inbound('15','S_15',1,today),late]);
    const b=await f.request();assert.equal(b.statusCode,200);assert.deepEqual(b.body.held,[]);
    assert.equal(f.db.inspections.length,3);assert.equal(f.db.inspections.filter(r=>r.inspectionReportNo==='RI-260714-1').length,1);assert.equal(f.db.inspection_measurements.length,801);
    assert.equal(f.db.sync_logs.filter(l=>l.sheet_gid==='0').at(-1).error_message,null);
});

test('12-22 반례: 순번 빈칸이던 줄의 옛 id 를 나중에 온 같은 품목 빈칸 줄이 차지해 덮지 않는다 · 입력 중 줄 때문에 수량이 두 번 잡히지 않는다',async()=>{
    const today=new Date(Date.now()+9*3600e3).toISOString().slice(0,10), y=new Date(Date.now()+9*3600e3-864e5).toISOString().slice(0,10);
    const blank=inbound('','',7,today), rows=f=>f.db.inspections.map(r=>[r.inspectionReportNo,r.item_code,r.totalQuantity]).sort((a,b)=>a[2]-b[2]);
    // ① 빈칸 줄 → RI-260714-1 채움(측정 연결) → 품번 정정(보류) + 같은 품목 빈칸 새 줄
    const f=concurrentSyncFixture({main:true,ledger:ledgerCSV([blank])});
    const step=async(g,...items)=>{g.state.ledger=ledgerCSV(items);const r=await g.request();assert.equal(r.statusCode,200);return r;};
    await step(f,withRi(blank,'RI-260714-1'));
    const fixed=withRi(blank,'RI-260714-1');fixed[0]='Q';
    await step(f,fixed,inbound('','',9,today));
    assert.deepEqual(rows(f).find(r=>r[0]==='RI-260714-1'),['RI-260714-1','P',7]);
    // ② 두 줄 중 하나는 입고일이 지워지고 다른 하나는 입고일·RI 를 고침 → 옛 줄만 남고 새 줄은 다음 판
    const a=inbound('1','A',3,y), b=inbound('2','B',4,y), g=concurrentSyncFixture({main:true,ledger:ledgerCSV([withRi(inbound('9','Z',1,today),'RI-260714-1'),a,b])});assert.equal((await g.request()).statusCode,200);
    const link=withRi(inbound('9','Z',1,today),'RI-260714-1'), a2=withRi(inbound('1','A',3,today),'RI-5'), b2=inbound('2','B',4,'');
    await step(g,link,a2,b2);assert.equal(rows(g).reduce((n,r)=>n+r[2],0),8);
    await step(g,link,a2,b);assert.deepEqual(rows(g),[['RI-260714-1','P',1],['RI-5','P',3],['-','P',4]]);
});

test('12-22 반례: 측정 붙은 줄의 입고일·RI 를 함께 고쳐도 두 번 잡히지 않는다 · 규격이 같은 빈 측정 두 줄은 순서대로 채워진다',async()=>{
    const today=new Date(Date.now()+9*3600e3).toISOString().slice(0,10), y=new Date(Date.now()+9*3600e3-864e5).toISOString().slice(0,10);
    const anchor=withRi(inbound('9','Z',1,today),'RI-260714-1'), a=withRi(inbound('1','A',5,today),'RI-1'), m=(ri,x)=>`${ri},P,Synthetic,외경,수치,10,1,-1,${x}`;
    const f=concurrentSyncFixture({main:true,ledger:ledgerCSV([anchor,a])}), mine=()=>f.db.inspection_measurements.filter(r=>r.inspect_point==='외경').map(r=>[r.ri_no,r.seq,r.x1]);
    f.state.extraMeas=[m('RI-1',''),m('RI-1','')];assert.equal((await f.request()).statusCode,200);
    f.state.extraMeas=[m('RI-1','9.9'),m('RI-1','10.1')];assert.deepEqual((await f.request()).body.held,[]);
    assert.deepEqual(mine(),[['RI-1',1,'9.9'],['RI-1',2,'10.1']]);
    f.state.ledger=ledgerCSV([anchor,withRi(inbound('1','A',5,y),'RI-2')]);f.state.extraMeas=[m('RI-2','9.9'),m('RI-2','10.1')];
    const r=await f.request();assert.equal(r.statusCode,200);assert.deepEqual(new Set(r.body.held.map(h=>h.ri)),new Set(['RI-1','RI-2']));
    assert.equal(f.db.inspections.length,2);assert.deepEqual(mine(),[['RI-1',1,'9.9'],['RI-1',2,'10.1']]);
});

test('12-22 예림 반례 A: 뺀 줄은 같은 id 의 수량 정정도 넣지 않고, 다른 줄은 반영한다', async () => {
    const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
    const make = (supplier, ri, n, qty) => { const x = withRi(inbound(String(n), 'D' + n, qty, today), ri); x[3] = supplier; return x; };
    const f = concurrentSyncFixture({ main: true, ledger: ledgerCSV([make('A', 'RI-260714-1', 1, 10)]) });
    assert.equal((await f.request('GET')).statusCode, 200);
    const before = structuredClone(f.db.inspections[0]);
    f.state.ledger = ledgerCSV([make('A', 'RI-260714-1', 1, 17), make('A', 'RI-260714-1', 2, 4), other('RI-261222-90', 90, 5, today)]);
    assert.equal((await f.request('GET')).statusCode, 200);
    assert.equal(JSON.parse(f.db.sync_logs.filter(x => x.sheet_gid === '0').at(-1).error_message).held.length, 2);
    assert.deepEqual(f.db.inspections.find(x => x.id === before.id), before);
    assert.deepEqual(f.db.inspections.filter(x => x.id !== before.id).map(x => [x.supplier, x.totalQuantity]), [['C', 5]]);
});

test('12-22 예림 반례 C: 측정 시트가 80% 미만으로 줄면 대장도 쓰기 전에 전체를 멈춘다', async () => {
    const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
    const make = (supplier, ri, n, qty) => { const x = withRi(inbound(String(n), 'D' + n, qty, today), ri); x[3] = supplier; return x; };
    const rows = [make('A', 'RI-260714-1', 1, 10), make('B', 'RI-260714-2', 2, 10)];
    const f = concurrentSyncFixture({ main: true, ledger: ledgerCSV(rows) });
    f.state.extraMeas = Array.from({ length: 300 }, (_, i) => `RI-260714-2,P,Synthetic,q${i},수치,10,1,-1,10`);
    assert.equal((await f.request('GET')).statusCode, 200);
    const before = structuredClone([f.db.inspections, f.db.inspection_measurements]);
    f.state.extraMeas = []; f.state.ledger = ledgerCSV([...rows, other('RI-261222-90', 90, 5, today)]);
    assert.equal((await f.request('GET')).statusCode, 500);
    assert.deepEqual([f.db.inspections, f.db.inspection_measurements], before);
});

test('12-22 예림 반례 B 답: 수량·판정 정정은 입고일이 오래됐어도 시트대로 반영한다(예전부터 같은 동작)', async () => {
    const make = (supplier, ri, n, qty, date) => { const x = withRi(inbound(String(n), 'D' + n, qty, date), ri); x[3] = supplier; return x; };
    const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10), a = make('A', 'RI-260714-1', 1, 10, today);
    const f = concurrentSyncFixture({ main: true, ledger: ledgerCSV([a, make('B', 'RI-260812-1', 2, 10, '2026-08-12')]) });
    assert.equal((await f.request('GET')).statusCode, 200);
    f.state.ledger = ledgerCSV([a, make('B', 'RI-260812-1', 2, 17, '2026-08-12')]);
    assert.equal((await f.request('GET')).statusCode, 200);
    assert.equal(f.db.inspections.find(x => x.supplier === 'B').totalQuantity, 17);
});

test('12-22 예림 r1 반례 1: 측정 한 줄이 빠지면 그 RI 만 빼고, 뺀 줄을 원본 손실로 세지 않는다', async () => {
    const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
    const make = (supplier, ri, n, qty) => { const x = withRi(inbound(String(n), 'D' + n, qty, today), ri); x[3] = supplier; return x; };
    const rows = [make('A', 'RI-260714-1', 1, 10), make('B', 'RI-261222-02', 2, 10)];
    const f = concurrentSyncFixture({ main: true, ledger: ledgerCSV(rows) });
    const meas = f.state.extraMeas = Array.from({ length: 300 }, (_, i) => `RI-261222-02,P,Synthetic,q${i},수치,10,1,-1,10`);
    assert.equal((await f.request('GET')).statusCode, 200);
    const ofB = () => f.db.inspection_measurements.filter(r => r.ri_no === 'RI-261222-02'), before = structuredClone(ofB());
    f.state.extraMeas = meas.slice(0, -1); f.state.ledger = ledgerCSV([...rows, other('RI-261222-90', 90, 5, today)]);
    const res = await f.request('GET');
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.held.map(h => [h.where, h.ri]), [['측정값', 'RI-261222-02']]);
    assert.deepEqual(ofB(), before);
    assert.ok(f.db.inspections.some(x => x.supplier === 'C'));
});

test('12-22 예림 r1 반례 3: 7일 지난 줄의 입고일·수량을 함께 고치면 옛 줄·새 줄을 같이 빼서 두 번 잡히지 않는다', async () => {
    const day = n => new Date(Date.now() + 9 * 3600e3 - n * 864e5).toISOString().slice(0, 10);
    const make = (supplier, ri, n, qty, date) => { const x = withRi(inbound(String(n), 'D' + n, qty, date), ri); x[3] = supplier; return x; };
    const a = make('A', 'RI-260714-1', 1, 10, day(0));
    const f = concurrentSyncFixture({ main: true, ledger: ledgerCSV([a, make('B', '-', 2, 10, day(21))]) });
    assert.equal((await f.request('GET')).statusCode, 200);
    const ofB = () => f.db.inspections.filter(x => x.supplier === 'B'), before = structuredClone(ofB());
    f.state.ledger = ledgerCSV([a, make('B', '-', 2, 12, day(20)), other('RI-261222-90', 90, 5, day(0))]);
    const res = await f.request('GET');
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.held.length, 2);
    assert.deepEqual(ofB(), before);
    assert.ok(f.db.inspections.some(x => x.supplier === 'C'));
});

test('같은 RI·품번이 시트에 두 줄이면 대장은 시트대로 두 줄, 측정은 짝이 정해질 때까지 그 RI 만 기다린다', async () => {
    const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
    const make = (supplier, ri, n, qty) => { const x = withRi(inbound(String(n), 'D' + n, qty, today), ri); x[3] = supplier; return x; };
    const a = make('A', 'RI-260714-1', 1, 10);
    const f = concurrentSyncFixture({ main: true, ledger: ledgerCSV([a, make('B', 'RI-261222-02', 2, 17), make('B', 'RI-261222-02', 3, 4)]) });
    f.state.extraMeas = ['RI-261222-02,P,Synthetic,q0,수치,10,1,-1,10'];
    const res = await f.request('GET');
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.held.map(h => [h.where, h.ri]), [['측정값', 'RI-261222-02']]);
    assert.deepEqual(f.db.inspections.filter(x => x.supplier === 'B').map(x => x.totalQuantity).sort((x, y) => x - y), [4, 17]);
});

// 예림 복구 r3 반례(12-24 12:10): DB 요청을 하나씩 전부 끊어 본다. 어디서 끊겨도 한 입고가 두 줄이 되지 않고, 조회 실패만으로 대장만 저장되는 일이 없다.
test('순번 정정 중 DB 요청이 어디서 끊겨도 한 입고는 한 줄, 조회 실패로는 부분 저장 없음', async () => {
    const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
    const make = (n, ri, s, q) => { const x = withRi(inbound(n, 'D' + n, q, today), ri); x[0] = 'P'; x[3] = s; return x; };
    const start = async () => { const f = concurrentSyncFixture({ main: true, ledger: ledgerCSV([make('1', 'RI-260714-1', 'A', 10)]) }); assert.equal((await f.request('GET')).statusCode, 200);
        f.state.ledger = ledgerCSV([make('30', 'RI-260714-1', 'A', 10), make('2', 'RI-260714-2', 'B', 5)]); f.state.value = '11'; f.state.cut = { calls: [] }; return f; };
    const seen = f => [f.db.inspections.some(r => r.inspectionReportNo === 'RI-260714-2'), f.db.inspection_measurements.some(m => String(m.x1) === '11')];
    const ok = await start(); assert.equal((await ok.request('GET')).statusCode, 200); assert.deepEqual(seen(ok), [true, true]);
    const partial = new Set();
    for (let at = 1; at <= ok.state.cut.calls.length; at++) for (const lost of [false, true]) {
        const f = await start(); Object.assign(f.state.cut, { at, lost }); await f.request('GET');
        const where = `${at}번째 ${ok.state.cut.calls[at - 1]} ${lost ? '응답 유실' : '거절'}`, [ledger, meas] = seen(f);
        assert.equal(f.db.inspections.filter(r => r.inspectionReportNo === 'RI-260714-1').length, 1, where);
        if (ledger !== meas) partial.add(ok.state.cut.calls[at - 1]);
    }
    assert.deepEqual([...partial], ['inspection_measurements upsert']);   // 두 표는 한 요청으로 묶이지 않으므로 측정 저장 그 자체가 실패한 때만 남는다(다음 회차가 이어서 채운다)
});

test('시트 표시(Z·AA열): 고친 줄은 무엇이 바뀌었는지, 휩쓸린 줄은 대기, 정상 줄은 표시 없음', async () => {
    const day = n => new Date(Date.now() + 9 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
    const make = (ri, n, q, s, p, d = day(0)) => { const x = withRi(inbound(String(n), 'D' + n, q, d), ri); x[0] = p; x[1] = 'item' + p; x[3] = s; return x; };
    const measured = make('RI-260714-1', 1, 10, 'A', 'P'), old = make('RI-1', 2, 20, 'B', 'Q', day(-30)), twin = make('RI-2', 3, 30, 'C', 'R');
    measured[1] = 'Synthetic';
    const f = concurrentSyncFixture({ main: true, ledger: ledgerCSV([measured, old, twin]) });
    const first = await f.request('GET'); assert.equal(first.statusCode, 200); assert.deepEqual(first.body.marks, []);
    const edit = (x, o) => Object.assign([...x], o);
    f.state.ledger = ledgerCSV([edit(measured, { 4: '11', 14: '9' }), edit(old, { 3: 'Z' }), twin, twin, make('RI-7', 7, 10, 'E', 'S'), edit(make('RI-8', 8, 80, 'F', 'T'), { 2: '' }), make('RI-9', 9, 90, 'G', 'U')]);
    const res = await f.request('GET'); assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.marks.map(m => [m.row, m.mark, m.text]), [
        [2, '미일치', '측정값이 있는 줄이 바뀜: 입고수량 10 → 11'],
        [3, '미일치', '입고일이 오늘과 7일 넘게 차이 나는 줄이 바뀜: 업체 B → Z'],
        [4, '미일치', '입고일·업체·품명·보고서 번호·순번·도면이 같은 줄이 또 있음'], [5, '미일치', '입고일·업체·품명·보고서 번호·순번·도면이 같은 줄이 또 있음'],
        [6, '대기', 'RI-260714-1 관련 미일치 줄을 먼저 고치면 다시 검사함'],
        [7, '미일치', '입고일이 비어 있음']]);
    assert.ok(f.db.inspections.some(r => r.inspectionReportNo === 'RI-9'), '정상 새 줄은 반영');
});

// 예림 선별 r4 반례(12-24 13:12): 저장이 맞아도 현장에 틀린 안내를 하면 안 된다.
test('표시 재현 1: 측정 미일치가 있으면 대장 대기로 가리지 않는다', async () => {
    const day = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10), ri = 'RI-261222-02';
    const mk = (r, n, q, p, name, s) => { const row = withRi(inbound(String(n), 'D' + n, q, day), r); row[0] = p; row[1] = name; row[3] = s; return row; };
    const a = mk('RI-260714-1', 1, 10, 'P', 'Synthetic', 'A'), b = mk(ri, 2, 11, 'PB', 'partPB', 'B'), c = mk('RI-261224-90', 90, 5, 'PC', 'partPC', 'C');
    const f = concurrentSyncFixture({ main: true, ledger: ledgerCSV([a, b]) }), marks = [];
    for (const [name, p, q, mp] of [['seed', 'P', 11, 'PB'], ['both', 'Z', 10, 'XX'], ['repairA', 'P', 10, 'XX'], ['repairB', 'P', 10, 'PB']]) {
        const aa = [...a], bb = [...b]; aa[0] = p; bb[4] = q;
        f.state.ledger = ledgerCSV(name === 'seed' ? [aa, bb] : [aa, bb, c]); f.state.extraMeas = [`${ri},${mp},partPB,q0,수치,10,1,-1,1`];
        const r = await f.request('GET'); assert.equal(r.statusCode, 200); marks.push(r.body.marks.find(m => m.row === 3));
        if (name === 'both') assert.deepEqual(JSON.parse(f.db.sync_logs.filter(l => l.sheet_gid === '0').at(-1).error_message).marks, r.body.marks);   // 기록과 응답이 같은 안내
    }
    assert.deepEqual(marks.map(m => m?.mark), [undefined, '미일치', '미일치', undefined]);
    assert.match(marks[1].text, /측정/);
});
for (const [name, qty] of [['신규', 10], ['숫자 영', 0]]) test(`표시 재현 ${name}: 입고수량 변경을 잘못 안내하지 않는다`, async () => {
    const d = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10), ri = 'RI-261222-02';
    const row = (r, n, q, p, s) => { const x = withRi(inbound(String(n), 'D' + n, q, d), r); x[0] = p; x[1] = p === 'P' ? 'Synthetic' : 'part' + p; x[3] = s; return x; };
    const a = row('RI-260714-1', 1, 10, 'P', 'A'), b = row(ri, 2, qty, 'PB', 'B'), c = row('RI-261224-90', 90, 5, 'PC', 'C');
    const f = concurrentSyncFixture({ main: true, ledger: ledgerCSV([a, b]) }); f.state.extraMeas = [`${ri},PB,partPB,q0,수치,10,1,-1,1`];
    assert.equal((await f.request('GET')).statusCode, 200);
    f.state.ledger = ledgerCSV(qty === 10 ? [a, b, row(ri, 5, 4, 'PB', 'B'), c] : [a, row(ri, 21, 1, 'PB', 'B'), c]);
    const r = await f.request('GET'); assert.equal(r.statusCode, 200);
    assert.deepEqual(r.body.marks.map(m => [m.row, m.mark, m.text]), qty === 10
        ? [3, 4].map(n => [n, '미일치', '같은 보고서 번호·품번이 여러 줄임. 순번·도면을 확인해 주세요'])
        : [[3, '미일치', '측정값이 있는 줄이 바뀜: 입고수량 0 → 1']]);
});

test('표시: 같은 번호로 여러 칸이 바뀐 줄·중복 줄·원래 줄이 없어진 줄은 미일치, 휩쓸린 정상 수정은 대기', async () => {
    const day = n => new Date(Date.now() + 9 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
    const row = (ri, n, q, p, s, d = day(0)) => { const x = withRi(inbound(String(n), 'D' + n, q, d), ri); x[0] = p; x[1] = p === 'P' ? 'Synthetic' : 'part' + p; x[3] = s; return x; };
    const a = row('RI-260714-1', 1, 10, 'P', 'A'), old = row('RI-1', 2, 20, 'Q', 'B', day(-30)), free = row('RI-2', 3, 33, 'R', 'C');
    const run = async (start, next) => { const f = concurrentSyncFixture({ main: true, ledger: ledgerCSV(start) }); f.state.extraMeas = ['RI-3,T,partT,q0,수치,10,1,-1,1'].filter(() => start.some(x => x[7] === 'RI-3'));
        assert.equal((await f.request('GET')).statusCode, 200); f.state.ledger = ledgerCSV(next); const r = await f.request('GET'); assert.equal(r.statusCode, 200); return r.body.marks.map(m => [m.row, m.mark, m.text]); };
    assert.deepEqual(await run([a, old], [a, row('RI-1', 2, 25, 'S', 'B', day(-30))]), [[3, '미일치', '입고일이 오늘과 7일 넘게 차이 나는 줄이 바뀜: 품명 partQ → partS, 품번 Q → S, 입고수량 20 → 25']]);
    const t = row('RI-3', 4, 40, 'T', 'D'), twin = row('RI-3', 8, 44, 'T', 'D'), edited = row('RI-3', 9, 41, 'T', 'D');
    assert.deepEqual((await run([a, t], [a, edited, twin])).map(m => m[2]), Array(2).fill('같은 보고서 번호·품번이 여러 줄임. 순번·도면을 확인해 주세요'));
    assert.deepEqual(await run([a, t], [a, row('RI-9', 9, 7, 'W', 'D')]), [[3, '미일치', '저장돼 있던 RI-3 줄(D, 입고수량 40)이 시트에서 없어짐. 이 줄이 그 줄을 고친 것인지 확인해 주세요']]);
    const m = await run([a, old, free], [a, row('RI-1', 2, 20, 'Q', 'Z', day(-30)), row('RI-2', 3, 20, 'R', 'C', day(-30))]);
    assert.equal(m[0][1], '미일치'); assert.deepEqual(m[1], [4, '대기', 'RI-1 관련 미일치 줄을 먼저 고치면 다시 검사함']);
});

// 예림 선별 r5 반례(12-24 13:38). 첫 측정의 품번이 처음부터 틀린 것과, 짝인 대장 줄이 이번에 빠진 것뿐인 것을 구별한다.
async function displayPair({ incomplete = false, part = 'XX', reverse = false } = {}) {
    const day = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10), ri = 'RI-261222-02';
    const make = (r, n, q, p, s) => { const x = withRi(inbound(String(n), 'D' + n, q, day), r); x[0] = p; x[1] = p === 'P' ? 'Synthetic' : 'part' + p; x[3] = s; return x; };
    const a = make('RI-260714-1', 1, 10, 'P', 'A'), b = make(ri, 2, 11, 'PB', 'B'), c = make('RI-261224-90', 90, 5, 'PC', 'C'), out = [];
    const f = concurrentSyncFixture({ main: true, ledger: ledgerCSV([a, b]) });
    for (const stage of ['처음', '둘 다', '대장만 고침', '측정도 고침']) {
        const aa = [...a], bb = [...b];
        if (stage === '둘 다') { if (incomplete) bb[2] = ''; else aa[0] = 'Z'; }
        if (!incomplete && stage !== '처음') bb[4] = 10;
        f.state.ledger = ledgerCSV([...(reverse ? [bb, aa] : [aa, bb]), ...(stage === '처음' ? [] : [c])]);
        f.state.extraMeas = stage === '처음' && !incomplete ? [] : [`${ri},${['처음', '측정도 고침'].includes(stage) ? 'PB' : part},partPB,q0,수치,10,1,-1,1`];
        const r = await f.request('GET'); assert.equal(r.statusCode, 200);
        out.push({ ...r.body.marks.find(m => m.row === (reverse ? 2 : 3)), saved: f.db.inspection_measurements.find(y => y.ri_no === ri)?.part_no ?? null, other: f.db.inspections.some(y => y.supplier === 'C') });
    }
    return out;
}
for (const reverse of [false, true]) test(`표시 r5-1: 품번이 틀린 첫 측정은 대장 대기와 겹쳐도 미일치, 품번이 맞으면 대기 (${reverse ? '뒤집은' : '원래'} 순서)`, async () => {
    const [, both, ledger, done] = await displayPair({ reverse });
    assert.deepEqual([both.mark, both.text, both.ri], ['미일치', '측정값 시트: 품번 XX — 이 보고서 번호의 대장에 없는 품번', 'RI-261222-02']);
    assert.deepEqual([both.other, both.saved, ledger.mark, ledger.saved, done.mark, done.saved], [true, null, '미일치', null, undefined, 'PB']);
    const [, wait, free] = await displayPair({ reverse, part: 'PB' });
    assert.deepEqual([wait.mark, wait.text, wait.saved, free.mark, free.saved], ['대기', 'RI-260714-1 관련 미일치 줄을 먼저 고치면 다시 검사함', null, undefined, 'PB']);
});
test('표시 r5-2: 입고일이 빈 줄에도 그 보고서 번호의 측정 문제를 같이 적는다', async () => {
    const [, both, ledger, done] = await displayPair({ incomplete: true });
    assert.deepEqual([both.mark, both.text, both.ri], ['미일치', '입고일이 비어 있음 / 측정값 시트: 이미 저장된 줄의 품번이나 품명이 바뀜', 'RI-261222-02']);
    assert.match(ledger.text, /측정/); assert.equal(done.mark, undefined);
});
test('표시 계산이 실패해도 저장은 그대로다', async () => {
    const saved = [];
    for (const breakMarks of [false, true]) {
        const a = withRi(inbound('1', 'D1', 10), 'RI-260714-1'), f = concurrentSyncFixture({ main: true, ledger: ledgerCSV([a]), breakMarks });
        assert.equal((await f.request('GET')).statusCode, 200);
        const wrong = [...a], next = withRi(inbound('2', 'D2', 5), 'RI-9'); wrong[0] = 'Z'; next[0] = 'Q'; next[3] = 'B';
        f.state.ledger = ledgerCSV([wrong, next]); const r = await f.request('GET');
        assert.deepEqual([r.statusCode, r.body.marks.length > 0], [200, !breakMarks]);
        saved.push([f.db.inspections.map(x => [x.id, x.item_code, x.totalQuantity]), r.body.held]);
    }
    assert.deepEqual(saved[0], saved[1]); assert.equal(saved[0][0].length, 2);
});

// 예림 r6 반례(12-24 14:09): 입고일이 비지 않았는데 비었다고 적지 않는다.
for (const [name, col, value] of [['업체 공란', 3, ''], ['품명 공란', 1, ''], ['입고일 형식 오류', 2, '2026-13-44'], ['입고일 공란', 2, '']]) test(`표시 r6: ${name} 줄과 겹친 줄에는 「입력 중인 줄」이라고 적는다`, async () => {
    const day = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10), ri = 'RI-261222-02';
    const make = (r, n, q, p, s) => { const x = withRi(inbound(String(n), 'D' + n, q, day), r); x[0] = p; x[1] = p === 'P' ? 'Synthetic' : 'part' + p; x[3] = s; return x; };
    const a = make('RI-260714-1', 1, 10, 'P', 'A'), b = make(ri, 2, 11, 'PB', 'B'), f = concurrentSyncFixture({ main: true, ledger: ledgerCSV([a, b]) });
    assert.equal((await f.request('GET')).statusCode, 200);
    const bb = [...b], typing = make(ri, 7, 20, 'PQ', 'Q'); bb[4] = 12; typing[col] = value;
    f.state.ledger = ledgerCSV([a, bb, typing, make('RI-261224-90', 90, 5, 'PC', 'C')]); const r = await f.request('GET'); assert.equal(r.statusCode, 200);
    assert.deepEqual(r.body.marks.map(m => [m.row, m.text]), [[3, '입력 중인 줄과 같은 입고로 보임'], [4, name === '입고일 공란' ? '입고일이 비어 있음' : '입고일·업체·품명 미완성 또는 형식 오류']]);
    assert.equal(f.db.inspections.find(x => x.inspectionReportNo === ri).totalQuantity, 11); assert.ok(f.db.inspections.some(x => x.supplier === 'C'));
});
test('표시 문구: 품번·수량이 달라도 번호가 같은 줄은 「똑같은 줄」이라 하지 않고, 입고일이 앞선 줄을 「지난」이라 하지 않는다', async () => {
    const day = n => new Date(Date.now() + 9 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
    const make = (r, n, q, p, s, d = day(0)) => { const x = withRi(inbound(String(n), 'D' + n, q, d), r); x[0] = p; x[1] = 'item' + n; x[3] = s; return x; };
    const a = withRi(inbound('1', 'D1', 10), 'RI-260714-1'), b = make('RI-2', 2, 11, 'PB', 'B'), next = make('RI-3', 3, 12, 'PC', 'C', day(20)), f = concurrentSyncFixture({ main: true, ledger: ledgerCSV([a, b, next]) });
    assert.equal((await f.request('GET')).statusCode, 200);
    const twin = [...b], moved = [...next]; twin[0] = 'PX'; twin[4] = 99; moved[3] = 'Z';
    f.state.ledger = ledgerCSV([a, b, twin, moved]); const r = await f.request('GET'); assert.equal(r.statusCode, 200);
    assert.deepEqual(r.body.marks.map(m => m.text), [...Array(2).fill('입고일·업체·품명·보고서 번호·순번·도면이 같은 줄이 또 있음'), '입고일이 오늘과 7일 넘게 차이 나는 줄이 바뀜: 업체 C → Z']);
});

// 12-24 15:50 메인 정지: 앞 줄의 보고서 번호를 「-」로 바꾸자 뒤 17줄의 번호가 하나씩 당겨졌다. 최근 줄의 번호만 바뀐 것은 삭제가 아니라 같은 줄이다.
{
    const kstDay = (n = 0) => new Date(Date.now() + 9 * 3600e3 + n * 864e5).toISOString().slice(0, 10), pad = n => 'RI-261224-' + String(n).padStart(2, '0');
    const item = (i, ri, d = kstDay(), q = 10 + i) => { const x = withRi(inbound('', '-', q, d), ri); x[0] = 'C' + i; x[1] = '품' + i; x[3] = '업체' + (i % 3); return x; };
    const first = () => { const x = withRi(inbound('1', 'D1', 10), 'RI-260714-1'); return x; }, rows = f => f.db.inspections.map(r => [r.item_code, r.inspectionReportNo, r.totalQuantity]).sort();
    const before = d => Array.from({ length: 17 }, (_, i) => item(i, pad(9 + i), d)), after = d => Array.from({ length: 17 }, (_, i) => item(i, i ? pad(8 + i) : '-', d));
    const begin = async list => { const f = concurrentSyncFixture({ main: true, ledger: ledgerCSV([first(), ...list]) }); assert.equal((await f.request('GET')).statusCode, 200); return f; };
    test('12-24 15:50 사례: 번호가 한꺼번에 당겨진 17줄은 줄 수와 내용 그대로 번호만 바뀐다', async () => {
        const f = await begin(before()), n = f.db.inspections.length; f.state.ledger = ledgerCSV([first(), ...after()]);
        for (let i = 0; i < 2; i++) { const r = await f.request('GET'); assert.equal(r.statusCode, 200, r.body.error); assert.equal(f.db.inspections.length, n);
            assert.deepEqual(rows(f).filter(x => x[0] !== 'P'), after().map(x => [x[0], x[7], Number(x[4])]).sort()); }
    });
    test('번호 당김: DB 요청이 어디서 끊겨도 한 입고는 한 줄이고, 각 줄은 옛 번호·옛 내용이거나 새 번호·새 내용이다', async () => {
        const start = async () => { const f = await begin(before().slice(0, 3)); f.state.ledger = ledgerCSV([first(), ...after().slice(0, 3)]); f.state.cut = { calls: [] }; return f; }, view = f => f.db.inspections.map(r => [r.item_code, r.id, r.inspectionReportNo].join());
        const ok = await start(), old = view(ok); assert.equal((await ok.request('GET')).statusCode, 200); const now = view(ok);
        for (let at = 1; at <= ok.state.cut.calls.length; at++) for (const lost of [false, true]) { const f = await start(); Object.assign(f.state.cut, { at, lost }); await f.request('GET'); const v = view(f); assert.equal(v.length, 4); assert.ok(v.every(x => old.includes(x) || now.includes(x)), `${at} ${lost} ${v}`); }
    });
    test('번호 당김이 아닌 11줄 삭제는 예전처럼 전체를 멈춘다', async () => {
        const f = await begin(before()), had = rows(f); f.state.ledger = ledgerCSV([first(), ...before().slice(0, 6)]);
        assert.equal((await f.request('GET')).statusCode, 500); assert.deepEqual(rows(f), had);
    });
    test('번호 당김: 내용이 똑같은 줄이 둘이면 어느 줄인지 정하지 않는다', async () => {
        const twin = ri => item(1, ri), f = await begin([twin(pad(1)), twin(pad(2))]); f.state.ledger = ledgerCSV([first(), twin(pad(3)), twin(pad(4))]);
        assert.equal((await f.request('GET')).statusCode, 200); assert.deepEqual(rows(f).filter(x => x[0] === 'C1').map(x => x[1]), [pad(3), pad(4)]);
    });
}

// 12-24 예림 r0 반례: 보고서 번호가 그대로이거나 다른 칸도 같이 바뀐 11줄은 「번호만 바뀐 줄」이 아니다 — 10줄 제한에 예전처럼 걸린다.
{
    const kstDay = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10), pad = n => 'RI-261224-' + String(n).padStart(2, '0');
    const item = (i, ri, { order = String(i + 1), mark = 'D' + i, bad = '0' } = {}) => { const x = withRi(inbound(order, mark, 10 + i, kstDay()), ri); x[0] = 'C' + i; x[1] = '품' + i; x[3] = '업체' + (i % 3); x[6] = bad; return x; };
    const first = () => withRi(inbound('1', 'D1', 10), 'RI-260714-1'), list = (ri, o = () => ({})) => Array.from({ length: 11 }, (_, i) => item(i, ri(i), o(i)));
    for (const [name, was, now, ok] of [
        ['보고서 번호 「-」 그대로, 순번만 변경', list(() => '-'), list(() => '-', i => ({ order: String(50 + i) })), false],
        ['보고서 번호 「-」 그대로, 도면만 변경', list(() => '-'), list(() => '-', i => ({ mark: 'Z' + i })), false],
        ['보고서 번호 「-」를 빈칸으로만 변경', list(() => '-'), list(() => ''), false],
        ['보고서 번호와 불량 수량 동시 변경', list(i => pad(i + 2)), list(i => pad(i + 1), () => ({ bad: '1' })), false],
        ['보고서 번호와 순번·도면 동시 변경', list(i => pad(i + 2)), list(i => pad(i + 1), i => ({ order: String(50 + i), mark: 'Z' + i })), false],
        ['보고서 번호만 변경', list(i => pad(i + 2)), list(i => pad(i + 1)), true],
        ['정상 번호에서 「-」로만 변경', list(i => pad(i + 2)), list(() => '-'), true],
        ['「-」에서 정상 번호로만 변경', list(() => '-'), list(i => pad(i + 1)), true]])
        test(`번호 당김 범위: ${name} 11줄 → ${ok ? '반영' : '전체 HOLD'}`, async () => {
            const f = concurrentSyncFixture({ main: true, ledger: ledgerCSV([first(), ...was]) }); assert.equal((await f.request('GET')).statusCode, 200);
            const had = JSON.stringify(f.db.inspections), n = f.db.inspections.length; f.state.ledger = ledgerCSV([first(), ...now]); const r = await f.request('GET');
            assert.equal(r.statusCode, ok ? 200 : 500, r.body.error); assert.equal(f.db.inspections.length, n);
            if (!ok) assert.equal(JSON.stringify(f.db.inspections), had);
            else assert.deepEqual(f.db.inspections.filter(x => x.item_code !== 'P').map(x => [x.item_code, x.inspectionReportNo]).sort(), now.map(x => [x[0], x[7]]).sort());
        });
}

{
    const day = n => new Date(Date.now() + 9 * 3600e3 - n * 864e5).toISOString().slice(0, 10), RI = 'RI-261220-77';
    const line = (no, supplier, days, part = 'PB') => { const x = withRi(inbound(String(no), 'D' + no, 1, day(days)), RI); x[0] = part; x[1] = 'ring'; x[3] = supplier; return x; };
    const [x20, y20, y20b, y12, y5, y2] = [line(2, 'X', 20), line(3, 'Y', 20), line(4, 'Y', 20), line(5, 'Y', 12), line(6, 'Y', 5), line(7, 'Y', 2)], dash = line(8, 'Y', 2, '-');
    const WAIT = '없어졌거나 고친 옛 대장 줄이 아직 저장돼 있어 구분 안 됨';
    for (const [name, was, now, saved, text, part = 'PB'] of [
        ['지운 옛 줄의 업체가 다름', [x20, y12, y2], [y12, y2], null, WAIT],
        ['지운 옛 줄과 처음 입고일이 같음', [y20, y20b, y2], [y20b, y2], null, WAIT],
        ['두 줄 가운데 업체가 다른 옛 줄을 지움', [x20, y12], [y12], null, WAIT],
        ['지운 옛 줄이 같은 업체의 처음 입고', [y20, y12, y2], [y12, y2], day(20)],
        ['같은 번호의 다른 대장 줄이 보류됨', [y20, y5], [line(3, 'Y', 21), y5], null, '여러 줄임'],
        ['품번이 「-」', [dash], [dash], null, '품번이 비어 있음', '-']])
        for (const order of ['그대로', '거꾸로']) test(`12-29 예림 반례: 새 측정은 저장 뒤 대장에서 화면과 같은 규칙으로 짝이 나올 때만 넣는다 — ${name} · ${order}`, async () => {
            const sheet = rows => ledgerCSV([withRi(inbound('1', 'D1', 1, day(1)), 'RI-260714-1'), ...(order === '거꾸로' ? [...rows].reverse() : rows)]);
            const f = concurrentSyncFixture({ main: true, ledger: sheet(was) }); assert.equal((await f.request('GET')).statusCode, 200);
            f.state.ledger = sheet(now); f.state.extraMeas = [`${RI},${part},ring,diameter,수치,10,1,-1,9.9`];
            for (let i = 0; i < 2; i++) {
                const r = await f.request('GET'); assert.equal(r.statusCode, 200, r.body.error);
                const m = { ri_no: RI, part_no: part }, server = syncFixture().ledgerLookup(f.db.inspections)(m), screen = spcFixture().measurementLedgerLookup(f.db.inspections)(m);
                assert.equal(server?.id, screen?.id); assert.equal(f.db.inspections.length, was.length + 1);
                assert.equal(f.db.inspection_measurements.filter(x => x.ri_no === RI).length, saved ? 1 : 0);
                if (saved) assert.equal(server.date, saved);
                else { assert.ok(r.body.held.some(h => h.where === '측정값' && h.ri === RI)); assert.ok(r.body.marks.some(k => k.mark === '미일치' && k.text.includes(text)), JSON.stringify(r.body.marks)); }
            }
        });

    const anchor = withRi(inbound('1', 'D1', 1, day(1)), 'RI-260714-1'), meas = (name, v = '10,1,-1,9.9') => `${RI},PB,ring,${name},수치,${v}`;
    const start = async (rows, m = []) => { const f = concurrentSyncFixture({ main: true, ledger: ledgerCSV([anchor, ...rows]) }); f.state.extraMeas = m; assert.equal((await f.request('GET')).statusCode, 200); return f; };
    const live = f => f.db.inspection_measurements.filter(x => x.ri_no === RI && !x.missing_since).map(x => [x.inspect_point, spcFixture().measurementLedgerLookup(f.db.inspections)(x)?.supplier ?? null]);
    for (const [name, col] of [['품번', 0], ['품명', 1], ['입고일', 2], ['업체', 3]]) for (const flip of [false, true])
        test(`12-29 예림 r1 반례 1: 덜 적은 같은 번호 줄(${name} 빈칸)이 있으면 새 측정은 기다리고, 채우면 들어간다${flip ? ' · 거꾸로' : ''}`, async () => {
            const f = await start([y5]), half = [...y2]; half[col] = '';
            const set = b => { f.state.ledger = ledgerCSV([anchor, ...(flip ? [b, y5] : [y5, b])]); }; set(half); f.state.extraMeas = [meas('내경')];
            for (let i = 0; i < 2; i++) {
                const r = await f.request('GET'); assert.equal(r.statusCode, 200, r.body.error); assert.deepEqual(live(f), []);
                assert.ok(r.body.held.some(h => h.where === '측정값' && h.ri === RI)); assert.ok(!r.body.marks.some(k => /여러 줄/.test(k.text)), JSON.stringify(r.body.marks));
            }
            set(y2); const r = await f.request('GET'); assert.equal(r.statusCode, 200, r.body.error); assert.deepEqual(live(f), [['내경', 'Y']]); assert.deepEqual(r.body.held, []); assert.deepEqual(r.body.marks, []);
        });
    test('12-29 예림 r1 반례 1 뒤: 덜 적은 줄이 다른 업체로 채워지면 새 측정은 어느 쪽에도 붙지 않는다', async () => {
        const f = await start([y5]), half = line(9, 'X', 2); half[2] = ''; f.state.extraMeas = [meas('내경')];
        for (const d of ['', day(2)]) { half[2] = d; f.state.ledger = ledgerCSV([anchor, y5, half]); assert.equal((await f.request('GET')).statusCode, 200); assert.deepEqual(live(f), []); }
    });
    test('자리만 있던 측정 줄에 값이 처음 적힐 때도 새 측정처럼 짝을 확인한다', async () => {
        const f = await start([y5], [meas('내경', ',,,')]), value = () => f.db.inspection_measurements.find(x => x.ri_no === RI).x1 ?? null, half = [...y2]; half[2] = '';
        f.state.ledger = ledgerCSV([anchor, y5, half]); f.state.extraMeas = [meas('내경')];
        let r = await f.request('GET'); assert.equal(r.statusCode, 200); assert.equal(value(), null); assert.ok(r.body.held.some(h => h.where === '측정값' && h.ri === RI));
        f.state.ledger = ledgerCSV([anchor, y5, y2]); r = await f.request('GET'); assert.equal(r.statusCode, 200); assert.equal(String(value()), '9.9'); assert.deepEqual(live(f), [['내경', 'Y']]);
    });
    for (const [name, v, point] of [['이름만', ',,,', '내경'], ['값 있음', '10,1,-1,9.7', '내경']]) for (const flip of [false, true])
        test(`12-29 예림 r1 반례 2: 새 측정을 빼면 그 번호의 기존 측정(${name})도 대장 짝을 지킨다${flip ? ' · 거꾸로' : ''}`, async () => {
            const f = await start([y5], [meas('내경', v)]); assert.deepEqual(live(f), [[point, 'Y']]);
            const b = line(9, 'X', 2); f.state.ledger = ledgerCSV([anchor, ...(flip ? [b, y5] : [y5, b])]); f.state.extraMeas = [meas('외경', '10,1,-1,9.8')];
            for (let i = 0; i < 2; i++) { assert.equal((await f.request('GET')).statusCode, 200); assert.deepEqual(live(f), [[point, 'Y']]); assert.equal(f.db.inspections.length, 2); }
        });
    const go = async f => { const r = await f.request('GET'); assert.equal(r.statusCode, 200, r.body.error); return r.body; }, at = (f, name) => f.db.inspection_measurements.find(x => x.ri_no === RI && x.inspect_point === name);
    test('저장 전 검토 1: 기준치수·공차를 다른 값으로 고친 측정은 알린다. 빈칸이던 공차를 채운 것은 틀린 줄로 적지 않는다', async () => {
        const f = await start([y5], [meas('내경', '10,1,-1,9.9'), meas('외경', '20,,,20.1')]);
        f.state.extraMeas = [meas('내경', '12,1,-1,9.9'), meas('외경', '20,1,-1,20.1')]; const b = await go(f);
        assert.equal(Number(at(f, '내경').nominal), 10); assert.deepEqual(b.held, [{ where: '측정값', ri: RI, why: '저장된 측정값의 기준치수나 공차가 바뀜' }]); assert.match(b.marks[0].text, /기준치수나 공차가 바뀜/);
        f.state.extraMeas = [meas('내경', '10,1,-1,9.9'), meas('외경', '20,1,-1,20.1')]; const c = await go(f); assert.deepEqual([c.held, c.marks], [[], []]);
    });
    test('저장 전 검토 2: 짝 없는 옛 측정 줄에 새 값이 적히거나 누락됐던 줄이 돌아오면 짝부터 확인한다', async () => {
        for (const gone of [false, true]) {
            const f = await start([y5], [meas('내경', '10,1,-1,9.9')]); Object.assign(at(f, '내경'), gone ? { missing_since: '2026-12-01T00:00:00Z' } : { x1: null, note: '메모' });
            f.db.inspections.splice(f.db.inspections.findIndex(x => x.inspectionReportNo === RI), 1); f.state.ledger = ledgerCSV([anchor]); f.state.extraMeas = [meas('내경', '10,1,-1,9.7')];
            const b = await go(f); assert.notEqual(String(at(f, '내경').x1), '9.7'); assert.ok(b.held.some(h => h.where === '측정값' && h.ri === RI));
            f.state.ledger = ledgerCSV([anchor, y5]); await go(f); assert.equal(String(at(f, '내경').x1), '9.7'); assert.deepEqual(live(f), [['내경', 'Y']]);
        }
    });
    test('저장 전 검토 3: 번호가 「-」인 측정 한 줄이 번호 「-」 대장 줄들에 안내를 퍼뜨리지 않는다', async () => {
        const none = no => { const x = line(no, 'Y', 2, 'K' + no); x[7] = '-'; return x; }, f = await start([none(11), none(12)]);
        f.state.extraMeas = ['-,K11,ring,내경,수치,10,1,-1,9.9']; const b = await go(f); assert.deepEqual(b.marks, []); assert.ok(b.held.some(h => h.ri === '-'));
    });
    test('저장 전 검토 4: 한 번호의 품명 정정이 다른 번호의 새 측정을 막지 않는다', async () => {
        const other = line(13, 'Z', 1, 'PC'); other[7] = 'RI-261220-88'; const m2 = 'RI-261220-88,PC,cap,외경,수치,10,1,-1,9.9';
        const f = await start([y5, other], [meas('내경')]); f.state.extraMeas = [meas('내경').replace('ring', 'ring2'), m2]; const b = await go(f);
        assert.ok(f.db.inspection_measurements.some(x => x.ri_no === 'RI-261220-88' && !x.missing_since)); assert.deepEqual(b.held.map(h => h.ri), [RI]); assert.equal(at(f, '내경').item_name, 'ring'); assert.ok(!at(f, '내경').missing_since);
    });
    test('저장 전 검토 5: 품번이 원래 빈 7일 지난 줄은 같은 번호의 새 측정을 막지 않는다', async () => {
        const old = line(14, 'Y', 20, ''), f = await start([y20, old]); f.state.extraMeas = [meas('내경')]; const b = await go(f); assert.deepEqual(live(f), [['내경', 'Y']]); assert.deepEqual(b.held, []);
    });
    for (const [name, back] of [['이름만', ',,,'], ['기준·공차', '10,1,-1,'], ['비고', ',,,,,,,,메모'], ['값', '10,1,-1,9.9']]) for (const flip of [false, true])
        test(`12-29 예림 r3 반례: 누락 표시됐던 줄은 무엇이 적혀 돌아오든(${name}) 짝부터 확인한다${flip ? ' · 거꾸로' : ''}`, async () => {
            const f = await start([y5], [meas('내경', ',,,')]), b = line(9, 'X', 2), rows = ledgerCSV([anchor, ...(flip ? [b, y5] : [y5, b])]);
            f.state.ledger = rows; f.state.extraMeas = []; await go(f); assert.ok(at(f, '내경').missing_since);
            f.state.extraMeas = [meas('내경', back)];
            for (let i = 0; i < 2; i++) { const r = await go(f); assert.deepEqual(live(f), []); assert.ok(r.held.some(h => h.where === '측정값' && h.ri === RI)); assert.ok(r.marks.length); }
            f.state.ledger = ledgerCSV([anchor, y5]); await go(f); await go(f); assert.deepEqual(live(f), [['내경', 'Y']]);
        });
    test('나중에 채운 공차: 빈칸만 채워졌으면 같은 줄에 들어가고, 적힌 숫자가 바뀌었거나 어느 줄인지 모르면 넣지 않고 둔다', async () => {
        const spec = f => f.db.inspection_measurements.filter(x => x.ri_no === RI).sort((a, b) => a.seq - b.seq).map(x => [x.nominal, x.tol_upper, x.tol_lower, x.x1].map(v => v === null || v === undefined || v === '' ? null : Number(v)));
        for (const [name, was, now, want] of [
            ['공차만 채움', ['20,,,20.1'], ['20,0.3,-0.3,20.1'], [[20, 0.3, -0.3, 20.1]]],
            ['공차를 채우며 값도 고침', ['20,,,20.1'], ['20,0.3,-0.3,20.2'], [[20, 0.3, -0.3, 20.2]]],
            ['공차 0', ['20,,,20.1'], ['20,0,-0.3,20.1'], [[20, 0, -0.3, 20.1]]],
            ['기준도 바뀜', ['20,,,20.1'], ['21,0.3,-0.3,20.1'], [[20, null, null, 20.1]]],
            ['쉼표 표기로 바뀜', ['1000,,,1000.1'], ['"1,000",0.3,-0.3,1000.1'], [[1000, 0.3, -0.3, 1000.1]]],
            ['처음부터 쉼표 표기', ['"1,000",,,1000.1'], ['"1,000",0.3,-0.3,1000.1'], [[1000, 0.3, -0.3, 1000.1]]],
            ['소수 표기', ['1000,,,1000.1'], ['1000.0,0.30,-0.3,1000.1'], [[1000, 0.3, -0.3, 1000.1]]],
            ['쉼표 표기이면서 다른 수', ['1000,,,1000.1'], ['"1,001",0.3,-0.3,1000.1'], [[1000, null, null, 1000.1]]],
            ['적힌 수가 못 읽는 글자로 바뀜', ['1000,,,1000.1'], ['1000?,0.3,-0.3,1000.1'], [[1000, null, null, 1000.1]]],
            ['적힌 공차를 지움', ['20,0.3,,20.1'], ['20,,-0.3,20.1'], [[20, 0.3, null, 20.1]]],
            ['같은 이름이 둘', ['20,,,20.1', '30,,,30.1'], ['20,0.3,-0.3,20.1', '30,0.3,-0.3,30.1'], [[20, null, null, 20.1], [30, null, null, 30.1]]]]) {
            const f = await start([y5], was.map(v => meas('내경', v))), ids = f.db.inspection_measurements.map(x => x.id).join(); f.state.extraMeas = now.map(v => meas('내경', v));
            for (let i = 0; i < 2; i++) { await go(f); assert.deepEqual(spec(f), want, name); assert.equal(f.db.inspection_measurements.map(x => x.id).join(), ids, name); assert.ok(f.db.inspection_measurements.every(x => !x.missing_since), name); }
        }
    });
    test('12-29 예림 r4 반례 1: 뺀 줄이 있어도 성공 기록의 줄 수는 시트에서 검증한 수다(다음 판 하한이 내려가지 않게)', async () => {
        const f = await start([y5], [meas('외경', '20,1,-1,20.1')]), last = () => f.db.sync_logs.filter(l => l.sheet_gid === '40080222').at(-1), n = last().processed_rows, half = [...y2]; half[2] = '';
        f.state.ledger = ledgerCSV([anchor, y5, half]); f.state.extraMeas = [meas('외경', '20,1,-1,20.1'), meas('내경')]; const b = await go(f);
        assert.ok(b.held.some(h => h.where === '측정값')); assert.equal(last().status, 'success'); assert.equal(last().processed_rows, n + 1); assert.equal(last().upsert_count, n - 1);
    });
    for (const [name, date, waits] of [['날짜 오류', '2026-13-44', true], ['날짜 빈칸', '', true], ['최근', day(1), true], ['앞날', day(-20), true], ['9일 전', day(9), false]]) for (const flip of [false, true])
        test(`12-29 예림 r4 반례 2: 품번이 빈 줄은 7일 넘은 것이 확실할 때만 넘어간다 — ${name}${flip ? ' · 거꾸로' : ''}`, async () => {
            const f = await start([y5]), b = line(9, 'X', 2, ''); b[2] = date; f.state.ledger = ledgerCSV([anchor, ...(flip ? [b, y5] : [y5, b])]); f.state.extraMeas = [meas('내경')];
            for (let i = 0; i < 2; i++) { const r = await go(f); assert.deepEqual(live(f), waits ? [] : [['내경', 'Y']]); assert.equal(r.held.some(h => h.where === '측정값'), waits); }
        });
}
