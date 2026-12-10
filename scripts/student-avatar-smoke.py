#!/usr/bin/env python3
"""Representative avatar markup + real workspace CSS/JS, no HTTP or DB.
Local PNG bytes are embedded only in this fixture; production uses static asset URLs.
"""
import base64, os, sys
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parent.parent/'public/workspace'
CSS='\n'.join((ROOT/p).read_text() for p in ['vendor/bootstrap-5.3.9/bootstrap.min.css','workspace.css','pages.css'])
JS=(ROOT/'workspace-actions.js').read_text()
ASSETS={s:'data:image/png;base64,'+base64.b64encode((ROOT/f'avatars/{s}.png').read_bytes()).decode() for s in ('male','female','neutral')}
PHOTO='data:image/svg+xml;base64,'+base64.b64encode(b'<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#b7c8b5"/><circle cx="60" cy="35" r="20" fill="#657d68"/></svg>').decode()
WIDTHS=(320,375,390,430,768,1024,1440)
def avatar(kind,photo=None,preview=False):
    return f'<div class="stu-avatar{" stu-photo-frame" if preview else ""}" {"" if preview else "data-student-avatar"}><img class="stu-avatar-default" {"data-student-photo-placeholder" if preview else ""} src="{ASSETS[kind]}" alt="" aria-hidden="true">'+(f'<img class="stu-avatar-photo" {"data-student-photo-image" if preview else "data-student-avatar-image"} '+(f'src="{photo}"' if photo else 'hidden')+' alt="學生照片">' if photo or preview else '')+'</div>'
def wrap(body):
    return f'<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>{CSS}</style><body class="ws"><main class="ws-main"><div class="stu-scope"><div class="ws-content">{body}</div></div></main></body></html>'
def main():
    out=Path(sys.argv[1]) if len(sys.argv)>1 else None
    if out:out.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as p:
        browser=p.chromium.launch(**({'executable_path':os.environ['CHROMIUM_PATH']} if 'CHROMIUM_PATH' in os.environ else {}))
        page=browser.new_page(viewport={'width':390,'height':900});errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
        body='<h1>學生詳細資料</h1>'
        for kind,name in [('male','男生'),('female','女生'),('neutral','通用')]:
            body+=f'<section class="ws-sheet stu-identity">{avatar(kind)}<div><h2>{name}預設頭像</h2><p>S0000000001 · 國小一年級</p></div></section>'
        body+=f'<section class="ws-sheet stu-identity">{avatar("male",PHOTO)}<div><h2>已有照片（合成圖）</h2><p>實際照片優先</p></div></section>'
        body+=f'<section class="ws-sheet ws-profile">{avatar("neutral","data:image/png;base64,invalid")}<div><h2>教師端／照片失效</h2><p>通用頭像</p></div></section>'
        page.set_content(wrap(body));page.add_script_tag(content=JS)
        page.wait_for_function("Array.from(document.querySelectorAll('.stu-avatar-default')).every(x=>x.complete&&x.naturalWidth>0)")
        page.wait_for_function("document.querySelectorAll('[data-student-avatar-image]')[1].hidden")
        assert page.locator('[data-student-avatar-image]').first.evaluate('(el)=>!el.hidden&&el.naturalWidth>0')
        for width in WIDTHS:
            page.set_viewport_size({'width':width,'height':900})
            assert page.evaluate('document.documentElement.scrollWidth')<=width+1
            for box in page.locator('.stu-avatar').all():
                assert box.evaluate('(e)=>{const r=e.getBoundingClientRect();return r.width===r.height&&getComputedStyle(e).borderRadius==="50%"&&r.width>=64}')
            if out and width in (390,1440):page.screenshot(path=str(out/f'avatar-{width}.png'),full_page=True)
            print(f'PASS detail and teacher avatar circle, no overflow: {width}px')
        # Real form JS checks fixed asset path, then the embedded asset is used for visual-only screenshots.
        page.close();page=browser.new_page(viewport={"width":390,"height":900});page.on("pageerror",lambda e:errors.append(str(e)))
        page.set_content(wrap(f'<form><div class="stu-photo-panel" data-student-photo>{avatar("male",PHOTO,True)}<div><input type="file" name="image"><input type="checkbox" name="removeImage"><small data-student-photo-message></small></div></div><select name="sex" required><option value="">請選擇</option><option value="男">男</option><option value="女">女</option></select></form>'))
        page.add_script_tag(content=JS)
        placeholder=page.locator('[data-student-photo-placeholder]');photo=page.locator('[data-student-photo-image]')
        for sex,kind in [('男','male'),('女','female'),('','neutral')]:
            page.locator('select').select_option(sex);assert placeholder.get_attribute('src')==f'/assets/workspace/avatars/{kind}.png'
        page.locator('[name=removeImage]').check();assert photo.evaluate('(x)=>x.hidden') and not placeholder.evaluate('(x)=>x.hidden')
        page.locator('[name=removeImage]').uncheck();assert not photo.evaluate('(x)=>x.hidden') and placeholder.evaluate('(x)=>x.hidden')
        photo.evaluate("x=>x.src='data:image/png;base64,invalid'");page.wait_for_function("document.querySelector('[data-student-photo-image]').hidden&&!document.querySelector('[data-student-photo-placeholder]').hidden")
        assert page.locator('select').input_value()==''
        assert not errors,errors
        print('PASS sex switch, no default sex, remove/restore stored photo, broken photo fallback')
        browser.close()
if __name__=='__main__':main()
