"""The MuPDF row of the README: how many long words (7+ letters) of the Polish article text search finds in each PDF.
Run after node demo/build.ts:  python demo/mupdf_search.py   (needs PyMuPDF: pip install pymupdf)"""
import re
from pathlib import Path

import fitz

ROOT = Path(__file__).resolve().parents[1]
source = (ROOT / 'out' / 'docs' / 'article-pl.html').read_text(encoding='utf-8')
text = re.sub(r'<[^>]+>', ' ', source.split('<body>', 1)[1]).replace('­', '')
words = sorted({w for w in re.findall(r'[^\W\d_]{7,}', text)})
print(f'MuPDF {fitz.version[1]}, {len(words)} distinct words of 7+ letters')
for name in ('article-pl-before', 'article-pl-after', 'article-pl-no-cleanup'):
    with fitz.open(ROOT / 'out' / f'{name}.pdf') as pdf:
        found = sum(1 for w in words if any(page.search_for(w) for page in pdf))
    print(f'{name}: {found} of {len(words)}')
