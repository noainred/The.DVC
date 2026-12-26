# 뜬 지도 화면(snap/*.json) → 아트보드(.dc.html)
import json, os, html, re, sys
HERE=os.path.dirname(os.path.abspath(__file__))
OUT=os.environ.get('HUD_OUT') or os.path.dirname(HERE)
FONTS='<link href="https://fonts.googleapis.com/css2?family=Rajdhani:wght@400;500;600;700&amp;family=JetBrains+Mono:wght@400;500&amp;family=Noto+Sans+KR:wght@400;500;700&amp;display=swap" rel="stylesheet">'
PAD=18
def board(name, title, snap, wrap=False):
    o=json.load(open(f'{HERE}/snap/{snap}.json',encoding='utf8'))
    marks=False
    if wrap:  # 상자만 뜬 것은 상자의 반투명 배경이 잡힌다 — 화면 배경으로 바꾼다
        o['bg']=json.load(open(f'{HERE}/snap/Map.json',encoding='utf8'))['bg']
    assert '{{' not in o['html'] and '}}' not in o['html']
    W=o['w']+PAD*2; H=o['h']+PAD*2
    mk=''
    if marks:
        for n,x,y in [p for p in o['pos'] if p[1] is not None]:
            mk+=f'<span class="sk-mark" aria-hidden="true" style="left: {max(0,x)}px; top: {max(0,y)}px">{n}</span>'
    css=o['css'].replace('</','<\\/')
    doc=f'''<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(title)}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
{FONTS}
<style>
html,body{{margin:0;background:{o['bg']}}}
:root{{{o['vars']}}}
.sk-root{{box-sizing:border-box;width:{W}px;min-height:{H}px;padding:{PAD}px;background:{o['bg']};color:{o['color']};font-family:{o['font']};font-size:{o['size']};line-height:{o['lh']};-webkit-font-smoothing:antialiased}}
.sk-in{{position:relative;width:{o['w']}px}}
.sk-mark{{position:absolute;z-index:60;width:19px;height:19px;border-radius:50%;background:#ffd84d;color:#151515;font:700 11.5px/19px Inter,system-ui,sans-serif;text-align:center;box-shadow:0 0 0 2px {o['bg']},0 0 0 3px #ffd84d55;pointer-events:none}}
{css}
</style>
</helmet>
<div class="sk-root">
<div class="sk-in{' fhud' if wrap else ''}">
{o['html']}
{mk}
</div>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{{"$preview":{{"width":{W},"height":{H}}}}}'>
class Component extends DCLogic {{
renderVals() {{
return {{}};
}}
}}
</script>
</body>
</html>
'''
    open(f'{OUT}/{name}','w',encoding='utf8').write(doc)
    return W,H
B=[('Map.dc.html','데이터 흐름 지도 — 새 모습(1440)','Map',False),
   ('MapEdge.dc.html','데이터 흐름 지도 — 엣지를 골랐을 때(선 강조 · 선택 줄 · 상세 표)','MapEdge',False),
   ('MapCat.dc.html','데이터 흐름 지도 — 데이터 종류를 골랐을 때의 상세','MapCat',True),
   ('MapMain.dc.html','데이터 흐름 지도 — MAIN 을 골랐을 때의 상세','MapMain',True),
   ('MapWarn.dc.html','데이터 흐름 지도 — 조회 실패 띠 + 인증 실패 · 거부 안내','MapWarn',False),
   ('Map400.dc.html','데이터 흐름 지도 — 좁은 화면 400','Map400',False),
   ('Tier.dc.html','3단 지도 — 새 모습(1440)','Tier',False),
   ('TierEdge.dc.html','3단 지도 — 엣지를 골랐을 때','TierEdge',False),
   ('TierGroup.dc.html','3단 지도 — 장비 묶음을 골랐을 때','TierGroup',False),
   ('Tier400.dc.html','3단 지도 — 좁은 화면 400','Tier400',False)]
sizes={}
for name,title,snap,w in B:
    sizes[name]=(title,)+board(name,title,snap,w)
json.dump(sizes,open(f'{HERE}/msizes.json','w'),ensure_ascii=False)
for k,v in sizes.items(): print(k, v[1], v[2], os.path.getsize(f'{OUT}/{k}'))
