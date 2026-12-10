"""Chromium test of actual client JS with in-memory synthetic transport and representative form.
No HTTP app, database, actual student data, or browser navigation. Usage: python scripts/student-photo-retry-smoke.py [screenshots-dir]
"""
import base64
import os
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parent.parent / 'public/workspace'
PNG=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j9l8AAAAASUVORK5CYII=')
TOKEN='a'*64
CSS='\n'.join((ROOT/p).read_text() for p in ['vendor/bootstrap-5.3.9/bootstrap.min.css','workspace.css','pages.css'])

def html(edit=False):
    action='/admin/students/7?_method=PUT' if edit else '/admin/students'
    return f'''<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>{CSS}</style></head><body class="ws"><main class="ws-main"><div class="stu-scope"><h1>學生資料（合成測試）</h1><form class="ws-form stu-profile-form" data-student-dirty action="{action}" method="POST" enctype="multipart/form-data"><input type="hidden" name="_csrf" value="fixture-csrf">{'<input name="version" type="hidden" value="4">' if edit else ''}<div data-student-retry-notice aria-live="polite"></div><div data-student-photo class="stu-photo-panel"><div class="stu-avatar stu-photo-frame"><img class="stu-avatar-default" data-student-photo-placeholder alt=""><img class="stu-avatar-photo" data-student-photo-image hidden></div><div class="stu-field"><label for="image">照片（選填）</label><input id="image" name="image" type="file" accept="image/png"><small data-student-photo-message></small></div></div><div class="stu-form-grid"><div class="stu-field"><label for="name">姓名</label><input class="form-control" name="name" id="name" required value="合成學生"></div><div class="stu-field"><label for="school">學校</label><input class="form-control" name="school" id="school" value="合成學校" aria-describedby="school-help"><small id="school-help">未入學可填尚未入學</small></div></div><div class="ws-form-actions"><button type="submit" class="ws-btn ws-primary">儲存資料</button></div></form></div></main></body></html>'''

MOCK='''({responses,expected})=>{
 window.fixturePosts=[];window.fixtureNavigation=[];window.fixtureErrors=[];
 const browser={location:{origin:'http://student-fixture.test',href:'http://student-fixture.test/admin/students/create',assign:url=>fixtureNavigation.push(url)},fetch:async (url,opts)=>{
   const file=opts.body.get('image');const bytes=Array.from(new Uint8Array(await file.arrayBuffer()));
   if(JSON.stringify(bytes)!==JSON.stringify(expected))fixtureErrors.push('photo bytes changed');
   fixturePosts.push({url,headers:opts.headers,csrf:opts.body.get('_csrf'),version:opts.body.get('version'),token:opts.body.get('duplicateConfirmation'),school:opts.body.get('school'),name:file.name});
   const next=responses.shift();if(!next||next.disconnect)throw Error('fixture disconnect');
   return new Response(next.body?JSON.stringify(next.body):'fixture rejection',{status:next.status,headers:{'content-type':next.body?'application/json':'text/plain'}});
 }};
 const form=document.querySelector('form');form.dataset.studentPhotoRetry='';bindStudentPhotoRetry(form,browser);
}'''

