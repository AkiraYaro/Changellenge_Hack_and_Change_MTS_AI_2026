"""Контактный лист из контрольных кадров: python sheet.py <от_мс> <до_мс> <колонок> <выход.png>."""
import glob
import os
import re
import sys

from PIL import Image, ImageDraw

a, b, cols, out = int(sys.argv[1]), int(sys.argv[2]), int(sys.argv[3]), sys.argv[4]
here = os.path.dirname(os.path.abspath(__file__))
files = []
for f in sorted(glob.glob(os.path.join(here, 'stills', 'still-*.png'))):
    ms = int(re.search(r'still-(\d+)', f).group(1))
    if a <= ms <= b:
        files.append((ms, f))
w, h = 640, 360
rows = (len(files) + cols - 1) // cols
sheet = Image.new('RGB', (cols * w, rows * h), 'white')
for i, (ms, f) in enumerate(files):
    im = Image.open(f).convert('RGB').resize((w, h))
    d = ImageDraw.Draw(im)
    d.rectangle((0, 0, 110, 22), fill='black')
    d.text((6, 5), f'{ms / 1000:.2f} s', fill='white')
    sheet.paste(im, ((i % cols) * w, (i // cols) * h))
sheet.save(out)
