#!/usr/bin/env python3
"""Representative student metrics and pending links, real CSS, no HTTP/DB.
Extract the two unchanged-shape template fragments; fill only fixture values.
"""
import os, re, sys
from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parent.parent
css='\n'.join((root/'public/workspace'/p).read_text() for p in ['vendor/bootstrap-5.3.9/bootstrap.min.css','workspace.css','pages.css'])
template=(root/'views/admin/students/detail.handlebars').read_text()
fragment=re.search(r'<nav class="stu-metrics".*?</nav>\s*<details class="ws-sheet stu-notice".*?</details>',template,re.S).group()
fragment=re.sub(r'\{\{#if \w+\}\}(.*?)\{\{/if\}\}',lambda m:m.group(1) if m.group(1)=='open' else '',fragment)
values={'currentCourses.length':'12','pendingMakeups':'123456','pendingCount':'123456','absenceDecisions':'123456','compensationReview':'123456','balanceText':'NT$ 123,456,789','courseUrl':'#courses','makeupUrl':'#makeup','attendanceUrl':'#attendance','absenceDecisionUrl':'#unreviewed','compensationReviewUrl':'#review','billingUrl':'#billing'}
for key,value in values.items():fragment=fragment.replace('{{'+key+'}}',value)
assert '{{' not in fragment
html=f'<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>{css}</style><body class="ws"><main class="ws-main"><div class="stu-scope"><div class="ws-content stu-workspace"><h1>學生詳細資料</h1>{fragment}</div></div></main></body></html>'
out=Path(sys.argv[1]) if len(sys.argv)>1 else None
if out:out.mkdir(parents=True,exist_ok=True)
with sync_playwright() as p:
 browser=p.chromium.launch(**({'executable_path':os.environ['CHROMIUM_PATH']} if 'CHROMIUM_PATH' in os.environ else {}))
 page=browser.new_page(viewport={'width':390,'height':900});page.set_content(html)
 for width in (320,375,390,430,768,1024,1440):
  page.set_viewport_size({'width':width,'height':900})
  assert page.evaluate('document.documentElement.scrollWidth')<=width+1
  assert page.locator('.stu-task-links a').count()==5
  assert page.locator('.stu-task-links a').evaluate_all('(els)=>els.every(e=>e.getBoundingClientRect().height>=44&&e.getBoundingClientRect().right<=innerWidth+1)')
  assert page.locator('a[href="#unreviewed"]').is_visible() and page.locator('a[href="#review"]').is_visible()
  if out and width in (390,1440):page.screenshot(path=str(out/f'makeup-summary-{width}.png'),full_page=True)
  print(f'PASS {width}px, no overflow, five visible task links >=44px')
 page.locator('summary').click();assert not page.locator('.stu-task-links').is_visible();page.locator('summary').click();assert page.locator('.stu-task-links').is_visible()
 browser.close()
