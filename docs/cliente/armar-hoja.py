# Arma docs/cliente/instalar-kiosco.pdf desde instalar-kiosco.md (necesita: pip install markdown y Playwright con Chromium).
# Uso: python3 docs/cliente/armar-hoja.py docs/cliente/instalar-kiosco.md /ruta/hoja.html  (después se imprime a PDF A4).
import re, sys, markdown
src, out = sys.argv[1], sys.argv[2]
md = open(src, encoding='utf-8').read()
# Avisos de GitHub (> [!NOTE]) a cajas simples
def callout(m):
    kind = m.group(1).lower(); body = re.sub(r'^> ?', '', m.group(2), flags=re.M)
    title = {'note': 'Para tener en cuenta', 'warning': 'Importante'}.get(kind, '')
    return f'<div class="aviso {kind}" markdown="1"><strong>{title}</strong>\n\n{body}\n</div>\n'
md = re.sub(r'^> \[!(NOTE|WARNING)\]\n((?:>.*\n?)+)', callout, md, flags=re.M)
html = markdown.markdown(md, extensions=['md_in_html', 'tables'])
h1, rest = html.split('</h1>', 1)
html = h1 + '</h1><div class="cols">' + rest + '</div>'
css = """
@page { size: A4; margin: 16mm 16mm 18mm; }
body { font-family: 'Segoe UI', system-ui, sans-serif; color: #1c2a24; font-size: 10.5pt; line-height: 1.4; }
h1 { color: #055c3e; font-size: 22pt; margin: 0 0 4mm; column-span: all; }
.cols { column-count: 2; column-gap: 9mm; }
h2 { color: #055c3e; font-size: 13pt; margin: 5mm 0 2mm; border-bottom: 1px solid #d4f0e1; padding-bottom: 1mm; break-after: avoid; break-after: avoid-column; }
p, li { margin: 1.5mm 0; }
img { display: block; max-width: 100%; max-height: 50mm; margin: 2mm 0 4mm; border: 1px solid #d9d6cc; border-radius: 6px; break-inside: avoid; }
.aviso { border-left: 4px solid #055c3e; background: #eef7f2; padding: 2mm 4mm; margin: 3mm 0; border-radius: 4px; break-inside: avoid; }
.aviso.warning { border-color: #a15c00; background: #fff4e0; }
strong { color: #0e3b2a; }
"""
open(out, 'w', encoding='utf-8').write(f'<!doctype html><html lang="es-AR"><head><meta charset="utf-8"><title>Cómo instalar Kiosco</title><style>{css}</style></head><body>{html}</body></html>')
