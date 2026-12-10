'use strict';
const fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path');
const study=require('../strategy-study-engine'),benchmark=require('../benchmark-trend');
const labels={current:'現有整合／分段',currentFast:'現有整合／快降',ma120Core:'0050 MA120／Beta上限1',ma120Base:'0050 MA120／基準Beta',combinedCore:'整合MA120／Beta上限1',combinedBase:'整合MA120／跌破歸零',combinedHalf:'整合MA120／半曝險快降',combinedHalfGradual:'整合MA120／半曝險分段'};
function run(source,root){
 fs.mkdirSync(root,{recursive:true});
 const designFile=fs.existsSync(path.join(root,'design.json'))?path.join(root,'design.json'):path.join(__dirname,'../ma120-design.json');
 const raw=fs.readFileSync(source),design=JSON.parse(fs.readFileSync(designFile,'utf8'));
 if(crypto.createHash('sha256').update(raw).digest('hex')!==design.sourceSha256)throw Error('Fixed source hash changed');
 if(fs.existsSync(path.join(root,'result.json')))throw Error('Do not overwrite research results');
 const data=JSON.parse(raw),base=design.baseline,rows=benchmark.decorate(study.align(data.IX0001,data['0050'],data['00631L']),data['0050'],base);
 const start=rows.findIndex((r,i)=>i>0&&rows[i-1].studyReady&&rows[i-1].benchmark?.above!=null),end=rows.length,split=start+Math.floor((end-start)*.6);
 if(end-start<500)throw Error('Common history insufficient');
 const simulate=(c,from,to,cost=1,initial=base)=>({...study.simulate(rows,c.target,from,to,base,cost,c.execution,initial),id:c.id,name:labels[c.id]});
 const train=design.candidates.map(c=>simulate(c,start,split));const old=train[0];
 const eligible=train.slice(1).filter(r=>r.totalReturn>0&&r.maxDrawdown<=old.maxDrawdown&&r.calmar>=old.calmar);
 const selected=eligible.sort((a,b)=>b.calmar-a.calmar||a.turnover-b.turnover)[0]||old;
 const choice={selectedAt:new Date().toISOString(),candidate:design.candidates.find(c=>c.id===selected.id),trainingQualified:eligible.length>0,trainingMetrics:(({curve,tradeLog,...m})=>m)(selected)};
 fs.writeFileSync(path.join(root,'selection.json'),JSON.stringify(choice,null,2)+'\n');
 const test=design.candidates.map(c=>simulate(c,split,end));const stress=design.candidates.map(c=>simulate(c,split,end,2));
 const wins=(a,b)=>a.totalReturn>0&&a.maxDrawdown<=b.maxDrawdown&&a.calmar>=b.calmar;
 const passed=choice.trainingQualified&&wins(test.find(c=>c.id===selected.id),test[0])&&wins(stress.find(c=>c.id===selected.id),stress[0]);
 const initialSensitivity=[1,1.6].map(initial=>({initialBeta:initial,rows:[design.candidates[0],choice.candidate].map(c=>simulate(c,split,end,1,initial))}));
 const coreOnly=study.simulate(rows,'constant',split,end,1,1,'gradual',1);
 const result={createdAt:new Date().toISOString(),design,selection:choice,selectedId:selected.id,passed,baseline:base,train,test,stress,initialSensitivity,benchmark0050:coreOnly,firstDate:rows[0].date,splitDate:rows[split].date,asOf:rows.at(-1).date,observations:end-start,
  recommendedMode:passed?choice.candidate.target:'off',recommendedExecution:passed?choice.candidate.execution:'gradual',independentOutOfSample:false,
  methodology:'共同Beta1.30初始配置；昨日已完成日線、今日收盤成交、隔日起承擔報酬。0050/00631L/現金、Beta1/2配置近似，買進0.1925%、賣出0.2925%。不是使用者真實持股績效。資料已觀察，後段只否決先選配方，不重選。'};
 fs.writeFileSync(path.join(root,'result.json'),JSON.stringify(result,null,2)+'\n');
 const compact=x=>x.map(({curve,tradeLog,...m})=>m);
 const report={...result,train:compact(train),test:compact(test),stress:compact(stress),initialSensitivity:initialSensitivity.map(x=>({...x,rows:compact(x.rows)})),benchmark0050:compact([coreOnly])[0]};
 fs.writeFileSync(path.join(root,'report.json'),JSON.stringify(report,null,2)+'\n');
 console.log(JSON.stringify({selected:selected.id,passed,splitDate:result.splitDate,asOf:result.asOf,train:compact(train),test:compact(test)},null,2));
 return result;
}
module.exports={run};
if(require.main===module){if(!process.argv[2]||!process.argv[3])throw Error('source-json and fixed-design-directory required');run(process.argv[2],process.argv[3]);}
