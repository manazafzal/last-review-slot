"""Rebuild the reference lab offline with Python 3.10 or later."""
import subprocess,sys
from pathlib import Path
if not __debug__: raise SystemExit('Run without -O so validation is enabled.')
root=Path(__file__).resolve().parent/'research'
for name in ['study','atlas','stress','robust','signal_test','bridge','explorer','verify_totals']:
    subprocess.run([sys.executable,str(root/(name+'.py'))],cwd=root,check=True)
