"""Repack the upstream tstex bundles/minimal folder without any network calls."""
import pathlib, sys, zipfile, hashlib
root = pathlib.Path(sys.argv[1])
assert hashlib.sha256((root/'index.json.gz').read_bytes()).hexdigest() == '6dc17dc4e03d010fe42c3b05eda421445e9f7ce84f88fe114ade7dda4443f8e2'
target = pathlib.Path(__file__).parent/'vendor'/'texlive.zip'
with zipfile.ZipFile(target,'w') as z:
 for f in sorted(root.rglob('*')):
  if f.is_file():
   z.writestr(zipfile.ZipInfo(f.relative_to(root).as_posix()), f.read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=7)
print(hashlib.sha256(target.read_bytes()).hexdigest(),target.stat().st_size)