def main():
    screenshots=Path(sys.argv[1]) if len(sys.argv)>1 else None
    if screenshots:screenshots.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as pw:
        args={'executable_path':os.environ['CHROMIUM_PATH']} if os.environ.get('CHROMIUM_PATH') else {}
        browser=pw.chromium.launch(**args)
        def open_form(responses,edit=False):
            page=browser.new_page(viewport={'width':390,'height':900});errors=[];page.on('pageerror',lambda err:errors.append(str(err)))
            page.set_content(html(edit));page.add_script_tag(content=(ROOT/'workspace-actions.js').read_text());page.add_script_tag(content=(ROOT/'student-photo-retry.js').read_text())
            page.evaluate(MOCK,dict(responses=responses,expected=list(PNG)))
            page.locator('#image').set_input_files(dict(name='fixture.png',mimeType='image/png',buffer=PNG))
            page.wait_for_function("document.querySelector('[data-student-photo-image]').src.startsWith('data:image/png')")
            return page,errors
        def click(page):page.get_by_role('button',name='儲存資料').click()
        def retained(page):assert page.locator('#image').evaluate('(el)=>el.files.length===1 && el.files[0].name==="fixture.png"')
        def clean(page,errors):assert not errors,errors;assert page.evaluate('fixtureErrors.length')==0
        page,errors=open_form([
            dict(status=400,body=dict(studentPhotoRetry=True,fieldErrors={'school':'學校格式不正確'},formError='請核對資料')),
            dict(status=409,body=dict(studentPhotoRetry=True,fieldErrors={},duplicateConfirmation=TOKEN,duplicateCandidates=[dict(id=7,name='<script>unsafe()</script>',studentNo='S0000000007',grade='國小一年級',status=1,match='姓名相同')])),
            dict(status=200,body=dict(studentPhotoSaved=True,redirect='/admin/students/7'))])
        click(page);page.get_by_text('學校格式不正確',exact=True).wait_for();retained(page)
        assert page.locator('#school').get_attribute('aria-describedby')=='school-help school-error'
        assert page.locator('[data-student-retry-notice]').evaluate('(el)=>document.activeElement===el')
        page.locator('#school').fill('修正學校');click(page);page.get_by_role('heading',name='可能重複建檔').wait_for();retained(page)
        assert page.locator('#school').get_attribute('aria-describedby')=='school-help'
        assert page.get_by_text('<script>unsafe()</script>（S0000000007）',exact=True).count()==1
        assert page.locator('script').filter(has_text='unsafe()').count()==0
        assert not page.locator('input[name=duplicateConfirmation]').is_checked()
        assert page.locator('input[name=duplicateConfirmation]').evaluate('(el)=>el.required')
        n=page.evaluate('fixturePosts.length');click(page);assert page.evaluate('fixturePosts.length')==n
        page.locator('[data-student-retry-notice]').focus()
        for width in (320,375,390,430,768,1024,1440):
            page.set_viewport_size(dict(width=width,height=900));assert page.evaluate('document.documentElement.scrollWidth')<=width+1
            if screenshots and width in (390,1440):page.screenshot(path=str(screenshots/f'duplicate-{width}.png'),full_page=True)
        page.locator('input[name=duplicateConfirmation]').check();click(page);page.wait_for_function('fixtureNavigation.length===1');assert page.evaluate('fixtureNavigation[0]')=='http://student-fixture.test/admin/students/7'
        posts=page.evaluate('fixturePosts');assert len(posts)==3 and all(p['csrf']=='fixture-csrf' and p['name']=='fixture.png' and p['headers']['X-Student-Photo-Retry']=='1' for p in posts);assert posts[2]['token']==TOKEN and posts[2]['school']=='修正學校';clean(page,errors);page.close()
        print('PASS validation → duplicate → confirmed save; identical photo bytes in three FormData requests; escaped names; 7 widths')
        page,errors=open_form([dict(status=409,body=dict(studentPhotoRetry=True,staleProfile=True,latestUrl='/admin/students/7/edit',formError='資料已變更',fieldErrors={}))],True)
        click(page);page.get_by_text('另開最新資料核對',exact=True).wait_for();retained(page);assert page.get_by_role('button',name='儲存資料').is_disabled();assert page.locator('[name=version]').input_value()=='4';assert page.evaluate('fixturePosts[0].version')=='4'
        page.locator('form').evaluate('(el)=>el.requestSubmit()');assert page.evaluate('fixturePosts.length')==1
        if screenshots:page.screenshot(path=str(screenshots/'stale-390.png'),full_page=True)
        clean(page,errors);page.close();print('PASS stale edit preserves file and original version; blocks submission')
        page,errors=open_form([dict(status=413)]);click(page);page.get_by_text('上傳或表單未通過檢查',exact=False).wait_for();retained(page);assert page.get_by_role('button',name='儲存資料').is_enabled();clean(page,errors);page.close();print('PASS rejected upload retains file for explicit correction')
        page,errors=open_form([dict(disconnect=True)]);click(page);page.get_by_text('連線中斷',exact=False).wait_for();retained(page);assert page.get_by_role('button',name='儲存資料').is_disabled();clean(page,errors);page.close();print('PASS uncertain write result blocks retry; no automatic resubmit')
        browser.close()
if __name__=='__main__':main()
