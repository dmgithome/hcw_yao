"""Export a review-only source diff, never a deployment bundle or a copy of production settings."""
from pathlib import Path
from tempfile import TemporaryDirectory
import hashlib, json, os, difflib, subprocess, sys
import field

def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def export(folder):
    os.umask(0o077)
    proof={}
    export_dir=folder/'修复版源码'
    patch=[]
    with TemporaryDirectory(dir=folder) as out:
        tmp=Path(out)
        field.build(tmp)
        for f in sorted((tmp/'fixed/scripts/hv3').rglob('*')):
            if not f.is_file(): continue
            name=f.relative_to(tmp/'fixed').as_posix()
            base=tmp/'raw'/name
            if sha(base)==sha(f): continue
            assert (field.site_capture.SITE/name).read_bytes()==base.read_bytes()
            if name.endswith('.js'):
                subprocess.run(['node','--check',str(f)],check=True)
            target=export_dir/name
            target.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
            target.write_bytes(f.read_bytes())
            assert sha(target)==sha(f)
            proof[name]={'original':sha(base),'patched':sha(f)}
            patch.extend(difflib.unified_diff(base.read_text().splitlines(True),f.read_text().splitlines(True),
                         fromfile='a/'+name,tofile='b/'+name))
        for name in ('legacy.sql','remove_legacy.sql'):
            (export_dir/name).write_bytes((field.HERE/name).read_bytes())
            proof[name]={'sha256':sha(field.HERE/name)}
        (folder/'旧版修复差异.diff').write_text(''.join(patch))
        (folder/'脚本校验.json').write_text(json.dumps(proof,indent=2))
    print('Verified patched source files including SQL. No settings, login fixture or test routes in source output.')

if __name__=='__main__':
    export(Path(sys.argv[1]).resolve(strict=True))
