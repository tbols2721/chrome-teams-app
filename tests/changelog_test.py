"""Synthetic ledger, release body and ZIP acceptance tests; no network."""
from pathlib import Path
import copy,json,runpy,tempfile,unittest,warnings,zipfile
C=runpy.run_path(str(Path(__file__).resolve().parents[1]/'scripts/changelog.py'))
D={'schema':1,'releases':[{'version':'0.7.4','date':'2027-01-01','changes':[{'kind':'Added','text':'Offline history.'}]},{'version':'0.7.3','date':'2026-12-31','changes':[{'kind':'Fixed','text':'Earlier release.'}]}]}
class Ledger(unittest.TestCase):
    def test_current(self):
        self.assertEqual(C['validate'](copy.deepcopy(D),'0.7.4'),D)
        self.assertEqual(C['load']()['releases'][0]['version'],C['current_version']())
        self.assertIn(b'0.7.4',C['page'](D));self.assertIn(b'Offline history.',C['markdown'](D))
    def test_catalog_append(self):
        new=C['append_catalog'](D,'0.7.4','0.7.5','2027-01-02')
        self.assertEqual(new['releases'][1:],D['releases']);self.assertEqual(new['releases'][0]['changes'],[C['CATALOG_CHANGE']])
        for v,day in [('0.7.6','2027-01-02'),('0.7.5','2026-12-31'),('0.7.5','2027-02-30')]:
            with self.assertRaises(ValueError):C['append_catalog'](D,'0.7.4',v,day)
    def test_invalid_ledger(self):
        for value in ['<script>bad</script>','[link](https://example.com)','mailto:someone','javascript:alert','user@example.com','/home/example','abc\0def','### heading','123-456-7890','example.org']:
            d=copy.deepcopy(D);d['releases'][0]['changes'][0]['text']=value
            with self.subTest(value=value),self.assertRaises(ValueError):C['validate'](d,'0.7.4')
        for schema in [True,'1',2]:
            d=copy.deepcopy(D);d['schema']=schema
            with self.assertRaises(ValueError):C['validate'](d,'0.7.4')
        with self.assertRaises(ValueError):C['validate'](D,'0.7.3')
        with self.assertRaises(ValueError):C['parse'](b'{"schema":1,"schema":1}')
    def test_exact_release_body(self):
        expected=C['notes'](D,'0.7.4','a'*64)
        for text in [expected,expected.removesuffix(b'\n')]:C['verify_body'](expected,json.dumps({'body':text.decode()}).encode())
        for raw in [json.dumps({'body':expected.decode()+'\n'}).encode(),b'{"body":"bad","body":"bad"}',b'{"body":true}',b'{"body":"bad","extra":1}']:
            with self.assertRaises(ValueError):C['verify_body'](expected,raw)
    def test_zip_bytes_and_ambiguity(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/'check.zip'
            def create(fault=''):
                with warnings.catch_warnings(),zipfile.ZipFile(p,'w') as z:
                    warnings.simplefilter('ignore')
                    z.writestr('manifest.json',json.dumps({'version':'0.7.3' if fault=='version' else '0.7.4'}))
                    z.writestr('changelog/index.html',C['page'](D)+(b'!' if fault=='html' else b''))
                    z.writestr('changelog/history.json',C['canonical'](D))
                    if fault=='dup': z.writestr('changelog/history.json',C['canonical'](D))
                    if fault in ('nul','localnul'):z.writestr('unusedXfile',b'x')
                if fault=='nul':p.write_bytes(p.read_bytes().replace(b'unusedXfile',b'unused\x00file'))
                if fault=='localnul':p.write_bytes(p.read_bytes().replace(b'unusedXfile',b'unused\x00file',1))
            create();C['verify_zip'](p,D,'0.7.4')
            for fault in ['version','html','dup','nul','localnul']:
                create(fault)
                with self.subTest(fault=fault),self.assertRaises(ValueError):C['verify_zip'](p,D,'0.7.4')
if __name__=='__main__':unittest.main()
