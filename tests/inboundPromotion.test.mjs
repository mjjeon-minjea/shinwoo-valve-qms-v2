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
    const mod=new Function('dotenv','fetch','createClient','createHash','process','isViewer',`${code}\nreturn {handler,buildLedgerRecord,planLedgerSync,prepareMeasurementSnapshot,parseCSV,splitLedgerRows,buildMeasurementRecords,ledgerLookup};`)({config(){}},fetch,()=>client,createHash,{env},isViewer);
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
    // Current-source corrections keep their identity; changed keys or part conflicts must still hold.
    const corrected=f.planLedgerSync([{...incoming,inspectionQuantity:7}],[...db.values()],newUrl,'source');
    assert.equal(corrected[0].id,planned[0].id);assert.equal(corrected[0].inspectionQuantity,7);
    assert.throws(()=>f.planLedgerSync([{...incoming,item_code:'another-part'}],[...db.values()],newUrl,'source'),/HOLD/);
    assert.throws(()=>f.planLedgerSync([{...incoming,date:'2026-07-15'}],[...db.values()],newUrl,'source'),/HOLD/);
});


const sourceHeader = [
    '', '제품명', '입고일', '업체명', '입고수량', '검사수량', '부적합수량', '인수검사 보고서 번호',
    'I', 'J', '업태', '업태', '도면 표기 (자동)', '검사자', '검사자', '부적합 유형', '도면 표기 (자동)'
];
const inbound = (seq, mark, qty, date='2026-11-03', defect='') =>
    ['P', 'Synthetic', date, 'Supplier', qty, '2', defect ? '1' : '0', '-', '', '', '', '', mark, 'A', seq, defect, 'ignored'];
const ledgerCSV = (items, heads=sourceHeader) => [heads, ...items].map(r=>r.join(',')).join('\n');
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
    assert.throws(()=>originalPlan([pair[0],inbound('5','_05',3)]),/HOLD/);
    assert.throws(()=>originalPlan([pair[0]],planned),/HOLD/);
    assert.throws(()=>originalPlan(pair,[],sourceHeader.slice(0,12)),/HOLD/);
});

test('skip and report missing dates wherever they occur; invalid nonempty dates and missing required fields still stop',()=>{
    const f=syncFixture();
    const a=inbound('1','_01',1);
    const b=inbound('2','_02',2,'');
    const {ready,pending}=f.splitLedgerRows(f.parseCSV(ledgerCSV([b,a,b]),true),true);
    assert.deepEqual(ready.map(v=>v.index),[1]);
    assert.deepEqual(pending.map(v=>v.source_row),[2,4]);
    assert.ok(!JSON.stringify(pending).includes('fingerprint'));
    for (const [i,x] of [[2,'2026-02-30'],[2,'oops'],[3,''],[1,'']]) {
        const bad=[...a];bad[i]=x;assert.throws(()=>originalPlan([bad]),/HOLD/);
    }
});

