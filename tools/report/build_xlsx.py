"""Per-trial Excel workbook from a report data pack.

Usage: python build_xlsx.py <dir> [rows.json]
  <dir> holds pack.json, weather.json and measures.json (the inputs render_report.ts takes);
  rows.json is the ANOVA output render_report.ts writes, used for the Yield sheet summary.
Needs openpyxl. Writes <dir>/<dir>.xlsx with live AVERAGEIFS/COUNTIFS formulas over the Scores sheet.
"""
import json, sys, os, re, datetime, collections
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter
slug=sys.argv[1]; anova=json.load(open(sys.argv[2])) if len(sys.argv)>2 and os.path.exists(sys.argv[2]) else None
pack=json.load(open(f'{slug}/pack.json')); weather=json.load(open(f'{slug}/weather.json')); measures={m['key']:m for m in json.load(open(f'{slug}/measures.json'))}
t=pack['trial']; site=pack.get('site') or {}; d=t.get('design') or {}; trts=pack['treatments'] or []; scores=pack['scores'] or []
people=pack.get('people') or {}; corrections=pack.get('corrections') or []; ops=pack.get('operations') or []; assess=pack.get('assessments') or []
GREEN='007749'; F=Font(name='Arial', size=10); FB=Font(name='Arial', size=10, bold=True); FH=Font(name='Arial', size=10, bold=True, color='FFFFFF'); FT=Font(name='Arial', size=14, bold=True)
HF=PatternFill('solid', fgColor=GREEN); GREY=PatternFill('solid', fgColor='F2F4F2'); YEL=PatternFill('solid', fgColor='FFF2CC')
wrap=Alignment(wrap_text=True, vertical='top')
def plots_of(tr):
    p=(tr.get('components') or {}).get('plots')
    if isinstance(p, dict): return [(int(k), int(v)) for k,v in sorted(p.items(), key=lambda kv: int(kv[0]))]
    if isinstance(p, list): return [(i+1, int(v)) for i,v in enumerate(p)]
    return []
plot_trt={}; plot_rep={}
for tr in trts:
    for rep,p in plots_of(tr): plot_trt[p]=tr['n']; plot_rep[p]=rep
    for p in (tr.get('components') or {}).get('extraPlots') or []:
        if isinstance(p,int): plot_trt.setdefault(p, tr['n']); plot_rep.setdefault(p, 'extra')
tname={tr['n']:tr['name'] for tr in trts}
def mix(v):
    if v is None: return ''
    if isinstance(v, str): return v
    if isinstance(v, list): return ' + '.join(f"{x.get('product','')} {x.get('rate','')} {x.get('unit','')}".strip() for x in v if isinstance(x,dict)) or ''
    if isinstance(v, dict): return ', '.join(f'{k} {x}' for k,x in v.items())
    return str(v)
def hdr(ws, row, cols, widths=None):
    for i,c in enumerate(cols,1):
        cell=ws.cell(row=row, column=i, value=c); cell.font=FH; cell.fill=HF; cell.alignment=Alignment(wrap_text=True, vertical='center')
    if widths:
        for i,w in enumerate(widths,1): ws.column_dimensions[get_column_letter(i)].width=w
def put(ws, r, c, v, font=F, fmt=None, fill=None, al=None):
    cell=ws.cell(row=r, column=c, value=v); cell.font=font
    if fmt: cell.number_format=fmt
    if fill: cell.fill=fill
    if al: cell.alignment=al
    return cell
def dt(s):
    if not s: return None
    try: return datetime.datetime.fromisoformat(s.replace('Z','+00:00')).astimezone(datetime.timezone(datetime.timedelta(hours=10))).replace(tzinfo=None)
    except Exception: return s
wb=Workbook()
# ---------------- Trial sheet
ws=wb.active; ws.title='Trial'
put(ws,1,1,t['name'],FT); put(ws,2,1,'AGnVET Services trial record, exported from the trials database on '+datetime.date.today().isoformat()+'. Every figure here is the database value at export; the database stays the record.',F)
rows=[('Season',t.get('season')),('Status',t.get('status')),('Trial type',t.get('trial_type')),('Crop',t.get('crop')),('Variety',t.get('variety')),('Sown',t.get('sown_date')),('Aim',t.get('aim')),
 ('Site',', '.join(x for x in [site.get('property'),site.get('paddock'),site.get('town')] if x)),('Site GPS',f"{site.get('lat')}, {site.get('lng')}" if site.get('lat') else ''),('Soil / pH',', '.join(str(x) for x in [site.get('soil'),site.get('ph')] if x)),
 ('Design',d.get('type')),('Reps',d.get('reps')),('Grid',mix(d.get('grid'))),('Plot size',mix(d.get('plot'))),('Harvest setting',mix(d.get('harvest'))),('Treatments',len(trts)),('Scores on record',len(scores)),('Corrections on record',len(corrections))]
