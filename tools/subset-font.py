#!/usr/bin/env python3
"""把思源宋体（Noto Serif CJK SC，SIL OFL 1.1）裁成小镇用得到的字，输出 public/fonts/*.woff2。

字集 = GB2312 一级常用字（3755） + ASCII/中文标点 + worlds/ 与 public/ 里出现过的所有字。
没收进来的字（少见字）由 CSS 回退到系统宋体，不会出现豆腐块。
只出一个常规体：标题靠字号与字距，不再多背一份粗体（约 1.3 MB）。
用法：python3 tools/subset-font.py [NotoSerifCJK-Regular.ttc]   （需要 fonttools 与 brotli）
"""
import glob, os, sys
from fontTools import subset
from fontTools.ttLib import TTCollection

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = {
    'regular': sys.argv[1] if len(sys.argv) > 1 else '/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc',
}

def charset():
    cs = set(chr(c) for c in range(0x20, 0x7f))
    cs |= set('，。、；：？！…—·「」『』（）《》〈〉“”‘’【】～￥％　')
    for hi in range(0xB0, 0xD8):  # GB2312 一级：B0A1–D7F9
        for lo in range(0xA1, 0xFF):
            if hi == 0xD7 and lo > 0xF9: break
            try: cs.add(bytes([hi, lo]).decode('gb2312'))
            except UnicodeDecodeError: pass
    files = glob.glob(os.path.join(ROOT, 'worlds/**/*.json'), recursive=True)
    for ext in ('html', 'js', 'css'):
        files += glob.glob(os.path.join(ROOT, f'public/**/*.{ext}'), recursive=True)
    for f in files:
        with open(f, encoding='utf-8') as fh:
            cs |= {ch for ch in fh.read() if '\u3000' <= ch <= '\u9fff' or '\uff00' <= ch <= '\uffef'}
    return cs

def main():
    chars = charset()
    out = os.path.join(ROOT, 'public/fonts')
    os.makedirs(out, exist_ok=True)
    for weight, path in SRC.items():
        col = TTCollection(path)
        font = next(f for f in col.fonts if f['name'].getDebugName(1).endswith('SC'))
        opts = subset.Options()
        opts.flavor = 'woff2'
        opts.layout_features = ['kern', 'palt', 'vert', 'locl']
        opts.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14]  # 保留版权与 OFL 许可说明
        opts.hinting = False
        opts.desubroutinize = True  # 去子程序后 woff2 压得更小（实测 1427→1318 KB）
        sub = subset.Subsetter(opts)
        sub.populate(text=''.join(sorted(chars)))
        sub.subset(font)
        dst = os.path.join(out, f'yunxi-serif-{weight}.woff2')
        font.flavor = 'woff2'
        font.save(dst)
        print(f'{dst}: {len(chars)} chars, {os.path.getsize(dst) / 1024:.0f} KB')

if __name__ == '__main__':
    main()