// Full handler + deterministic running-UNIQUE adapter. Not actual DB concurrency.
function concurrentSyncFixture({delayLedgerFinalize=false,measurementError=null,measurementMissing=false,ledgerError=null,main=false,ledger=null,emptyMeasurements=false,delayMeasurementWrite=false,throwAt=null}={}) {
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
    quantity[2]='2026-12-10';assert.throws(()=>originalPlan([quantity]),/HOLD/);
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
test('recent ledger edits replace old sheet_ ids; old, >10 or history_ rows never get deleted',()=>{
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
    assert.throws(()=>originalPlan([part,b],first,sourceHeader,'2026-12-23'),/HOLD/);
    // ② 8일 전 줄이 사라지면 HOLD, 7일 전은 허용
    for (const [date,ok] of [['2026-12-08',false],['2026-12-09',true]]) {
        const old=originalPlan([inbound('1','A',1,date)],[],sourceHeader,TODAY).planned;
        const run=()=>originalPlan([inbound('2','A',1,date)],old,sourceHeader,TODAY).planned;
        if (ok) assert.deepEqual(run().removed,[old[0].id]); else assert.throws(run,/HOLD/);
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

test('⑤ MAIN: any vanished active measurement HOLDs, recent RI or not (no relaxation on the measurement side)',()=>{
    const f=syncFixture();
    const meas=(ri,n)=>Array.from({length:n},(_,i)=>({ri_no:ri,part_no:'P',item_name:'Synthetic',inspect_point:`pt${i}`,kind:'수치',nominal:'10',tol_upper:'1',tol_lower:'-1',x1:'10',__source_row:i+2}));
    const snap=rows=>({rows:rows.map((r,i)=>({...r,seq:i+1,id:`m${i}`})),byRi:new Map()});
    const sheet=meas('RI-261216-01',1);
    for (const gone of [meas('RI-261215-01',1),meas('RI-261208-01',1),meas('RI-BAD-01',1)])
        assert.throws(()=>f.buildMeasurementRecords(sheet,'b',snap(gone),true),/active measurement identity change\/deletion: HOLD/);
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
    // 측정값이 하나라도 적혀 있던 줄이 사라지면 예전처럼 멈춘다
    const withValue=[1,2,3].map(blank); withValue[2].x1='7.7';
    assert.throws(()=>f.buildMeasurementRecords(filled,'b',snapOf(withValue),true),/active measurement identity change\/deletion: HOLD/);
    // 예림 07:30 반례 — 첫 자리에 측정값이나 비고가 있으면 그 자리는 채우지 않는다(덮어쓰기 금지) → 그 줄이 남아 HOLD
    // 예림 08:56 반례 — 판정(NG)만 있는 자리도 값 있는 자리다
    for (const k of ['x1','note','judgment']) {
        const last=[1,2,3].map(blank); last[2][k]='NG';
        assert.throws(()=>f.buildMeasurementRecords(filled,'b',snapOf(last),true),/active measurement identity change\/deletion: HOLD/);
        const first=[1,2,3].map(blank); first[0][k]='NG';
        assert.throws(()=>f.buildMeasurementRecords(filled,'b',snapOf(first),true),/active measurement identity change\/deletion: HOLD/);
        const extra=[...filled,{...filled[0],inspect_point:'높이',__source_row:9}];
        assert.deepEqual(f.buildMeasurementRecords(extra,'b',snapOf(first),false).records.map(r=>r.seq),[2,3,4]);
    }
});

test('MAIN handler: recent edit of an unmeasured row deletes only its old sheet_ id; a vanished recent measurement HOLDs',async()=>{
    const today=new Date(Date.now()+9*3600e3).toISOString().slice(0,10);
    const linked=withRi(inbound('1','A',100,today),'RI-260714-1'), x=inbound('2','B',1,today);
    const f=concurrentSyncFixture({main:true,ledger:ledgerCSV([linked,x])});
    f.db.inspections.push({id:'history_keep',date:today,defectType:''});
    assert.equal((await f.request()).statusCode,200);
    const before=f.db.inspections.map(r=>r.id);
    const x2=[...x];x2[14]='3';f.state.ledger=ledgerCSV([linked,x2]);
    const r=await f.request();assert.equal(r.statusCode,200);
    const after=f.db.inspections.map(r=>r.id);
    assert.equal(after.length,3);assert.ok(after.includes('history_keep')&&after.includes(before[1]));assert.ok(!after.includes(before[2]));
    assert.equal(f.db.inspection_measurements.length,800);assert.ok(f.db.inspection_measurements.every(m=>!m.missing_since));
    const log=f.db.sync_logs.filter(l=>l.sheet_gid==='0').at(-1);
    assert.deepEqual(JSON.parse(log.error_message),{pending:[],removed:1});
    // 입고일만 지운 판은 쓰기 전 HOLD, 날짜를 다시 채우면 다음 판 정상(핸들러 연결 확인)
    const x3=[...x2];x3[2]='';f.state.ledger=ledgerCSV([linked,x3]);
    const blank=await f.request();assert.equal(blank.statusCode,500);assert.match(blank.body.error,/입고일 공란 줄과 겹침/);
    assert.deepEqual(f.db.inspections.map(r=>r.id),after);
    f.state.ledger=ledgerCSV([linked,x2]);assert.equal((await f.request()).statusCode,200);
    assert.deepEqual(f.db.inspections.map(r=>r.id),after);
    // 측정이 사라지면 RI 가 최근이든 오래됐든 쓰기 전에 HOLD(측정 쪽 완화 없음)
    for (const ri of [`RI-${today.replaceAll('-','').slice(2)}-01`,'RI-260101-01']) {
        const g=concurrentSyncFixture({main:true,ledger:ledgerCSV([linked])});
        g.db.inspection_measurements.push({id:'gone',ri_no:ri,seq:1,part_no:'P',inspect_point:'gone',x1:'7.7',missing_since:null,missing_confirmed_at:null});
        const held=await g.request();assert.equal(held.statusCode,500);assert.match(held.body.error,/active measurement identity change\/deletion: HOLD/);assert.equal(g.db.inspections.length,0);
    }
});

test('예림 r1 사례: 엄격한 RI·입고일, 입고일 공란 겹침은 그 판 HOLD, 품번 정정 10행 상한, 순번 10/11행',()=>{
    const f=syncFixture();
    const meas=(ri,n)=>Array.from({length:n},(_,i)=>({ri_no:ri,part_no:'P',item_name:'Synthetic',inspect_point:`pt${i}`,kind:'수치',nominal:'10',tol_upper:'1',tol_lower:'-1',x1:'10',__source_row:i+2}));
    const snap=rows=>({rows:rows.map((r,i)=>({...r,seq:i+1,id:`m${i}`})),byRi:new Map()});
    // ① RI 가 날짜 문자열뿐 → HOLD ② 달력에 없는 RI 날짜(3/1 기준 2/31) → HOLD
    assert.throws(()=>f.buildMeasurementRecords(meas('RI-261216-01',1),'b',snap(meas('2026-12-15',1)),true),/HOLD/);
    assert.throws(()=>f.buildMeasurementRecords(meas('RI-260301-01',1),'b',snap(meas('RI-260231-01',1)),true),/HOLD/);
    // 대장 쪽도 같은 엄격 검사: 형식이 어긋난 입고일은 최근 아님 → HOLD
    const a=inbound('1','A',1,'2026-12-15'), b=inbound('2','B',1,'2026-12-15');
    const base=originalPlan([a,b],[],sourceHeader,TODAY).planned;
    assert.throws(()=>originalPlan([b],[{...base[0],date:'2026-12-15T00:00'},base[1]],sourceHeader,TODAY),/HOLD/);
    // ③ 최근 줄 입고일만 공란 → 그 판 HOLD, 날짜를 다시 채우면 다음 판 원래 id 로 정상
    const blank=[...a];blank[2]='';
    assert.throws(()=>originalPlan([blank,b],base,sourceHeader,TODAY),/입고일 공란 줄과 겹침/);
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

test('예림 r2 사례: 입고일 공란 줄이 같은 업체·품명·RI 의 다른 정정을 가리지 못한다(전부 HOLD, 쓰기 없음)',()=>{
    const blankOf=r=>{const x=[...r];x[2]='';return x;}, moveO=(r,o)=>{const x=[...r];x[14]=o;return x;};
    // ① 같은 업체·품명·RI(-), 도면·순번 다른 두 행: 한 행 공란 + 다른 행 순번 정정
    // ② 한 행 공란 + 나머지 11행 순번 정정  ③ 12/1 과거 두 행 같은 정정
    for (const [n,date] of [[2,'2026-12-15'],[12,'2026-12-15'],[2,'2026-12-01']]) {
        const items=Array.from({length:n},(_,i)=>inbound(String(i+1),`M${i}`,1,date));
        const base=originalPlan(items,[],sourceHeader,TODAY).planned;
        const next=[blankOf(items[0]),...items.slice(1).map((r,i)=>moveO(r,String(i+100)))];
        assert.throws(()=>originalPlan(next,base,sourceHeader,TODAY),/입고일 공란 줄과 겹침.*HOLD/);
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
    // 6일 뒤 1개 더 들어와 같은 번호를 적음 → 반영, 측정은 그대로. 그 번호로 더 잰 값은 예전처럼 막는다. 번호를 새로 고쳐도 받는다.
    const f=await start([T]), id=pt(f,'target').id;
    f.state.ledger=ledgerCSV([...base,more]);assert.equal((await f.request()).statusCode,200);assert.equal(f.db.inspections.length,3);
    f.state.extraMeas=[T,T.replace('target','more')];{const r=await f.request();assert.equal(r.statusCode,500);assert.match(r.body.error,/new measurement RI\/part target/);}assert.ok(!pt(f,'more'));
    f.state.extraMeas=[T];
    f.state.ledger=ledgerCSV([...base,row('B','RI-260714-9','3',day(0))]);assert.equal((await f.request()).statusCode,200);
    assert.deepEqual(f.db.inspections.map(r=>r.inspectionReportNo).sort(),['RI-260714-1','RI-260714-2','RI-260714-9']);
    assert.equal(pt(f,'target').id,id);assert.equal(pt(f,'target').missing_since??null,null);
    // 업체가 다르거나 입고일까지 같으면 예전처럼 막는다
    for (const [name,extra,want] of [['다른 업체',row('C','RI-260714-2','3',day(0)),/기존 측정 연결 변경/],['같은 입고일',row('B','RI-260714-2','3',day(-6)),/기존 측정 연결 변경/]]) {
        const f=await start([T]);const before=structuredClone(f.db.inspections);
        f.state.ledger=ledgerCSV([...base,extra]);const r=await f.request();
        assert.equal(r.statusCode,500,name);assert.match(r.body.error,want,name);assert.deepEqual(f.db.inspections,before,name);
    }
    // 이름만 있던 줄이 지워지면 누락 표시만 하고 지나간다. 값이 하나라도 있던 줄은 막는다.
    const g=await start([T,'RI-260714-2,P,Synthetic,내경,수치,,,,']);assert.ok(pt(g,'내경'));
    g.db.inspection_measurements.push({...pt(g,'내경'),id:'bare',seq:9,part_no:null,item_name:null,inspect_point:'외경',kind:null});   // 품번도 없던 줄(RI-261124-01)
    g.state.extraMeas=[T];assert.equal((await g.request()).statusCode,200);assert.ok(pt(g,'내경').missing_since&&pt(g,'외경').missing_since);
    for (const v of ['RI-260714-2,P,Synthetic,둘레,수치,10,,,','RI-260714-2,P,Synthetic,둘레,수치,,,,9.9']) {
        const h=await start([T,v]);h.state.extraMeas=[T];const r=await h.request();
        assert.equal(r.statusCode,500);assert.match(r.body.error,/active measurement identity change/);
    }
});

// r5: 측정이 연결된 대장 행의 정정은 전부 HOLD, 측정 없는 최근 줄만 자동 반영. 기존 측정 연결 변경 검사는 새 줄 삽입(복수 후보) 안전망.
const LINKED=/측정이 연결된 대장 행 정정/, RELINK=/기존 측정 연결 변경/;
test('예림 r3 사례(r5 기대): 측정 붙은 대장 행 정정은 HOLD(순번·도면만 바뀐 것은 같은 줄), 측정 없는 줄은 통과, 새 줄로 복수 후보면 HOLD',async()=>{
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
        f.state.ledger=ledgerCSV(next);const r=await f.request();
        if (!hold) { assert.equal(r.statusCode,200,name);assert.equal(f.db.inspections.length,next.length,name); }
        else { assert.equal(r.statusCode,500,name);assert.match(r.body.error,hold,name);assert.deepEqual(f.db.inspections,before,name); }
    }
});

test('예림 r4 사례(r5 기대): 누락 표시 뒤 돌아오는 측정이 붙은 줄의 정정은 HOLD(순번·도면만 바뀐 것은 같은 줄)',async()=>{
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
        if(!hold){const strip=a=>a.map(({id,...x})=>JSON.stringify(x)).sort(),m=f.db.inspection_measurements.filter(m=>m.inspect_point==='target');
            assert.equal(r.statusCode,200,name);assert.deepEqual(strip(f.db.inspections),strip(before),name);
            assert.equal(m.length,1,name);assert.equal(m[0].id,target.id,name);assert.equal(Number(m[0].x1),10,name);assert.equal(m[0].missing_since,null,name);continue;}
        assert.equal(r.statusCode,500,name);assert.match(r.body.error,hold,name);assert.deepEqual(f.db.inspections,before,name);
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

test('12-22 사례: 측정이 붙은 줄의 빈 순번·도면을 채우면 같은 줄로 바꿔 끼운다. 품번도 바뀌거나 후보가 둘이면 멈춘다', async () => {
    const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
    const make = (n, mark, part = 'P') => { const x = withRi(inbound(n, mark, 10, today), 'RI-260714-1'); x[0] = part; return x; };
    for (const [name, next, ok] of [['채움', [make('13', 'D13')], true], ['채우면서 품번 변경', [make('13', 'D13', 'Q')], false], ['후보 둘', [make('13', 'D13'), make('14', 'D14')], false]]) {
        const f = concurrentSyncFixture({ main: true, ledger: ledgerCSV([make('', '')]) });
        assert.equal((await f.request('GET')).statusCode, 200, name);
        const strip = ({ id, ...rest }) => rest, old = structuredClone(f.db.inspections), meas = f.db.inspection_measurements.length;
        f.state.ledger = ledgerCSV(next);
        assert.equal((await f.request('GET')).statusCode, ok ? 200 : 500, name);
        if (!ok) { assert.deepEqual(f.db.inspections, old, name); continue; }
        assert.notEqual(f.db.inspections[0].id, old[0].id);
        assert.deepEqual(f.db.inspections.map(strip), old.map(strip));
        assert.equal(f.db.inspection_measurements.length, meas);
        assert.equal((await f.request('GET')).statusCode, 200, '다음 판도 정상');
    }
});

test('12-24 예림 PR #14 사례: 입고일 공란과 겹침·이미 번호 있던 다른 입고·수량 다름은 채움이 아니다(HOLD, 쓰기 없음)', async () => {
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
        assert.equal((await f.request('GET')).statusCode, ok ? 200 : 500, name);
        assert.equal(f.db.inspections.length, ok ? 2 : old.length, name);
        if (!ok) { assert.deepEqual(f.db.inspections, old, name); assert.deepEqual(f.db.inspection_measurements, meas, name); }
    }
});

test('12-24 사례(RI-261223-30): 측정이 붙은 줄의 순번·도면을 다른 번호로 고치면 같은 줄이다. 다른 칸도 바뀌거나 짝이 여럿이면 멈춘다', async () => {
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
        assert.equal((await f.request('GET')).statusCode, ok ? 200 : 500, name);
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
        assert.notEqual(res.statusCode, 200);
        assert.equal(hasC, false, '실패했는데 신규 C가 남음');
        assert.deepEqual([f.db.inspections, f.db.inspection_measurements], before);
    });
}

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
    test('번호 당김이 아닌 것은 예전처럼 막는다: 11줄 삭제, 7일 지난 줄, 품번까지 바뀐 줄', async () => {
        for (const [d, next] of [[kstDay(), before().slice(0, 6)], [kstDay(-30), after(kstDay(-30))], [kstDay(), after().map(x => { const y = [...x]; y[0] += 'Z'; return y; })]]) {
            const f = await begin(before(d)), had = rows(f); f.state.ledger = ledgerCSV([first(), ...next]); const r = await f.request("GET"); assert.equal(r.statusCode, 500); assert.deepEqual(rows(f), had);
            assert.equal(f.db.inspections.length, had.length);
        }
    });
    test('번호 당김: 내용이 똑같은 줄이 둘이면 어느 줄인지 정하지 않는다', async () => {
        const twin = ri => item(1, ri), f = await begin([twin(pad(1)), twin(pad(2))]); f.state.ledger = ledgerCSV([first(), twin(pad(3)), twin(pad(4))]);
        assert.equal((await f.request('GET')).statusCode, 200); assert.deepEqual(rows(f).filter(x => x[0] === 'C1').map(x => x[1]), [pad(3), pad(4)]);
    });
}
test('번호 당김: 측정이 붙은 줄의 번호가 바뀌면 예전처럼 쓰기 전에 막는다', async () => {
    const a = withRi(inbound('1', 'D1', 10), 'RI-260714-1'); a[2] = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
    const f = concurrentSyncFixture({ main: true, ledger: ledgerCSV([a]) }); assert.equal((await f.request('GET')).statusCode, 200);
    const had = JSON.stringify([f.db.inspections, f.db.inspection_measurements]); f.state.ledger = ledgerCSV([withRi(a, 'RI-260714-2')]);
    assert.equal((await f.request('GET')).statusCode, 500); assert.equal(JSON.stringify([f.db.inspections, f.db.inspection_measurements]), had);
});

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
