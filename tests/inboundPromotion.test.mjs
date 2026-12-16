import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as core from '../src/lib/spcCore.js';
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
    return new Function(...keys,'loadInspections','loadMeasurements','ymd',`${code}\nreturn {buildRows,riYmd,rowsInRange};`)(...keys.map(k=>core[k]),()=>{},()=>{},v=>v);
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
    assert.match(d,/case 'inbound_status': return <InboundItems initialTab="ncr"/);assert.doesNotMatch(d,/NcrInbox|NcrRecords|NcrDetail|qms_test_account/);
    assert.doesNotMatch(source('api/sync-sheets.js'),/MOCK_CSV|가상 Mock/);
    assert.deepEqual(JSON.parse(source('vercel.json')).crons,[{path:'/api/sync-sheets',schedule:'*/10 * * * *'}]);
});
const ledgerUrl='https://docs.google.com/spreadsheets/d/offline-old/export?gid=0&format=csv';
const rawRow=(date='2026-07-13')=>({'업체명':'동일업체접두길게-가상','제품명':'Synthetic','입고일':date,'입고':'100','검사(함수)':'5','부적합':'0','인수검사 보고서 번호':`RI-${date.replaceAll('-','').slice(2)}-1`});
const csv=row=>Object.keys(row).join(',')+'\n'+Object.values(row).join(',');
function syncFixture({main=false,measurementMissing=false,existing=[]}={}) {
    const calls={fetch:0,auth:0,businessWrites:0,monitorWrites:0};
    const client={auth:{getUser:async()=>{calls.auth++;return {data:{user:{id:'offline-actor'}},error:null};}},from:table=>{
        const q={verb:'select',start:0,end:999,select(){return this;},order(){return this;},eq(){return this;},limit(){return this;},range(a,b){this.start=a;this.end=b;return this;},insert(){this.verb='insert';return this;},update(){this.verb='update';return this;},upsert(){this.verb='upsert';return this;},single(){return this.run(true);},then(resolve,reject){return this.run().then(resolve,reject);},async run(single){
            if(this.verb!=='select'){if(table==='sync_logs')calls.monitorWrites++;else{calls.businessWrites++;throw new Error('business writes forbidden in bad-source fixtures');}}
            return {data:single?{id:'offline-log'}:table==='inspections'?existing.slice(this.start,this.end+1):[],error:null};
        }};return q;
    }};
    const env={VITE_SUPABASE_URL:main?'https://zuahpjdsypovxdplxryw.supabase.co':'https://offline.invalid',VITE_SUPABASE_ANON_KEY:'public-placeholder',SUPABASE_SERVICE_ROLE_KEY:'synthetic-noncredential',GOOGLE_SHEETS_CSV_URL:ledgerUrl};
    const fetch=async url=>{calls.fetch++;return String(url).includes('gid=40080222')
        ? {ok:!measurementMissing,status:measurementMissing?400:200,text:async()=>',품번,제품명,검사포인트,측정유형,기준치수,공차상,공차하,X1\nRI-260714-1,P,Synthetic,point,수치,10,1,-1,10'}
        : {ok:true,status:200,text:async()=>csv(rawRow('2026-07-14'))};};
    const code=source('api/sync-sheets.js').replace(/^import .*;$/gm,'').replace('export default','').replaceAll('export ','');
    const mod=new Function('dotenv','fetch','createClient','createHash','process',`${code}\nreturn {handler,buildLedgerRecord,planLedgerSync,prepareMeasurementSnapshot,parseCSV,splitLedgerRows};`)({config(){}},fetch,()=>client,createHash,{env});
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
function originalPlan(items, existing=[], heads=sourceHeader) {
    const f = syncFixture();
    const {ready,pending} = f.splitLedgerRows(f.parseCSV(ledgerCSV(items, heads), true), true);
    const records = ready.map(({row,index})=>f.buildLedgerRecord(row,index));
    return {planned:f.planLedgerSync(records,existing,ledgerUrl,'source'),pending};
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
    const db={sync_logs:[],inspections:[],inspection_measurements:[],defect_category_map:[]};
    const state={value:'10',reverse:false,measurementReads:0,lockedReads:0,ledgerReads:0,mapOps:[]};let nlog=0,nmeasurement=0;
    let resume,signalDelayed;const gate=new Promise(r=>{resume=r;});const delayed=new Promise(r=>{signalDelayed=r;});
    const client={auth:{getUser:async()=>({data:{user:{id:'offline-actor'}}})},from:table=>{
        const q={filters:[],verb:'select',payload:null,start:0,end:Infinity,
            eq(k,v){this.filters.push(r=>r[k]===v);return this;},gt(k,v){this.filters.push(r=>r[k]>v);return this;},in(k,values){this.filters.push(r=>values.includes(r[k]));return this;},
            order(){return this;},limit(n){this.end=n-1;return this;},range(a,b){this.start=a;this.end=b;return this;},select(){return this;},
            insert(p){this.verb='insert';this.payload=p;return this;},update(p){this.verb='update';this.payload=p;return this;},upsert(p){this.verb='upsert';this.payload=p;return this;},
            single(){return this.run(true);},then(resolve,reject){return this.run(false).then(resolve,reject);},async run(single){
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
                const data=hits.slice(this.start,this.end+1).map(r=>({...r}));return {data:single?data[0]:data,count:hits.length,error:null};
            }};return q;
    }};
    const fetch=async url=>{
        if(!String(url).includes('gid=40080222')) {state.ledgerReads++;return {ok:true,status:200,text:async()=>ledger ?? csv(rawRow('2026-07-14'))};}
        state.measurementReads++;if(db.sync_logs.some(r=>r.sheet_gid==='40080222'&&r.status==='running'))state.lockedReads++;
        return {ok:!measurementMissing,status:measurementMissing?400:200,text:async()=>{
            if(emptyMeasurements)return '';
            const records=Array.from({length:800},(_,i)=>`RI-260714-1,P,Synthetic,point${i},수치,10,1,-1,${state.value}`);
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
    const handler=new Function('dotenv','fetch','createClient','createHash','process',`${text};return handler;`)({config(){}},fetch,()=>client,createHash,{env});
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