r=4
for k,v in rows:
    put(ws,r,1,k,FB); put(ws,r,2,v if v is not None else '',F,al=wrap); r+=1
ws.column_dimensions['A'].width=24; ws.column_dimensions['B'].width=110
r+=1; put(ws,r,1,'Operations',FB); r+=1; hdr(ws,r,['Kind','Timing','Date (AEST)','Note','Detail']); r+=1
for o in sorted(ops, key=lambda o:o.get('performed_at') or ''):
    det=o.get('detail') or {}
    put(ws,r,1,o.get('kind')); put(ws,r,2,o.get('timing')); put(ws,r,3,dt(o.get('performed_at')),fmt='yyyy-mm-dd hh:mm'); put(ws,r,4,det.get('note') or '',al=wrap); put(ws,r,5,'; '.join(f'{k}: {mix(v) if not isinstance(v,list) or (v and isinstance(v[0],dict)) else ", ".join(map(str,v))}' for k,v in det.items() if k!='note')[:500],al=wrap); r+=1
r+=1; put(ws,r,1,'Assessment plan',FB); r+=1; hdr(ws,r,['No.','Timing','Measures','Blind']); r+=1
for a in assess:
    put(ws,r,1,a.get('n')); put(ws,r,2,a.get('timing'),al=wrap); put(ws,r,3,', '.join(measures.get(m,{}).get('label',m) for m in (a.get('measures') or [])),al=wrap); put(ws,r,4,'yes' if a.get('blind') else ''); r+=1
for key,title in [('notes','Design and record notes'),('commentary','Agronomist commentary (draft)')]:
    items=d.get(key) or []
    if items:
        r+=1; put(ws,r,1,title,FB); r+=1
        for it in items: put(ws,r,2,it,al=wrap); r+=1
ws.column_dimensions['C'].width=18; ws.column_dimensions['D'].width=60; ws.column_dimensions['E'].width=60
# ---------------- Treatments
ws=wb.create_sheet('Treatments')
extra_keys=[]
for tr in trts:
    for k in (tr.get('components') or {}):
        if k not in ('plots','extraPlots','A','B','aTiming','bTiming','source','perBatchMl','plotsNote','meanControlPct','notes','preEm') and k not in extra_keys: extra_keys.append(k)
cols=['No.','Treatment','Recipe','Application A','Application B','B sprayed?','Plots (rep:plot)','Reps']+extra_keys+['Source']
hdr(ws,1,cols,[6,40,46,40,40,10,30,6]+[16]*len(extra_keys)+[50])
for i,tr in enumerate(trts,2):
    c=tr.get('components') or {}
    put(ws,i,1,tr['n']); put(ws,i,2,tr['name'],FB,al=wrap); put(ws,i,3,tr.get('recipe') or '',al=wrap)
    put(ws,i,4,mix(c.get('A') if 'A' in c else c.get('aTiming')),al=wrap); put(ws,i,5,mix(c.get('B') if 'B' in c else c.get('bTiming')),al=wrap)
    put(ws,i,6,'yes' if tr.get('b_spray') else ''); pl=plots_of(tr); put(ws,i,7,', '.join(f'{rep}:{p}' for rep,p in pl)); put(ws,i,8,len(pl))
    for j,k in enumerate(extra_keys): put(ws,i,9+j,mix(c.get(k)) if not isinstance(c.get(k),(int,float)) else c.get(k))
    put(ws,i,9+len(extra_keys),c.get('source') or '',al=wrap)
