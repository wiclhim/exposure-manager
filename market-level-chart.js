(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.MarketLevelChart=api;})(globalThis,()=>{
  'use strict';
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fmt=value=>Number(value).toLocaleString('zh-TW',{minimumFractionDigits:2,maximumFractionDigits:2});
  const validDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
  function startDate(end,months){
    const cutoff=new Date(end+'T00:00:00Z');
    if(months===12)cutoff.setUTCDate(cutoff.getUTCDate()-364);
    else {
      const day=cutoff.getUTCDate();
      cutoff.setUTCDate(1);
      cutoff.setUTCMonth(cutoff.getUTCMonth()-months);
      const last=new Date(Date.UTC(cutoff.getUTCFullYear(),cutoff.getUTCMonth()+1,0)).getUTCDate();
      cutoff.setUTCDate(Math.min(day,last));
    }
    return cutoff.toISOString().slice(0,10);
  }
  function series(rows,quote){
    const byDate=new Map();
    for(const row of Array.isArray(rows)?rows:[]){
      const date=typeof row?.date==='string'?row.date.slice(0,10):'';
      if(validDate(date)&&Number.isFinite(Number(row.close))&&Number(row.close)>0)byDate.set(date,{date,close:Number(row.close),...(row.isQuote?{isQuote:true}:{})});
    }
    const last=[...byDate.keys()].sort().at(-1),date=typeof quote?.date==='string'?quote.date.slice(0,10):'';
    if(validDate(date)&&Number.isFinite(Number(quote.price))&&Number(quote.price)>0&&(!last||date>=last))byDate.set(date,{date,close:Number(quote.price),isQuote:true});
    return [...byDate.values()].sort((a,b)=>a.date.localeCompare(b.date));
  }
  function dateWindow(days,...dates){
    const calendar=[...new Set(dates.flat().filter(validDate))].sort(),to=calendar.at(-1);
    if(!to||![60,120,252].includes(days))return null;
    const annualStart=startDate(to,12),visible=calendar.filter(date=>date>=annualStart).slice(-days);
    return {from:visible[0],to};
  }
  function dateAxis(width,from,to){
    // One left column for both scales, with just enough room for the last marker on the right.
    const w=Math.max(220,Math.round(Number(width)||600)),left=64,right=w-5;
    const start=Date.parse(from+'T00:00:00Z'),span=Date.parse(to+'T00:00:00Z')-start;
    const x=date=>span?left+(Date.parse(date+'T00:00:00Z')-start)/span*(right-left):right;
    const middle=new Date(start+span/2).toISOString().slice(0,10);
    const ticks=new Set(w<310?[from,to]:[from,middle,to]);
    const labels=y=>[...ticks].map(date=>`<text x="${x(date)}" y="${y}" text-anchor="${date===to?'end':date===from?'start':'middle'}">${date.slice(5).replace('-','/')}</text>`).join('');
    return {w,left,right,x,labels};
  }
  function geometry(data,high,width,from,to){
    const height=218,top=12,bottom=185;
    const ratios=data.map(row=>row.close/high),floor=Math.min(.7,...ratios)-.015,ceiling=Math.max(1,...ratios)+.025;
    const y=value=>top+(ceiling-value)/(ceiling-floor)*(bottom-top);
    return {...dateAxis(width,from,to),height,top,bottom,floor,y};
  }
  function render({rows,high,days=60,label,unit,width,from,to,calendar=[]}){
    const data=series(rows).filter(row=>(!validDate(from)||row.date>=from)&&(!validDate(to)||row.date<=to));
    if(!data.length||!Number.isFinite(high)||high<=0)return '';
    from=validDate(from)?from:data[0].date;to=validDate(to)?to:data.at(-1).date;
    const {w,height,left,right,top,bottom,floor,labels,x,y}=geometry(data,high,width,from,to);
    let svg=[[1,.9,'#E4EFE9'],[.9,.8,'#F5ECD7'],[.8,floor,'#F4E2E4']].map(([upper,lower,color])=>`<rect x="0" y="${y(upper)}" width="${w}" height="${y(lower)-y(upper)}" fill="${color}"/>`).join('');
    [1,.9,.8].forEach(ratio=>{
      const level=y(ratio);
      svg+=`<line x1="${left}" x2="${right}" y1="${level}" y2="${level}" stroke="#A8A49B" stroke-dasharray="4 4"/>
        <g text-anchor="end" transform="translate(${left-7} ${level})">
          <text y="-3" font-weight="600">${Math.round((ratio-1)*100)}%</text>
          <text y="11">${fmt(high*ratio)}</text>
        </g>`;
    });
    const tradingDates=[...new Set([...calendar.filter(validDate),...data.map(row=>row.date)])].sort();
    const positions=new Map(tradingDates.map((date,i)=>[date,i])),segments=[];
    data.forEach((row,i)=>{if(!i||positions.get(row.date)-positions.get(data[i-1].date)>1)segments.push([]);segments.at(-1).push(row);});
    for(const segment of segments)svg+=`<polyline points="${segment.map(row=>`${x(row.date)},${y(row.close/high)}`).join(' ')}" fill="none" stroke="#2D3A3E" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    data.forEach(row=>{svg+=`<circle cx="${x(row.date)}" cy="${y(row.close/high)}" r="7" fill="transparent"><title>${esc(row.date)} · ${fmt(row.close)} ${esc(unit)} · 距高點 ${((row.close/high-1)*100).toFixed(2)}%${row.isQuote?' · 永豐報價':''}</title></circle>`;});
    const last=data.at(-1);svg+=`<circle cx="${x(last.date)}" cy="${y(last.close/high)}" r="4" fill="#2B6E5B" stroke="#FDFCFA" stroke-width="1.5" pointer-events="none"/>`;
    svg+=labels(209);
    svg+=`<line data-market-guide x1="${x(last.date)}" x2="${x(last.date)}" y1="${top}" y2="${bottom}" class="market-date-guide"/><circle data-market-selected cx="${x(last.date)}" cy="${y(last.close/high)}" r="4" class="market-selected-point"/>`;
    const dates=tradingDates.filter(date=>date>=from&&date<=to),byDate=new Map(data.map(row=>[row.date,row]));
    dates.forEach((date,i)=>{
      const l=i?(x(dates[i-1])+x(date))/2:left,r=i===dates.length-1?right:(x(date)+x(dates[i+1]))/2,row=byDate.get(date);
      svg+=`<rect data-market-date="${date}" x="${l}" y="${top}" width="${r-l}" height="${bottom-top}" fill="transparent"><title>${date} · ${row?`${fmt(row.close)} ${esc(unit)}`:'未提供當日資料'}</title></rect>`;
    });
    return `<svg viewBox="0 0 ${w} ${height}" role="img" data-from="${from}" data-to="${to}" aria-label="${esc(label)} ${days===252?'近一年':`近${days}天`}走勢與回檔區間"><title>${esc(label)} ${from} — ${to} 走勢與回檔區間</title>${svg}</svg>`;
  }
  function createInspector({cursor,reading}){
    const charts=[],readings=[];
    let dates=[],selectedDate=null,domain=null;
    function inspect(index){
      if(!dates.length||!Number.isFinite(index))return;
      const i=Math.max(0,Math.min(dates.length-1,Math.round(index))),date=dates[i];
      selectedDate=i===dates.length-1?null:date;
      const values=charts.map(({chart,options,byDate,plot})=>{
        const row=byDate.get(date),guide=chart.querySelector('[data-market-guide]'),dot=chart.querySelector('[data-market-selected]');
        if(guide&&plot){guide.setAttribute('x1',plot.x(date));guide.setAttribute('x2',plot.x(date));}
        if(dot){dot.setAttribute('visibility',row?'visible':'hidden');if(row&&plot){dot.setAttribute('cx',plot.x(date));dot.setAttribute('cy',plot.y(row.close/options.high));}}
        return `${options.label} ${row?`${fmt(row.close)} ${options.unit}（距近一年高點 ${((row.close/options.high-1)*100).toFixed(2)}%）${row.isQuote?' · 永豐報價':''}`:'未提供當日資料'}`;
      });
      for(const {label,unit,read,onSelect} of readings){
        const row=read(date);
        values.push(`${label} ${row?`${fmt(row.close)} ${unit}`:'未提供當日資料'}`);
        onSelect(date,row);
      }
      const text=`${date}｜${values.join('｜')}`;
      cursor.value=i;reading.textContent=text;cursor.setAttribute('aria-valuetext',text);
    }
    function updateSelection(){
      dates=domain?[...new Set(charts.filter(item=>item.plot).flatMap(item=>[...(item.options.calendar||[]).filter(validDate),...item.byDate.keys()]))].sort().filter(date=>date>=domain.from&&date<=domain.to):[];
      cursor.disabled=!dates.length;cursor.max=Math.max(0,dates.length-1);
      if(!dates.length){selectedDate=null;cursor.value=0;reading.textContent='取得資料後，可拖曳查看日期。';cursor.setAttribute('aria-valuetext',reading.textContent);return;}
      const index=dates.indexOf(selectedDate);inspect(index<0?dates.length-1:index);
    }
    function selectDate(date){const index=dates.indexOf(date);if(index>=0)inspect(index);}
    function selectPoint(event){const point=event.target.closest('[data-market-date]');if(point)selectDate(point.dataset.marketDate);}
    cursor.addEventListener('input',event=>inspect(Number(event.target.value)));
    function addChart({chart,label,unit}){
      const state={chart,options:{label,unit},byDate:new Map(),plot:null};charts.push(state);
      chart.addEventListener('click',selectPoint);chart.addEventListener('pointermove',selectPoint);
      return {render(next){
        const options={...state.options,...next};state.options=options;
        const data=series(options.rows).filter(row=>(!validDate(options.from)||row.date>=options.from)&&(!validDate(options.to)||row.date<=options.to)),svg=render(options);
        chart.innerHTML=svg||`<p class="empty-cell">${esc(options.emptyMessage||'此區間尚無已儲存的收盤走勢。')}</p>`;
        state.byDate=new Map(data.map(row=>[row.date,row]));
        state.plot=svg?geometry(data,options.high,options.width,options.from||data[0].date,options.to||data.at(-1).date):null;
        if(svg)domain={from:options.from||data[0].date,to:options.to||data.at(-1).date};
        updateSelection();
      }};
    }
    function addReading(config){readings.push(config);updateSelection();}
    return {addChart,addReading,selectDate,refresh:updateSelection};
  }
  return {render,startDate,series,dateWindow,dateAxis,validDate,createInspector};
});
