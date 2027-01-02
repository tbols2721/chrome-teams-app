"""Run actual draft-first publisher against isolated local GitHub mock, no network."""
from pathlib import Path
import hashlib,json,os,runpy,shutil,subprocess,tempfile,unittest,zipfile
ROOT=Path(__file__).resolve().parents[1]
C=runpy.run_path(str(ROOT/'scripts/changelog.py'))
CURRENT=C['current_version']();TAG='v'+CURRENT;SHA='a'*40;ZIP='recap-export-'+CURRENT+'.zip'
GH=r'''#!/usr/bin/env python3
import json,os,pathlib,shutil,sys
p=pathlib.Path(os.environ['MOCK_STATE']);s=json.loads(p.read_text());args=sys.argv[1:];log=pathlib.Path(os.environ['MOCK_LOG'])
def put():p.write_text(json.dumps(s))
def mark(event):
 with log.open('a') as f:f.write(event+'\n')
if args[0]=='api':
 if '--method' in args:
  if s.get('tag'):sys.exit(1)
  s['tag']=os.environ['GITHUB_SHA'];put();mark('reserve');sys.exit(0)
 if 'heads/main' in args[1]:print(s['main']);sys.exit(0)
 if '/commits/' in args[1] or '/ref/tags/' in args[1]:
  if not s.get('tag'):sys.exit(1)
  print(s['tag']);sys.exit(0)
if args[:2]==['release','view']:
 if not s.get('release'):sys.exit(1)
 print(json.dumps(s['release']));sys.exit(0)
if args[:2]==['release','create']:
 if s.get('release') or '--draft' not in args:sys.exit(1)
 body=pathlib.Path(args[args.index('--notes-file')+1]).read_text();z=pathlib.Path('release')
 assets=[{'name':name,'size':(z/name).stat().st_size,'state':'uploaded'} for name in sorted(os.listdir(z))]
 s['release']={'tagName':args[2],'targetCommitish':s['tag'],'isDraft':True,'isPrerelease':False,'body':body,'assets':assets}
 put();mark('draft');sys.exit(0)
if args[:2]==['release','download']:
 folder=pathlib.Path(args[args.index('--dir')+1]);
 for asset in s['release']['assets']:
  n=asset['name'];shutil.copyfile(pathlib.Path('release')/n,folder/n)
 if s.get('tamper'):
  path=next(folder.glob('*.zip'));path.write_bytes(path.read_bytes()+b'!')
 mark('download');sys.exit(0)
if args[:2]==['release','edit']:
 if '--draft=false' not in args or not s['release']['isDraft']:sys.exit(1)
 s['release']['isDraft']=False;put();mark('publish');sys.exit(0)
sys.exit(90)
'''
GIT=r'''#!/usr/bin/env python3
import json,os,pathlib,sys
s=json.loads(pathlib.Path(os.environ['MOCK_STATE']).read_text());a=sys.argv[1:]
if a[:2]==['ls-remote','--exit-code']:sys.exit(0 if s.get('tag') else 2)
if a[:2]==['merge-base','--is-ancestor']:sys.exit(0 if a[2]==s['tag'] and a[3]==s['main'] else 1)
sys.exit(90)
'''
class Publisher(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);self.root=Path(self.tmp.name)
  (self.root/'scripts').mkdir();(self.root/'release').mkdir();(self.root/'bin').mkdir()
  for name in ['changelog.py','publish-release.sh']:shutil.copyfile(ROOT/'scripts'/name,self.root/'scripts'/name)
  for name in ['changelog.json','CHANGELOG.md','package.json']:shutil.copyfile(ROOT/name,self.root/name)
  for name,content in [('gh',GH),('git',GIT)]:
   p=self.root/'bin'/name;p.write_text(content);p.chmod(0o700)
  p=self.root/'release'/ZIP;doc=C['load']()
  with zipfile.ZipFile(p,'w') as z:
   for name,raw in [('manifest.json',json.dumps({'version':CURRENT}).encode()),('changelog/history.json',C['canonical'](doc)),('changelog/index.html',C['page'](doc))]:
    i=zipfile.ZipInfo(name);i.create_system=3;i.external_attr=0o100644<<16;z.writestr(i,raw)
  digest=hashlib.sha256(p.read_bytes()).hexdigest();(self.root/'release'/(ZIP+'.sha256')).write_text(digest+'  '+ZIP+'\n')
  assets=[{'name':n,'size':(self.root/'release'/n).stat().st_size,'state':'uploaded'} for n in [ZIP,ZIP+'.sha256']]
  self.release={'tagName':TAG,'targetCommitish':SHA,'isDraft':True,'isPrerelease':False,'body':C['notes'](doc,CURRENT,digest).decode(),'assets':assets}
  self.state=self.root/'state';self.log=self.root/'log'
  self.env={**{key:os.environ[key] for key in ('PATH','HOME') if key in os.environ},'PATH':str(self.root/'bin')+':'+os.environ['PATH'],'MOCK_STATE':str(self.state),'MOCK_LOG':str(self.log),'VERSION':CURRENT,'GITHUB_REPOSITORY':'tbols2721/recap-export','GITHUB_REPOSITORY_ID':'1500809753','GITHUB_SHA':SHA}
 def invoke(self, state):
  self.state.write_text(json.dumps(state));self.log.write_text('');p=subprocess.run(['bash',str(self.root/'scripts/publish-release.sh')],env=self.env,capture_output=True,text=True)
  return p.returncode,self.log.read_text().splitlines()
 def test_new_verified_draft_then_publish(self):
  self.assertEqual(self.invoke({'main':SHA}),(0,['reserve','draft','download','publish','download']))
 def test_complete_draft_and_existing_public(self):
  self.assertEqual(self.invoke({'main':SHA,'tag':SHA,'release':self.release}),(0,['download','publish','download']))
  self.assertEqual(self.invoke({'main':SHA,'tag':SHA,'release':dict(self.release,isDraft=False)}),(0,['download']))
 def test_refuse_mismatched_draft_or_asset(self):
  for release,tamper in [(dict(self.release,body='changed'),False),(dict(self.release,assets=self.release['assets'][:1]),False),(self.release,True)]:
   with self.subTest(tamper=tamper):
    code,events=self.invoke({'main':SHA,'tag':SHA,'release':release,'tamper':tamper});self.assertNotEqual(code,0);self.assertNotIn('publish',events)
 def test_stale_main_and_orphan(self):
  for state in [{'main':'b'*40},{'main':SHA,'tag':SHA}]:
   code,events=self.invoke(state);self.assertNotEqual(code,0);self.assertNotIn('publish',events);self.assertNotIn('reserve',events)
if __name__=='__main__':unittest.main()
