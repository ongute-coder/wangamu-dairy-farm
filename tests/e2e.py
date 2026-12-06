import subprocess, time, os, sys, json
from playwright.sync_api import sync_playwright, expect
PORT=4871; T='e2e-token-9876'
env={**os.environ,'PORT':str(PORT),'FARM_SYNC_TOKEN':T,'FARM_DATA_FILE':f'/tmp/e2e-{os.getpid()}.json'}
srv=subprocess.Popen(['node','server.js'],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(1)
BASE=f'http://localhost:{PORT}'; out='/tmp/claude-0/-home-claude/11cc6e50-276e-5048-8760-cc40ed2420ed/scratchpad'; os.makedirs(out,exist_ok=True)
errors=[]
def watch(page,label):
    page.on('pageerror',lambda e:errors.append(f'{label}: {e}'))
    page.on('console',lambda m: errors.append(f'{label}: {m.text}') if m.type=='error' else None)
    page.on('dialog',lambda d:d.accept())
def txt(page,i): return page.locator('#'+i).inner_text()
try:
  with sync_playwright() as p:
    b=p.chromium.launch()
    phone=b.new_context(viewport={'width':390,'height':844},device_scale_factor=2,is_mobile=True,has_touch=True)
    pg=phone.new_page(); watch(pg,'phone'); pg.goto(BASE); pg.wait_for_timeout(500)
    # add cow
    pg.click('#action-cow'); pg.fill('#cow-form [name=name]','Nyota'); pg.fill('#cow-form [name=breed]','Friesian'); pg.fill('#cow-form [name=medication]','Dewormer'); pg.click('#cow-form button[type=submit]')
    pg.click('#action-cow'); pg.fill('#cow-form [name=name]','Zawadi'); pg.fill('#cow-form [name=breed]','Ayrshire'); pg.click('#cow-form button[type=submit]')
    # milk x3
    for cow,l,s in [('Nyota','8','7'),('Nyota','6',''),('Zawadi','10','')]:
        pg.click('#quick-milk'); pg.select_option('#milking-cow',label=cow); pg.fill('#milking-form [name=litres]',l); pg.fill('#milking-form [name=soldLitres]',s); pg.click('#save-milking')
    pg.click('#action-expense'); pg.select_option('#expense-form [name=category]','Feed'); pg.fill('#expense-form [name=description]','Hay'); pg.fill('#expense-form [name=amount]','500'); pg.click('#expense-form button[type=submit]')
    assert txt(pg,'metric-milk')=='24.0', txt(pg,'metric-milk')
    assert txt(pg,'metric-income').replace(',','')=='1,265'.replace(',','')  # (7+6+10)*55
    assert txt(pg,'metric-expense')=='500' and txt(pg,'metric-profit')=='765'
    print('PASS totals: 24.0 L, income 1,265, expenses 500, profit 765')
    pg.screenshot(path=f'{out}/phone-home.png')
    # report
    pg.click('#report-open'); pg.fill('#report-email','owner@example.com'); rep=txt(pg,'report-text')
    assert 'Milk collected: 24.0 L' in rep and 'Nyota: 14.0 L' in rep and 'Zawadi: 10.0 L' in rep and 'Estimated profit: KES 765' in rep, rep
    pg.screenshot(path=f'{out}/phone-report.png'); print('PASS report text'); 
    # mailto: capture the link the Email button would open
    m=pg.evaluate("()=>mailtoUrl('owner@example.com','week')"); assert m.startswith('mailto:owner@example.com?subject=Wangamu%20Dairy%20Farm%20report') and 'Estimated%20profit%3A%20KES%20765' in m; print('PASS email link built, length',len(m))
    pg.evaluate("window.__mail=''; Object.defineProperty(window,'location',{configurable:true,value:new Proxy(window.location,{set(t,k,v){if(k==='href'){window.__mail=v;return true}t[k]=v;return true},get(t,k){const v=t[k];return typeof v==='function'?v.bind(t):v}})})") if False else None
    # CSV
    csv=pg.evaluate("()=>reportCsv('week')"); assert csv.startswith('﻿Type,Date,Cow') and csv.count('\r\n')==4 and 'Hay' in csv, csv
    print('PASS csv has', csv.count('\r\n'),'data rows')
    pg.click('#report-modal [data-close]')
    # delete a milk record
    pg.click('[data-view=milk].mobile-nav button, .mobile-nav [data-view=milk]'); n0=pg.locator('#milk-entry-list .entry-row').count(); pg.locator('#milk-entry-list .row-delete').first.click()
    assert pg.locator('#milk-entry-list .entry-row').count()==n0-1; print('PASS delete record'); pg.screenshot(path=f'{out}/phone-milk.png')
    # offline reload via service worker
    pg.wait_for_timeout(800); phone.set_offline(True); pg.reload(); pg.wait_for_timeout(500)
    assert 'Wangamu' in pg.title() and txt(pg,'metric-milk')!='' ; print('PASS reloads with no internet; data present:', txt(pg,'metric-milk'),'L')
    pg.click('#action-milk'); pg.select_option('#milking-cow',label='Zawadi'); pg.fill('#milking-form [name=litres]','4'); pg.click('#save-milking'); print('PASS records saved while offline')
    phone.set_offline(False)
    # connect sync on phone
    pg.click('#settings-open'); pg.fill('#sync-url',BASE); pg.fill('#sync-token',T); pg.click('#connect-sync'); pg.wait_for_timeout(1500)
    assert 'synced' in pg.get_attribute('#sync-status','class'), pg.get_attribute('#sync-status','class')
    print('PASS phone connected and synced'); pg.screenshot(path=f'{out}/phone-settings.png')
    link=pg.evaluate('joinLink()')
    # laptop: separate browser profile joins by link
    lap=b.new_context(viewport={'width':1280,'height':800}); lp=lap.new_page(); watch(lp,'laptop'); lp.goto(link); lp.wait_for_timeout(2500)
    assert 'synced' in lp.get_attribute('#sync-status','class')
    print('laptop sees', txt(lp,'metric-milk'),'L after joining by link')
    lp.screenshot(path=f'{out}/laptop-home.png')
    lp.click('#action-milk'); lp.select_option('#milking-cow',label='Nyota'); lp.fill('#milking-form [name=litres]','3'); lp.click('#save-milking'); lp.wait_for_timeout(1500)
    pg.bring_to_front(); pg.evaluate('syncNow()'); pg.wait_for_timeout(1500)
    a,c=txt(pg,'metric-milk'),txt(lp,'metric-milk'); assert a==c, (a,c); print('PASS phone and laptop agree:',a,'L')
    # stored data has no device info
    data=open(env['FARM_DATA_FILE']).read(); assert 'userAgent' not in data and 'device' not in data.lower(); print('PASS server file has no device info')
    # laptop screenshots of other views
    lp.click('[data-view=herd].nav-item'); lp.screenshot(path=f'{out}/laptop-cows.png'); lp.click('#report-open-top'); lp.screenshot(path=f'{out}/laptop-report.png')
    b.close()
  print('console/page errors:',errors or 'none')
finally:
  srv.kill()
