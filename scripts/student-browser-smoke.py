"""Synthetic full-layout browser acceptance after node scripts/student-render-smoke.js --out DIR.
Requires Python Playwright and Chromium. Does not submit forms, connect to the DB,
or access a live app. All HTTP requests are intercepted; only fixture files/assets are served.
Usage: python scripts/student-browser-smoke.py DIR [SCREENSHOT_DIR]
"""
import os
import sys
from pathlib import Path
from urllib.parse import urlsplit, unquote
from playwright.sync_api import sync_playwright

repo = Path(__file__).resolve().parent.parent
root = (repo / 'public/workspace').resolve()
widths = (320, 375, 390, 430, 768, 1024, 1440)
expected = ('01','01-empty','02','03','03-female','03-photo','03-unknown','03-courses','04','04-stale','05','05-add','05-blocked','06','07','07-empty','08','09','10','11','12','12-blocked','13','14','15','16','16-owner','16-note-error','16-note-stale','16-history','16-history-roster','course-roster-grade','17','17-day','course-close','course-reenroll','course-reenroll-confirm','course-reenroll-blocked')

def main():
    if len(sys.argv) not in (2,3):
        raise SystemExit(__doc__)
    folder = Path(sys.argv[1]).resolve()
    if any(not (folder / (name+'.html')).is_file() for name in expected):
        raise SystemExit('Incomplete synthetic Handlebars fixture export. Run render smoke first.')
    screenshots = Path(sys.argv[2]) if len(sys.argv)==3 else None
    if screenshots: screenshots.mkdir(parents=True,exist_ok=True)
    failures=[]
    with sync_playwright() as pw:
        args={'executable_path':os.environ['CHROMIUM_PATH']} if os.environ.get('CHROMIUM_PATH') else {}
        browser=pw.chromium.launch(**args)
        context=browser.new_context(viewport={'width':390,'height':900},device_scale_factor=1)
        def serve(route):
            url=urlsplit(route.request.url)
            if url.hostname!='student-fixture.test' or route.request.method!='GET':
                return route.abort()
            if url.path.startswith('/assets/workspace/'):
                asset=(root / unquote(url.path[len('/assets/workspace/'):])).resolve()
                if asset.is_relative_to(root) and asset.is_file(): return route.fulfill(path=str(asset))
            if url.path in ('/'+name+'.html' for name in expected):
                return route.fulfill(path=str(folder/url.path[1:]),content_type='text/html; charset=utf-8')
            return route.fulfill(status=404,body='Fixture only')
        context.route('**/*',serve)
        page=context.new_page()
        for name in expected:
            errors=[]
            on_error=lambda error: errors.append(str(error))
            page.on('pageerror',on_error)
            page.goto(f'http://student-fixture.test/{name}.html',wait_until='load')
            if page.locator('main#workspace-main .stu-scope').count()!=1: failures.append((name,'full layout missing'))
            if page.locator('script').filter(has_text='studentRenderSentinel()').count(): failures.append((name,'unsafe script'))
            for width in widths:
                page.set_viewport_size({'width':width,'height':900})
                page.evaluate('document.fonts.ready')
                actual=page.evaluate('document.documentElement.scrollWidth')
                ok=actual<=width+1
                if not ok: failures.append((name,width,actual))
                if name=='07' and width<=700 and page.locator('#attendCourse').bounding_box()['width']<180: failures.append((name,width,'course selector too narrow'))
                if screenshots and width in (390,1440): page.screenshot(path=str(screenshots/f'{name}-{width}.png'),full_page=True,animations='disabled')
                print(name,width,actual,'PASS' if ok else 'FAIL',flush=True)
            page.set_viewport_size({'width':390,'height':900})
            if name=='07':
                assert page.get_by_text('ATTENDANCE_ROW_SENTINEL',exact=True).count()==1
                assert page.locator('.stu-makeup-groups').count()==0
            if name=='08':
                assert page.locator('.stu-makeup-groups .stu-record-card').count()==1
                assert page.get_by_text('MAKEUP_ROW_SENTINEL',exact=True).count()==1
            if name in ('05-blocked','12-blocked'):
                assert page.locator('main input[name=confirmation], main input[name=confirm]').count()==0
            if name in ('16','16-owner','16-note-error','16-note-stale'):
                assert page.locator('main .stu-teacher-tabs').count()==0
                tools=page.locator('main .ws-page-heading .ws-tools')
                assert tools.get_by_role('link',name='學生名單',exact=True).count()==0
                assert tools.get_by_role('link',name='學生課表',exact=True).count()==1
                assert tools.get_by_role('link',name='學生課表',exact=True).get_attribute('href')=='/cramschool/timetable?studentId=8'
                assert page.get_by_role('navigation',name='目前位置').get_by_role('link',name='學生名單',exact=True).count()==1
                assert page.get_by_role('heading',name='目前修課',exact=True).count()==1
                assert page.locator('main').get_by_role('link',name='出缺席紀錄',exact=True).count()==1
                assert page.locator('main').get_by_role('link',name='課程行事曆',exact=True).count()==1
                assert page.locator('main #teacher-note').count()==1
            if name=='16': assert page.locator('main textarea[name=teachingNote]').count()==0
            if name=='16-owner': assert page.locator('main textarea[name=teachingNote]').count()==1
            if name=='16-note-error': assert page.locator('main textarea[name=teachingNote]').input_value()=='NOTE_DRAFT_SENTINEL'
            if name=='16-note-stale': assert page.locator('main textarea[name=teachingNote]').count()==0
            if name=='16-history':
                assert page.get_by_role('link',name='回課程學生名單',exact=True).count()==0
                assert page.get_by_role('navigation',name='出缺席紀錄分頁').get_by_role('link',name='下一頁').count()==1
            if name=='course-roster-grade':
                for value in ('國中一年級','國小一年級','待核對','舊年級異常（待核對）'):
                    assert page.locator('td[data-label=年級]').get_by_text(value,exact=True).count()==1
            if name=='16-history-roster': assert page.get_by_role('link',name='回課程學生名單',exact=True).count()==1
            if name=='17':
                assert page.locator('.stu-mobile-date').first.is_visible()
                url=page.locator('.stu-mobile-date').first.get_attribute('href')
                assert 'studentId=8' in url and 'viewScope=classes' in url
                page.emulate_media(media='print')
                assert page.locator('.ws-schedule-print-list').is_visible()
                assert not page.locator('.stu-mobile-date').first.is_visible()
                page.emulate_media(media='screen')
            if name=='course-reenroll':
                assert page.get_by_role('link',name='核對選課',exact=True).count()==1
                assert page.get_by_role('link',name='核對選課',exact=True).get_attribute('href')=='/admin/students/8/courses/7/enrolls/add?fromHistory=1'
            if name=='course-close':
                assert page.locator('main input[name=draftKey]').input_value()=='fixture-close-key'
                assert page.get_by_role('button',name='確認結束修課並關課').count()==1
            if name=='13':
                page.locator('[data-promotion-all]').click()
                assert page.locator('input[name=selected]:checked').count()==1
                page.locator('[data-promotion-clear]').click()
                assert page.locator('input[name=selected]:checked').count()==0
            if errors: failures.append((name,'JavaScript errors',errors))
            page.remove_listener('pageerror',on_error)
        browser.close()
    if failures: raise SystemExit(f'Browser acceptance failed: {failures}')
    print(f'{len(expected)*len(widths)} full-layout viewport checks passed; synthetic fixtures only.')

if __name__=='__main__': main()