ws.freeze_panes='C2'
# ---------------- Plot map
ws=wb.create_sheet('Plot map')
allplots=sorted(plot_trt)
if allplots and max(allplots)>=100:
    rows_=sorted({p//100 for p in allplots}); poss=sorted({p%100 for p in allplots})
    put(ws,1,1,'Plot map: rows down, positions across. Cell = plot number / treatment. Untreated in grey.',FB)
    for j,ps in enumerate(poss,2): put(ws,2,j,f'pos {ps}',FB)
    for i,rw in enumerate(rows_,3):
        put(ws,i,1,f'row {rw}',FB)
        for j,ps in enumerate(poss,2):
            p=rw*100+ps
            if p in plot_trt:
                n=plot_trt[p]; c=put(ws,i,j,f'{p}\nT{n}',al=Alignment(wrap_text=True,horizontal='center',vertical='center'))
                if re.search(r'untreated|check|nil', tname.get(n,''), re.I): c.fill=GREY
        ws.row_dimensions[i].height=30
    for j in range(2,len(poss)+2): ws.column_dimensions[get_column_letter(j)].width=9
else:
    hdr(ws,1,['Plot','Treatment','Name'],[8,10,50])
    for i,p in enumerate(allplots,2): put(ws,i,1,p); put(ws,i,2,f'T{plot_trt[p]}'); put(ws,i,3,tname.get(plot_trt[p],''))
# ---------------- Scores (long)
ws=wb.create_sheet('Scores')
hdr(ws,1,['Assessment','Timing','Recorded (AEST)','Plot','Trt','Treatment','Rep','Measure key','Measure','Unit','Value','Note','Assessor'],[10,34,17,7,6,34,6,18,34,10,10,50,16])
atim={a['n']:a.get('timing') for a in assess}
sc=sorted(scores, key=lambda s:(s['assessment'], s['measure'], s['plot']))
for i,s in enumerate(sc,2):
    m=measures.get(s['measure'],{})
    put(ws,i,1,s['assessment']); put(ws,i,2,atim.get(s['assessment'],'')); put(ws,i,3,dt(s.get('recorded_at')),fmt='yyyy-mm-dd hh:mm'); put(ws,i,4,s['plot']); put(ws,i,5,plot_trt.get(s['plot'],'')); put(ws,i,6,tname.get(plot_trt.get(s['plot']),'')); put(ws,i,7,plot_rep.get(s['plot'],''))
    put(ws,i,8,s['measure']); put(ws,i,9,m.get('label',s['measure'])); put(ws,i,10,m.get('unit','')); put(ws,i,11,s['value'] if s['value'] is None else float(s['value'])); put(ws,i,12,s.get('note') or '',al=wrap); put(ws,i,13,people.get(s.get('assessor') or '',''))
ws.freeze_panes='A2'; ws.auto_filter.ref=f'A1:M{len(sc)+1}'
NS=len(sc)+1
# ---------------- Wide sheet per assessment round
rounds=collections.OrderedDict()
for s in sc: rounds.setdefault(s['assessment'],[]).append(s)
for n,ss in rounds.items():
    ws=wb.create_sheet(f'A{n} by plot')
    meas=list(dict.fromkeys(s['measure'] for s in ss)); plots=sorted({s['plot'] for s in ss})
    put(ws,1,1,f'Assessment {n}: {atim.get(n,"")}',FB)
    hdr(ws,2,['Plot','Trt','Treatment','Rep']+[f"{measures.get(m,{}).get('label',m)} ({measures.get(m,{}).get('unit','')})" for m in meas],[7,6,34,6]+[16]*len(meas))
    val={(s['plot'],s['measure']):s['value'] for s in ss}
    for i,p in enumerate(plots,3):
        put(ws,i,1,p); put(ws,i,2,plot_trt.get(p,'')); put(ws,i,3,tname.get(plot_trt.get(p),''),al=wrap); put(ws,i,4,plot_rep.get(p,''))
        for j,m in enumerate(meas,5):
            v=val.get((p,m)); put(ws,i,j,None if v is None else float(v))
    ws.freeze_panes='E3'
# ---------------- Treatment means (formulas over Scores)
ws=wb.create_sheet('Treatment means')
put(ws,1,1,'Treatment means by assessment and measure. Each mean is an AVERAGEIFS over the Scores sheet (n = plots scored), so it follows any value corrected there. Yield means are on the Yield sheet.',FB)
r=3
for n,ss in rounds.items():
    meas=[m for m in dict.fromkeys(s['measure'] for s in ss) if m not in ('plot_weight_kg','grain_moisture_pct','harvest_area_m2')]
    if not meas: continue
    put(ws,r,1,f'Assessment {n}: {atim.get(n,"")}',FB); r+=1
    cols=['Trt','Treatment']
    for m in meas: cols+= [f"{measures.get(m,{}).get('label',m)} mean", 'n']
    hdr(ws,r,cols); r+=1
    for tr in trts:
        put(ws,r,1,tr['n']); put(ws,r,2,tr['name'],al=wrap)
        for j,m in enumerate(meas):
            c=3+2*j
            put(ws,r,c,f'=IFERROR(AVERAGEIFS(Scores!$K$2:$K${NS},Scores!$A$2:$A${NS},{n},Scores!$H$2:$H${NS},"{m}",Scores!$E$2:$E${NS},{tr["n"]}),"")',fmt='0.00')
            put(ws,r,c+1,f'=COUNTIFS(Scores!$A$2:$A${NS},{n},Scores!$H$2:$H${NS},"{m}",Scores!$E$2:$E${NS},{tr["n"]})')
        r+=1
    r+=1
ws.column_dimensions['A'].width=6; ws.column_dimensions['B'].width=36
for j in range(3,3+2*12): ws.column_dimensions[get_column_letter(j)].width=14 if j%2 else 5
# ---------------- Yield
buckets=[s for s in scores if s['measure']=='plot_weight_kg']
if buckets:
    ws=wb.create_sheet('Yield')
    h=d.get('harvest') or {}; plot=d.get('plot') or {}
    area_default=h.get('areaM2') or ((h.get('cutWidthM') or plot.get('widthM') or 0)*(h.get('lengthM') or plot.get('lengthM') or 0)) or plot.get('areaM2') or 24
    crop=(t.get('crop') or '').lower(); std=h.get('moistureStdPct') or (8 if 'canola' in crop else 12.5)
    put(ws,1,1,'Yield derived from bucket weight: t/ha = kg × (100 − moisture) ÷ (100 − standard) × 10 ÷ harvested m². Inputs in blue are database values; the bucket weight is the record.',FB)
    put(ws,2,1,'Harvested area default (m²)',FB); put(ws,2,3,area_default,Font(name='Arial',size=10,color='0000FF'),fill=YEL); put(ws,2,4,'from the trial harvest setting' + (' (per-plot area overrides below)' if any(s['measure']=='harvest_area_m2' for s in scores) else ''))
    put(ws,3,1,'Moisture standard (%)',FB); put(ws,3,3,std,Font(name='Arial',size=10,color='0000FF'),fill=YEL); put(ws,3,4,'receival standard the weights are corrected to')
    hdr(ws,5,['Plot','Trt','Treatment','Rep','Bucket kg','Moisture %','Area m²','Yield t/ha','Set aside','Why'],[7,6,34,6,10,10,9,10,10,60])
    moist={s['plot']:s['value'] for s in scores if s['measure']=='grain_moisture_pct'}; area={s['plot']:s['value'] for s in scores if s['measure']=='harvest_area_m2'}
    real={s['plot']:s['value'] for s in scores if s['measure']=='yield_t_ha'}
    rein=[c for c in corrections if c['kind']=='reinstate']
    def active_excl(p):
        for c in corrections:
            if c['kind']=='exclude' and c['plot']==p and (not c.get('measure') or c['measure'] in ('plot_weight_kg','yield_t_ha')):
                if not any(x['plot']==p and (not x.get('measure') or x['measure']==c.get('measure')) and (x.get('made_at') or '')>=(c.get('made_at') or '') for x in rein): return c['reason']
        for p2 in d.get('outPlots') or []:
            if p2==p: return 'design outPlots'
        return None
    r=6
    for s in sorted(buckets, key=lambda s:s['plot']):
        p=s['plot']; ex=active_excl(p)
        put(ws,r,1,p); put(ws,r,2,plot_trt.get(p,'')); put(ws,r,3,tname.get(plot_trt.get(p),''),al=wrap); put(ws,r,4,plot_rep.get(p,''))
        put(ws,r,5,float(s['value']),Font(name='Arial',size=10,color='0000FF'),fmt='0.00'); mv=moist.get(p); put(ws,r,6,None if mv is None else float(mv),Font(name='Arial',size=10,color='0000FF'),fmt='0.0')
        av=area.get(p); put(ws,r,7,float(av) if av is not None else f'=$C$2',Font(name='Arial',size=10,color='0000FF' if av is not None else '000000'),fmt='0.0')
        if p in real: put(ws,r,8,float(real[p]),Font(name='Arial',size=10,color='0000FF'),fmt='0.00')
        else: put(ws,r,8,f'=IF(F{r}="",E{r}*10/G{r},E{r}*(100-F{r})/(100-$C$3)*10/G{r})',fmt='0.00')
        put(ws,r,9,'yes' if ex else ''); put(ws,r,10,(ex or s.get('note') or '')[:300],al=wrap); r+=1
    last=r-1; r+=1
    put(ws,r,1,'Treatment yield means (plots set aside are left out)',FB); r+=1
    hdr(ws,r,['Trt','Treatment','Mean t/ha','n','SD']); r+=1
    for tr in trts:
        put(ws,r,1,tr['n']); put(ws,r,2,tr['name'],al=wrap)
        put(ws,r,3,f'=IFERROR(AVERAGEIFS($H$6:$H${last},$B$6:$B${last},{tr["n"]},$I$6:$I${last},""),"")',fmt='0.00')
        put(ws,r,4,f'=COUNTIFS($B$6:$B${last},{tr["n"]},$I$6:$I${last},"")')
        put(ws,r,5,f'=IFERROR(SQRT((SUMPRODUCT(($B$6:$B${last}={tr["n"]})*($I$6:$I${last}="")*($H$6:$H${last})^2)-D{r}*C{r}^2)/(D{r}-1)),"")',fmt='0.00'); r+=1
    if anova:
        r+=1; put(ws,r,1,'RCBD ANOVA on yield, computed by the office report tool at export (not a spreadsheet formula)',FB); r+=1
        for k,lab in [('f','F (treatments)'),('lsd','LSD 5% between treatments (t/ha)'),('cv','CV %'),('dfErr','Error df'),('grand','Trial mean t/ha'),('unt','Untreated mean t/ha'),('untN','Untreated plots')]:
            if anova.get(k) is not None: put(ws,r,2,lab); put(ws,r,3,round(float(anova[k]),3)); r+=1
    ws.freeze_panes='E6'
# ---------------- Corrections
ws=wb.create_sheet('Corrections')
hdr(ws,1,['Made (AEST)','Plot','Kind','Measure','Old value','New value','Original trt','Effective trt','Reason','By'],[17,7,10,18,10,10,10,10,90,16])
for i,c in enumerate(sorted(corrections, key=lambda c:c.get('made_at') or ''),2):
    put(ws,i,1,dt(c.get('made_at')),fmt='yyyy-mm-dd hh:mm'); put(ws,i,2,c['plot']); put(ws,i,3,c['kind']); put(ws,i,4,c.get('measure') or ''); put(ws,i,5,c.get('old_value')); put(ws,i,6,c.get('new_value')); put(ws,i,7,c.get('original_t')); put(ws,i,8,c.get('effective_t')); put(ws,i,9,c.get('reason') or '',al=wrap); put(ws,i,10,people.get(c.get('made_by') or '',''))
ws.freeze_panes='A2'
# ---------------- Weather
ws=wb.create_sheet('Weather')
hdr(ws,1,['Date','Source','Min °C','Max °C','Rain mm'],[12,22,8,8,8])
put(ws,1,7,'silo-grid = SILO 5 km grid (9am-to-9am rain day). logger:<station> = on-site weather station, midnight-to-midnight day.',F)
for i,w in enumerate(weather,2):
    put(ws,i,1,datetime.date.fromisoformat(w['date']),fmt='yyyy-mm-dd'); put(ws,i,2,w['source']); put(ws,i,3,None if w['min_temp'] is None else float(w['min_temp'])); put(ws,i,4,None if w['max_temp'] is None else float(w['max_temp'])); put(ws,i,5,None if w['rain'] is None else float(w['rain']))
ws.freeze_panes='A2'
if weather:
    put(ws,2,7,'Rain total, SILO (mm)',FB); put(ws,2,9,f'=SUMIFS(E2:E{len(weather)+1},B2:B{len(weather)+1},"silo-grid")',fmt='0.0')
    put(ws,3,7,'Rain total, logger (mm)',FB); put(ws,3,9,f'=SUMIFS(E2:E{len(weather)+1},B2:B{len(weather)+1},"logger*")',fmt='0.0')
# ---------------- Photos
ph=pack.get('photos') or {}
if ph:
    ws=wb.create_sheet('Photos'); hdr(ws,1,['Plot','Trt','Photos in app'],[8,6,14])
    for i,(p,n) in enumerate(sorted(ph.items(), key=lambda kv:int(kv[0])),2): put(ws,i,1,int(p)); put(ws,i,2,plot_trt.get(int(p),'')); put(ws,i,3,n)
for w in wb.worksheets:
    for row in w.iter_rows():
        for c in row:
            if c.font is None or c.font.name!='Arial': c.font=Font(name='Arial', size=c.font.size if c.font else 10, bold=c.font.bold if c.font else False, color=c.font.color if c.font else None)
out=f'{slug}/{slug}.xlsx'; wb.save(out); print('wrote', out, [w.title for w in wb.worksheets])
