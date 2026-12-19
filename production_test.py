import os
import subprocess
from playwright.sync_api import sync_playwright
s=subprocess.Popen(['node',os.getenv('RELAY_FIXTURE','fixture.mjs')],stdout=subprocess.PIPE,text=True)
try:
 assert s.stdout.readline().strip()=='ready'
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
  errors=[]
  def click(p,name):
   p.get_by_role('button',name=name,exact=True).first.click()
  def login(email):
   p=b.new_page()
   p.set_default_timeout(4000)
   p.on('pageerror',lambda e: errors.append(str(e)))
   p.goto('http://127.0.0.1:3917')
   p.fill('[name=email]',email)
   click(p,'Send code')
   p.wait_for_selector('[name=code]')
   p.fill('[name=code]',s.stdout.readline().strip())
   click(p,'Sign in')
   p.wait_for_selector('h1')
   return p
  a=login('alice'+os.getenv('RUN_ID','')+'@example.org')
  click(a,'Project settings')
  click(a,'Add column')
  a.fill('[name=name]','Deferred')
  click(a,'Save')
  a.get_by_text('Deferred').wait_for()
  click(a,'Add card')
  a.fill('[name=title]','Test card')
  a.locator('summary').click()
  a.fill('[name=requirements]','Support offline edits')
  a.fill('[name=acceptance]','Changes sync after reconnect')
  a.fill('[name=reference]','https://example.org/spec')
  a.set_input_files('#uploads',{'name':'spec.txt','mimeType':'text/plain','buffer':b'Offline requirements'})
  click(a,'Create card')
  a.get_by_text('Test card').click()
  click(a,'Add comment')
  a.fill('[name=text]','Looks good')
  click(a,'Post comment')
  a.get_by_text('Looks good',exact=False).wait_for()
  click(a,'Close')
  click(a,'Invite')
  a.fill('[name=email]','guest'+os.getenv('RUN_ID','')+'@example.org')
  click(a,'Send invitation')
  a.get_by_text('Cancel invitation').wait_for()
  g=login('guest'+os.getenv('RUN_ID','')+'@example.org')
  click(g,'Accept')
  g.get_by_text('Test card').wait_for()
  assert not g.get_by_role('button',name='Add card').count()
  g.get_by_text('Test card').click()
  assert g.locator('[name=title]').is_disabled()
  assert g.input_value('[name=requirements]')=='Support offline edits'
  assert g.locator('#uploads').count()==0
  with g.expect_download() as downloaded:
   g.get_by_text('spec.txt').click()
  assert downloaded.value.path().read_bytes()==b'Offline requirements'
  click(g,'Close')
  a.reload()
  click(a,'Invite')
  click(a,'guest'+os.getenv('RUN_ID','')+'@example.org')
  a.select_option('[name=role]','Editor')
  click(a,'Update access')
  a.get_by_text('guest'+os.getenv('RUN_ID','')+'@example.org · Editor').wait_for()
  g.reload()
  g.get_by_text('Test card').click()
  click(g,'Archive card')
  g.get_by_text('Test card').wait_for(state='hidden')
  click(g,'Archived cards')
  click(g,'Test card')
  click(g,'Restore card')
  g.get_by_text('Test card').wait_for()
  click(g,'Sign out')
  g.wait_for_selector('[name=email]')
  assert not errors,errors
  print('Verified two-browser collaboration')
finally:
 s.terminate()
 s.wait()
