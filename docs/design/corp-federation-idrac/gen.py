import json, os, datetime
OUT='./out/project'
INK='#17202B'; MUT='#525E6C'; LINE='#D5DAE1'; BLUE='#1B58B3'; ORG='#B4500B'; ARW='#6B7684'
FONT="'Noto Sans KR', system-ui, sans-serif"
HELMET='''<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@400;500;700&display=swap" rel="stylesheet">
<style>
body{margin:0}
a{color:#1B58B3}a:hover{color:#123E80}
.t{width:100%;border-collapse:separate;border-spacing:0;overflow:clip;border:1px solid #D5DAE1;border-radius:10px;font-size:14px;line-height:22px;background:#fff}
.t th,.t td{padding:10px 14px;text-align:left;vertical-align:top;border-bottom:1px solid #E3E7EC}
.t thead th{background:#EEF1F5;font-weight:700}
.t tbody th{font-weight:700}
.t tbody tr:last-child td,.t tbody tr:last-child th{border-bottom:0}
</style>'''
HS=json.load(open('./heights.json')) if os.path.exists('./heights.json') else {}
def page(name,title,w,h,body):
    h=HS.get(name,h)
    html=f'''<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<title>{title}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
{HELMET}
</helmet>
{body}
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{{"$preview":{{"width":{w},"height":{h}}}}}'>
class Component extends DCLogic {{
renderVals() {{ return {{}}; }}
}}
</script>
</body>
</html>
'''
    open(os.path.join(OUT,name),'w').write(html)

class D:
    def __init__(s): s.bands=[]; s.arrows=[]; s.cards=[]; s.labels=[]; s.n=0
    def band(s,x,y,w,h,bg,bd,name=None,nc=INK):
        s.bands.append(f'<div style="position: absolute; left: {x}px; top: {y}px; width: {w}px; height: {h}px; box-sizing: border-box; background: {bg}; border: 1px solid {bd}; border-radius: 14px"></div>')
        if name: s.labels.append(f'<div style="position: absolute; left: {x+20}px; top: {y+14}px; font-size: 15px; line-height: 22px; font-weight: 700; color: {nc}">{name}</div>')
    def card(s,x,y,w,h,html,bg='#ffffff',bd=LINE,color=INK,fs=14,align='center'):
        s.cards.append(f'<div style="position: absolute; left: {x}px; top: {y}px; width: {w}px; height: {h}px; box-sizing: border-box; padding: 8px 12px; display: flex; align-items: center; justify-content: {align}; text-align: {"left" if align!="center" else "center"}; background: {bg}; border: 1px solid {bd}; border-radius: 10px; font-size: {fs}px; line-height: {fs+8}px; color: {color}"><span>{html}</span></div>')
    def text(s,x,y,html,fs=14,color=INK,w=None,weight=400):
        ws=f' width: {w}px;' if w else ''
        s.labels.append(f'<div style="position: absolute; left: {x}px; top: {y}px;{ws} font-size: {fs}px; line-height: {round(fs*1.5)}px; font-weight: {weight}; color: {color}">{html}</div>')
    def lab(s,cx,top,txt,w=None,color=MUT):
        w=w or (len(txt)*13+8)
        s.labels.append(f'<div style="position: absolute; left: {round(cx-w/2)}px; top: {top}px; width: {w}px; text-align: center; font-size: 13px; line-height: 16px; color: {color}">{txt}</div>')
    def _svg(s,left,top,w,h,path,label,head,color,dash):
        st=f'position: absolute; left: {left}px; top: {top}px; width: {w}px; height: {h}px; overflow: visible; fill: none; stroke: {color}; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round' + (f'; stroke-dasharray: 6 6' if dash else '')
        acc=f'role="img" aria-label="{label}"' if label else 'aria-hidden="true"'
        if head:
            s.n+=1; mid=f'dc-arrow-head-filled-{s.n}'
            defs=f'<defs><marker id="{mid}" orient="auto" markerWidth="5" markerHeight="5" refX="2" refY="2" overflow="visible"><path d="M0 0 L4 2 L0 4 Z" fill="{color}" stroke="none" style="stroke: none; fill: {color}; fill: context-stroke"/></marker></defs>'
            p=f'<path d="{path}" marker-end="url(#{mid})"></path>'
        else: defs=''; p=f'<path d="{path}"></path>'
        s.arrows.append(f'<svg {acc} width="{w}" height="{h}" viewBox="0 0 {w} {h}" preserveAspectRatio="none" style="{st}">{defs}{p}</svg>')
    # h: from x1 to x2 at y. head at x2 end (tip 1px short handled by caller giving exact tip)
    def h(s,x1,x2,y,label=None,head=True,color=ARW,dash=False):
        n=abs(x2-x1); hh=4 if head else 0
        path=f'M 0 4 L {n-hh} 4' if x2>x1 else f'M {n} 4 L {hh} 4'
        s._svg(min(x1,x2),y-4,n,8,path,label,head,color,dash)
    def v(s,x,y1,y2,label=None,head=True,color=ARW,dash=False):
        n=abs(y2-y1); hh=4 if head else 0
        path=f'M 4 0 L 4 {n-hh}' if y2>y1 else f'M 4 {n} L 4 {hh}'
        s._svg(x-4,min(y1,y2),8,n,path,label,head,color,dash)
    def out(s): return '\n'.join(s.bands+s.arrows+s.cards+s.labels)

def tbl(cols,rows):
    th=''.join(f'<th scope="col" style="width: {w}%">{n}</th>' for n,w in cols)
    body=''
    for r in rows:
        body+='<tr>'+f'<th scope="row">{r[0]}</th>'+''.join(f'<td>{c}</td>' for c in r[1:])+'</tr>\n'
    return f'<table class="t">\n<thead><tr>{th}</tr></thead>\n<tbody>\n{body}</tbody>\n</table>'
def h2(t,sub=None):
    s=f'<h2 style="margin: 0; font-size: 22px; line-height: 32px; font-weight: 700">{t}</h2>'
    if sub: s+=f'\n<p style="margin: 0; font-size: 15px; line-height: 24px; color: {MUT}">{sub}</p>'
    return f'<div style="display: flex; flex-direction: column; gap: 4px">{s}</div>'
def chip(t,c): return f'<span style="display: inline-block; padding: 1px 8px; border-radius: 999px; border: 1px solid {c}; color: {c}; font-size: 12px; line-height: 20px; font-weight: 700">{t}</span>'
ROOT=f'width: 1360px; box-sizing: border-box; padding: 64px; background: #F6F7F9; color: {INK}; font-family: {FONT}; display: flex; flex-direction: column; gap: 32px'
def droot(h): return f'position: relative; width: 1360px; height: {h}px; background: #F6F7F9; color: {INK}; font-family: {FONT}'
def dtitle(d,kicker,title,sub):
    d.text(64,56,kicker,13,BLUE,weight=700)
    d.text(64,80,title,28,INK,weight=700)
    d.text(64,128,sub,15,MUT,w=1232)


GRN='#1E7A46'; RED='#B3261E'
def box(title,items,c):
    li=''.join(f'<li style="margin: 0">{i}</li>' for i in items)
    return f'<div style="flex: 1; min-width: 0; box-sizing: border-box; padding: 24px; background: #fff; border: 1px solid {LINE}; border-radius: 14px; display: flex; flex-direction: column; gap: 12px"><div style="font-size: 13px; line-height: 20px; font-weight: 700; color: {c}">{title}</div><ul style="margin: 0; padding-left: 20px; font-size: 15px; line-height: 26px; display: flex; flex-direction: column; gap: 6px">{li}</ul></div>'
def note(t): return f'<p style="margin: 0; font-size: 14px; line-height: 22px; color: {MUT}">{t}</p>'
REC=chip('추천',BLUE)


# ---------- 1. Main ----------
main=f'''<div style="{ROOT}">
<div style="display: flex; flex-direction: column; gap: 12px">
<div style="font-size: 13px; line-height: 20px; font-weight: 700; color: {BLUE}">법인별 분산 관리 · 전환 2순위(결정 D5) · 시안 1판 · 2026-12-22</div>
<h1 style="margin: 0; font-size: 40px; line-height: 52px; font-weight: 700">iDRAC 스캔 대역과 계정을 법인으로 옮긴다</h1>
<p style="margin: 0; max-width: 1000px; font-size: 17px; line-height: 28px; color: {MUT}">물리서버는 지금 중앙이 스캔 대역과 iDRAC 계정을 저장하고, 스캔할 때마다 그 계정을 엣지로 내려보냅니다. vCenter 와 같은 틀(법인이 접속 정보의 주인 · 중앙은 귀속의 주인 · 중앙에 비밀번호 없음)로 맞추되, 방향이 반대라 「넘겨주기」 절차가 하나 더 필요합니다.</p>
</div>
<div style="display: flex; gap: 24px">
{box('코드에서 확인한 현재 상태 (main 84c40ad6 기준)',[
 '스캔 대역 · Dell 계정 · HPE iLO 계정은 <b>중앙</b>에 저장합니다(idrac-scan-ranges.json). 대역마다 「스캔 주체」 로 엣지 이름을 적습니다.',
 '중앙은 주기 스캔 때마다 대역의 IP 목록과 <b>계정 · 비밀번호를 실은 스캔 작업</b>을 엣지로 보냅니다(엣지가 가져가는 길 · 중앙이 밀어 넣는 길 두 가지).',
 '엣지는 현지에서 스캔해 찾은 서버를 <b>자기 등록부에 계정과 함께</b> 저장하고, 그 뒤 전력 · 부품 · 온도 수집은 엣지가 혼자 합니다. 중앙은 그 결과를 가져갑니다.',
 '비밀이 내려가는 길이 하나 더 있습니다 — 옛 「엣지별 IP 배정」(agent-assignments.json).',
 '엣지 포탈에도 같은 스캔 대역 화면과 주기 스캐너가 들어 있습니다. 엣지에 직접 넣은 대역은 엣지가 혼자 스캔하지만, 중앙은 그런 대역이 있는지 모릅니다.',
 '원격 전원 · 위치 LED 요청은 이미 비밀 없이 「서버 id + 동작」 만 엣지로 보냅니다.'],ORG)}
{box('바꾸려는 모습',[
 '스캔 대역과 계정은 법인 포탈(엣지)이 갖습니다. 엣지가 자기 주기로 스캔하고, 중앙은 계정을 내려보내지 않습니다.',
 '엣지는 비밀을 뺀 <b>대역 요약</b>을 중앙으로 올립니다. 중앙 대역 목록에 「법인 관리」 항목으로 보입니다(비밀번호 없음 — 결정 D3).',
 '어느 법인 · 데이터센터의 대역인지는 중앙이 정합니다.',
 '이미 엣지가 스캔하던 대역은 <b>한 번 넘겨주고</b> 중앙 비밀번호를 지웁니다. 서버 수집은 멈추지 않습니다(서버별 계정이 이미 엣지에 있습니다).',
 '중앙의 「지금 스캔」 은 「그 대역을 스캔하라」 는 비밀 없는 요청으로 바뀝니다.'],BLUE)}
</div>
{h2('vCenter 전환과 같은 것 · 다른 것')}
{tbl([('항목',18),('vCenter (v3.107 ~ v3.111 구현)',34),('iDRAC (이 시안)',48)],[
 ['틀','엣지가 비밀 없는 등록 요약을 올리고 중앙이 「법인 관리」 항목을 만든다','같습니다. 요약의 단위가 vCenter 한 대가 아니라 <b>대역</b>입니다.'],
 ['지금 비밀이 있는 곳','엣지 + 중앙(이중 등록 흔적)','중앙(대역 계정) + 엣지(서버별 계정). 엣지에는 <b>대역 계정이 없습니다</b>.'],
 ['전환할 때 비밀','엣지가 이미 갖고 있어 옮길 것이 없었음','대역 계정을 엣지에 한 번 넘겨줘야 새 서버를 계속 찾을 수 있습니다(결정 I1).'],
 ['수집 연속성','표지만 바꿈','서버 수집은 그대로. 바뀌는 것은 「누가 스캔을 시작하는가」 뿐입니다.'],
 ['승인 단위','vCenter 한 대','대역. 발견된 서버를 한 대씩 승인하지 않습니다(물리서버 약 2,000대).'],
 ['담당 엣지를 바꿀 때','새 엣지에서 비밀 다시 입력(V7)','같습니다. 지금도 스캔 주체를 바꾸면 저장 비밀번호를 버립니다(v2.606).'],
])}
{h2('결정이 필요한 항목 8가지','추천에 이유를 붙였습니다. 「권고대로」 라고 하시면 추천으로 진행합니다.')}
{tbl([('번호',6),('정할 것',22),('선택지',44),('추천 이유',28)],[
 ['I1','중앙에 있는 대역 · 계정을 법인으로 옮기는 방법',f'가. 법인 관리자가 엣지 포탈에서 다시 입력<br>나. 전환할 때 한 번 넘겨주고, 엣지가 저장했다는 회신과 엣지 자체 스캔 한 번의 성공을 본 뒤 중앙 비밀번호를 지움 {REC}<br>다. 중앙에 그대로 두고 표지만 바꿈','그 계정은 지금도 스캔 때마다 같은 길로 엣지에 내려갑니다. 마지막 한 번을 더 보내는 것이라 새 노출이 없습니다. 법인마다 다시 입력하면 오타로 iDRAC 계정이 잠길 수 있습니다.'],
 ['I2','전환 뒤 중앙의 「지금 스캔」',f'가. 없앰 — 법인만 스캔을 시작<br>나. 중앙도 누를 수 있되 「대역 id」 만 전달하고 계정은 엣지 것을 씀 {REC}','결정 D3 의 「비상 대행은 비밀 없는 작업 전달」 과 같습니다. 전원 · LED 요청이 이미 이 방식입니다.'],
 ['I3','대역의 법인 · 데이터센터',f'가. 법인은 엣지에 정해 둔 값(vCenter V1 과 같은 값), 데이터센터는 중앙이 대역마다 지정. 정해 둔 법인이 없거나 둘 이상인 엣지는 승인 대기 {REC}<br>나. 엣지가 입력한 값을 그대로 씀','귀속은 계정 범위 판정에 쓰는 값이라 엣지가 정할 수 없다는 규칙을 그대로 지킵니다.'],
 ['I4','법인 관리 대역에서 새로 발견된 서버',f'가. 승인된 대역의 서버는 바로 보임 {REC}<br>나. 서버마다 승인','서버가 약 2,000대입니다. 승인은 대역 단위로 한 번이면 됩니다.'],
 ['I5','같은 IP 를 두 대역(두 엣지)이 스캔할 때',f'가. 막지 않고 「대역 겹침」 으로 표시. 서버는 지금처럼 물리 식별키로 한 번만 셈 {REC}<br>나. 나중에 등록한 쪽을 거절','대역의 주인이 법인이라 중앙이 등록을 거절할 수 없습니다. 같은 서버를 두 엣지가 로그인하면 계정 잠금 위험이 있어 표시는 눈에 띄게 합니다.'],
 ['I6','중앙이 직접 스캔하는 대역',f'가. 그 법인 엣지가 대역에 닿는 것을 확인한 뒤 법인별로 전환. 엣지가 없는 법인은 중앙 관리로 둠 {REC}<br>나. 이번에는 손대지 않음','결정 D6(엣지 없는 법인은 중앙 관리)과 같습니다. vCenter 전환 절차 나와 같은 순서입니다.'],
 ['I7','옛 「엣지별 IP 배정」 경로',f'가. 남은 배정을 대역으로 합쳐 함께 넘기고 그 경로를 닫음 {REC}<br>나. 그대로 둠','비밀이 내려가는 두 번째 길입니다. 남겨 두면 「중앙에 비밀번호 없음」 이 완성되지 않습니다.'],
 ['I8','스캔 주기',f'가. 법인이 정하고 중앙은 보기만 {REC}<br>나. 중앙이 정해 내려보냄','vCenter 의 수집 주기와 같은 주인입니다. 엣지 주기 스캐너가 이미 자기 설정으로 돕니다.'],
])}
{note('이 시안이 다루지 않는 것: 서버 화면의 표시 · 전력 집계 · 부품 장애 판정은 바뀌지 않습니다. 스캔 없이 한 대씩 등록한 서버와 OME 등록은 5번 판 「범위 밖」 에 따로 적었습니다.')}
</div>'''
page('Main.dc.html','요약과 결정 항목',1360,2300,main)

# ---------- 2. AsIs ----------
H=800
d=D(); dtitle(d,'구성도 1','현재 — 계정은 중앙에 있고 스캔할 때마다 내려간다','중앙이 대역과 계정을 저장하고 스캔 작업에 실어 엣지로 보냅니다. 엣지는 찾은 서버를 계정과 함께 자기 등록부에 저장해 수집합니다.')
d.band(64,192,560,380,'#FCF1E6','#EBCBA6','법인 A',ORG)
d.card(96,248,200,272,'<b>iDRAC · iLO</b><br>법인 데이터센터의<br>물리서버')
d.card(392,248,200,88,'<b>엣지 스캔 워커</b><br>받은 계정으로 현지 스캔')
d.card(392,432,200,88,'<b>엣지 서버 등록부 · 수집</b><br>서버별 계정을 저장',fs=13)
d.h(392,297,292,'엣지 스캔 워커가 iDRAC 을 스캔')
d.lab(344,262,'스캔',w=40)
d.v(492,336,431,'엣지 스캔 워커가 찾은 서버를 엣지 등록부에 계정과 함께 등록')
d.lab(544,376,'③ 등록',w=60)
d.h(392,297,476,'엣지 수집기가 iDRAC 에서 전력과 부품 정보를 수집')
d.lab(344,446,'수집',w=40)
d.band(736,192,560,380,'#EAF1FB','#B9CFF0','중앙 포탈(한국)',BLUE)
d.card(768,248,200,88,'<b>스캔 대역 저장</b><br>대역 · 계정 · 비밀번호',bd=RED)
d.card(1064,248,200,88,'<b>중앙 관리자</b><br>대역과 계정을 입력')
d.card(768,432,200,88,'<b>서버 자료 보관</b><br>엣지에서 가져옴')
d.card(1064,432,200,88,'<b>전체 화면</b><br>서버 · 전력 · 부품')
d.h(1064,969,292,'중앙 관리자가 스캔 대역과 계정을 입력')
d.lab(1016,262,'① 입력',w=60)
d.h(768,593,292,'중앙이 계정을 실은 스캔 작업을 엣지로 보냄',color=RED)
d.lab(680,262,'② 스캔 작업',w=100,color=RED)
d.lab(680,304,'계정이 실려 감',w=110,color=RED)
d.h(592,767,476,'중앙이 엣지에서 서버 자료를 가져감',color=ORG)
d.lab(680,446,'④ 서버 자료',w=100,color=ORG)
d.h(968,1063,476,'받은 서버 자료가 전체 화면으로')
px=[64,484,904]; pt=['<b>중앙에 쌓이는 계정</b><br>28개 법인의 iDRAC · iLO 계정이 중앙 한 파일에 있습니다. 결정 D3(자격증명은 법인에만)와 어긋납니다.','<b>스캔마다 내려가는 비밀번호</b><br>주기 스캔 때마다 계정이 WAN 을 건넙니다. 길도 둘입니다(대역 스캔 작업 · 옛 엣지별 배정).','<b>법인이 고칠 수 없음</b><br>대역이 늘거나 계정이 바뀌면 중앙에 요청해야 합니다. 엣지에 직접 넣은 대역은 중앙이 모릅니다.']
for x,t in zip(px,pt): d.card(x,632,392,112,t,align='flex-start')
page('AsIs.dc.html','현재 구조',1360,H,f'<div style="{droot(H)}">\n{d.out()}\n</div>')

# ---------- 3. ToBe ----------
H=840
d=D(); dtitle(d,'구성도 2','제안 — 대역과 계정은 법인에, 중앙에는 요약만','엣지가 자기 대역을 자기 주기로 스캔하고, 비밀을 뺀 대역 요약을 올립니다. 중앙은 법인 · 데이터센터 귀속만 정합니다.')
d.band(64,192,560,380,'#FCF1E6','#EBCBA6','법인 A — 대역 · 계정의 주인',ORG)
d.card(96,248,200,272,'<b>iDRAC · iLO</b><br>법인 데이터센터의<br>물리서버')
d.card(392,248,200,88,'<b>엣지 스캔 대역</b><br>대역 · 계정 · 자체 주기',bd=GRN)
d.card(392,432,200,88,'<b>엣지 서버 등록부 · 수집</b><br>서버별 계정(지금과 같음)',fs=13)
d.h(392,297,292,'엣지가 자기 대역을 자기 주기로 스캔',color=GRN)
d.lab(344,262,'스캔',w=40,color=GRN)
d.v(492,336,431,'찾은 서버를 엣지 등록부에 등록')
d.lab(544,376,'등록',w=40)
d.h(392,297,476,'엣지 수집기가 iDRAC 에서 전력과 부품 정보를 수집')
d.lab(344,446,'수집',w=40)
d.band(736,192,560,380,'#EAF1FB','#B9CFF0','중앙 포탈(한국) — 귀속의 주인',BLUE)
d.card(768,248,200,88,'<b>법인 대역 요약</b><br>비밀 없음 · 판 번호',bd=GRN)
d.card(1064,248,200,88,'<b>대역 목록</b><br>「법인 관리」 항목<br>비밀번호 없음',bd=GRN,fs=13)
d.card(768,432,200,88,'<b>서버 자료 보관</b><br>엣지에서 가져옴')
d.card(1064,432,200,88,'<b>전체 화면</b><br>법인 · 데이터센터는 중앙 값',fs=13)
d.h(592,767,292,'엣지가 비밀 없는 대역 요약을 중앙으로 올림',color=GRN)
d.lab(680,262,'① 대역 요약 올림',w=130,color=GRN)
d.lab(680,304,'새로 만드는 경로',w=130,color=GRN)
d.h(968,1063,292,'대역 요약에서 중앙 대역 목록의 법인 관리 항목을 만듦',color=GRN)
d.lab(1016,262,'② 자동',w=60,color=GRN)
d.h(592,767,476,'중앙이 엣지에서 서버 자료를 가져감',color=ORG)
d.lab(680,446,'서버 자료',w=80,color=ORG)
d.h(968,1063,476,'받은 서버 자료가 전체 화면으로')
d.v(1164,336,431,'대역 목록의 귀속이 전체 화면의 법인과 데이터센터를 정함',color=BLUE)
d.lab(1216,376,'귀속',w=40,color=BLUE)
d.card(96,604,496,72,'<b>법인 관리자</b> — 엣지 포탈에서 대역 · 계정 · 주기를 등록하고 고침',align='flex-start')
d.card(768,604,496,72,'<b>중앙 관리자</b> — 대역의 데이터센터 지정 · 승인 대기 · 겹침 확인 · 「지금 스캔」 요청(비밀 없음)',align='flex-start',fs=13)
px=[64,484,904]; pt=['<b>중앙에 계정 없음</b><br>법인 관리 대역은 중앙에 계정 칸이 없습니다. 넘겨준 뒤 중앙 것을 지웁니다.','<b>내려가는 비밀 없음</b><br>스캔 작업에 계정을 싣지 않습니다. 중앙의 요청은 「대역 id」 뿐입니다.','<b>법인이 직접 고침</b><br>대역 추가 · 계정 변경이 법인 포탈에서 끝나고, 요약과 작업 기록으로 중앙에 보입니다.']
for x,t in zip(px,pt): d.card(x,712,392,88,t,align='flex-start')
page('ToBe.dc.html','제안 구조',1360,H,f'<div style="{droot(H)}">\n{d.out()}\n</div>')

# ---------- 4. Process ----------
proc=f'''<div style="{ROOT}">
<div style="display: flex; flex-direction: column; gap: 4px">
<div style="font-size: 13px; line-height: 20px; font-weight: 700; color: {BLUE}">전환 절차 · 주인 · 예외</div>
<h1 style="margin: 0; font-size: 28px; line-height: 40px; font-weight: 700">어떻게 옮기고, 누가 무엇의 주인이며, 어긋날 때 어떻게 되는가</h1>
</div>
{h2('전환 절차 가 — 이미 엣지가 스캔하는 대역','서버 수집은 멈추지 않습니다. 「누가 스캔을 시작하고 계정을 갖는가」 만 바뀝니다.')}
{tbl([('단계',6),('하는 일',40),('누가',14),('확인 · 되돌리기',40)],[
 ['1','엣지를 새 판으로 올리면 엣지 자기 대역의 요약(지금은 대부분 0건)이 중앙에 올라옵니다. 이 단계에서는 동작이 바뀌지 않습니다.','자동','중앙 「법인 대역 대조」 보기에 엣지별 요약과 중앙 대역이 나란히 보입니다.'],
 ['2','중앙 대역 가운데 스캔 주체가 엣지인 것을 골라 「법인 관리로 전환」 을 누릅니다. 먼저 미리 보기 — 대상 대역 · 넘겨줄 계정 수 · 지워질 중앙 비밀번호 수 · 받을 엣지의 판.','중앙 관리자','엣지 판이 낮아 넘겨받기를 모르면 그 대역은 대상에서 빼고 사유를 보입니다.'],
 ['3','중앙이 그 대역(대역 · 계정 · iLO 계정 · 서비스 이름)을 엣지로 <b>한 번</b> 넘겨줍니다. 엣지는 자기 대역 저장소에 넣고 「저장함」 을 회신합니다. 이때까지 중앙 주기 스캔은 그대로 돕니다.','자동','회신이 없거나 실패면 아무것도 바꾸지 않습니다. 화면에 「넘겨주기 실패」 와 사유.'],
 ['4','엣지가 그 대역을 자기 주기 스캔으로 한 번 끝내고, 요약에 같은 대역과 「마지막 스캔 성공」 이 올라오면 — 중앙 주기 스캔을 멈추고 <b>중앙 비밀번호를 지우며</b> 항목에 「법인 관리」 표지를 붙입니다.','자동','그 사이 한 주기는 「전환 중」 표시. 정해진 시간 안에 요약이 오지 않으면 표지를 붙이지 않고 중앙 스캔을 계속합니다(비밀번호도 그대로).'],
 ['5','그 뒤로 대역 · 계정은 법인 포탈에서만 고칩니다. 중앙 화면에서는 데이터센터 지정 · 「지금 스캔」 요청만 할 수 있습니다.','법인 관리자','되돌리기: 「중앙 관리로 되돌림」 — 표지를 떼고, 중앙이 다시 스캔하려면 계정을 다시 입력합니다(vCenter 와 같음).'],
])}
{note('4단계의 「같은 대역」 판정은 IP 집합이 같은지로 봅니다. 엣지가 받은 뒤 대역을 고쳤다면 같지 않으므로 자동으로 넘어가지 않고 사람이 확인합니다.')}
{h2('전환 절차 나 — 중앙이 직접 스캔하는 대역','스캔과 수집의 주체가 모두 중앙에서 엣지로 바뀝니다. 엣지 수집이 확인된 뒤에만 중앙 것을 멈춥니다.')}
{tbl([('단계',6),('하는 일',40),('누가',14),('확인 · 되돌리기',40)],[
 ['1','법인 포탈에서 같은 대역을 등록합니다. 계정은 법인에서 입력합니다(중앙이 직접 수집하던 서버의 계정은 넘겨주지 않습니다 — 엣지가 그 망에 닿는지부터 확인해야 합니다).','법인 관리자','중앙 대조 보기에 「양쪽 등록 — 전환 준비」. 화면 자료는 아직 중앙 수집분입니다.'],
 ['2','엣지 스캔이 끝나면 발견 서버 수를 중앙 수집분과 나란히 봅니다(서비스 태그 기준으로 양쪽에 있는 수 · 한쪽에만 있는 수).','자동 + 중앙 관리자','한쪽만 0 이거나 엣지 요약이 낡았으면 전환을 막습니다. 모름은 통과가 아닙니다.'],
 ['3','「법인 관리로 전환」 — 중앙 스캔과 그 서버들의 중앙 수집을 멈추고 엣지 자료로 바꿉니다. 중앙의 대역 계정과 서버별 계정을 지웁니다.','중앙 관리자','전환 직후 한 주기 「전환 중」. 서버 이력(전력 · 부품 · 온도)은 서비스 태그로 이어 봅니다.'],
 ['4','되돌리기: 「중앙 관리로 되돌림」 + 계정 다시 입력.','중앙 · 법인 관리자','두 곳이 같은 서버에 로그인하는 기간은 1 ~ 3단계뿐입니다. 그동안 인증 실패가 나면 양쪽 모두 주기 수집을 멈춥니다(기존 규칙).'],
])}
{h2('항목별 주인','「주인」 만 고칠 수 있습니다. 다른 쪽은 읽기만 합니다.')}
{tbl([('항목',26),('주인',12),('중앙 화면',26),('비고',36)],[
 ['대역(IP 범위)','법인','보기만','요약으로 올립니다(겹침 판정 · IP 관리 화면에 필요).'],
 ['Dell 계정 · iLO 계정 · 비밀번호','법인','보이지 않음','올리지 않습니다. 「계정 있음」 표시도 중앙에 두지 않습니다.'],
 ['스캔 주기 · 켜짐 · 등록 방식','법인 (I8)','보기만','—'],
 ['서비스 이름','법인','보기만','대역을 구분하는 이름표.'],
 ['법인','중앙 (I3)','엣지별로 미리 정함','vCenter 에서 정해 둔 값을 같이 씁니다.'],
 ['데이터센터','중앙 (I3)','대역마다 고침','v3.105 의 장비 → 데이터센터 연결과 같은 사이트 목록.'],
 ['담당 엣지','법인이 등록한 엣지','보기만','다른 엣지로 옮기려면 새 엣지에 등록하고 옛 엣지에서 지웁니다.'],
 ['「지금 스캔」','양쪽 (I2)','요청만(대역 id)','실행과 계정은 엣지.'],
 ['마지막 스캔 결과(시각 · 발견 수 · 인증 실패 수)','엣지가 올림','보기만','IP · 서버 목록은 지금처럼 서버 자료로 옵니다.'],
])}
{h2('어긋나는 경우 열 가지')}
{tbl([('경우',26),('중앙의 처리',44),('화면 표시',30)],[
 ['두 엣지의 대역이 겹침','막지 않습니다. 겹치는 IP 수를 세어 보이고, 서버는 물리 식별키로 한 번만 셉니다(I5).','「대역 겹침 — 엣지 이름 · IP 수」'],
 ['넘겨주기 회신이 없음 · 실패','아무것도 바꾸지 않습니다. 중앙 스캔 · 비밀번호 그대로.','「넘겨주기 실패」 + 사유'],
 ['넘겨준 뒤 엣지 스캔이 인증 실패','표지를 붙이지 않습니다. 엣지는 인증 실패한 서버의 주기 수집을 멈춥니다(기존 규칙).','「전환 보류 — 엣지 스캔 인증 실패 N대」'],
 ['엣지 판이 낮음','넘겨주기 대상에서 뺍니다. 판을 모르면 통과시키지 않습니다.','「엣지 업그레이드 필요」'],
 ['공유 토큰 엣지가 요약을 올림','받아 두되 항목을 만들지 않습니다(vCenter 와 같음).','「승인 대기 — 개별 토큰 필요」'],
 ['법인이 정해지지 않은 엣지','대역을 승인 대기로 둡니다. 그 대역에서 발견된 서버는 「법인 미지정」 으로만 보입니다.','「승인 대기」 + 법인 고르기'],
 ['엣지가 대역 저장소를 읽지 못함','엣지가 올리기를 건너뛰고 그 사실을 상태로 올립니다. 중앙은 삭제로 보지 않습니다.','「법인 대역 못 읽음」'],
 ['엣지가 오래 올리지 않음','항목과 서버 자료를 지우지 않습니다.','「요약 낡음」 + 마지막 수신 시각'],
 ['법인에서 대역을 지움','항목 · 그 대역에서 발견된 서버의 이력을 그대로 두고 표시만 바꿉니다.','「법인에서 삭제됨」 + 확인 버튼'],
 ['중앙 「지금 스캔」 인데 엣지가 스캔 중 · 응답 없음','요청을 한 번만 보냅니다. 다시 보내지 않습니다(계정 잠금 방지).','「엣지 스캔 중」 · 「요청 전달 실패」'],
])}
</div>'''
page('Process.dc.html','전환 절차와 주인',1360,2700,proc)

# ---------- 5. Screen + stages ----------
def st(t,c): return chip(t,c)
scr=f'''<div style="{ROOT}">
<div style="display: flex; flex-direction: column; gap: 4px">
<div style="font-size: 13px; line-height: 20px; font-weight: 700; color: {BLUE}">화면 · 구현 단계 · 범위</div>
<h1 style="margin: 0; font-size: 28px; line-height: 40px; font-weight: 700">중앙 화면의 모습과 만드는 순서</h1>
</div>
{h2('중앙 설정 › iDRAC 스캔 대역에 더해지는 것','열 세 개(관리 주체 · 데이터센터 · 등록 상태)와 「법인 대역 대조」 보기를 더합니다. 아래는 표시 예이고 이름 · 수치는 꾸민 값입니다.')}
{tbl([('법인 · 서비스',16),('대역',14),('관리 주체',9),('스캔 주체',11),('데이터센터',12),('등록 상태',18),('할 수 있는 일',20)],[
 ['한국 · 본사','10.10.0.0/24 외 2',st('중앙',MUT),'중앙 직접','서울 1센터','—','지금과 같음(수정 · 삭제 · 스캔)'],
 ['폴란드 · MES','10.94.10.1-200',st('법인',GRN),'edge-pl-1','브로츠와프 A동',st('일치',GRN),'데이터센터 지정 · 지금 스캔 요청 · 되돌림'],
 ['폴란드 · ERP','10.94.20.0/24',st('중앙',MUT),'edge-pl-1','(미지정)',st('전환 대상',BLUE),'법인 관리로 전환(넘겨줄 계정 1 · 지울 비밀번호 1)'],
 ['미국 · 설계','10.50.0.0/23',st('중앙',MUT),'edge-us-1','—',st('전환 중',BLUE),'엣지 첫 스캔을 기다리는 중'],
 ['미국 · 시험','10.51.4.0/24',st('법인',GRN),'edge-us-2','(미지정)',st('승인 대기',ORG),'법인 · 데이터센터를 정하고 승인'],
 ['인도 · 생산','10.70.1.0/24',st('법인',GRN),'edge-in-1 · edge-in-2','첸나이',st('대역 겹침 · 64',RED),'두 엣지의 대역을 나란히 보고 법인에 알림'],
 ['독일 · 물류','10.33.2.0/24',st('법인',GRN),'edge-de-1','함부르크',st('법인에서 삭제됨',RED),'확인하고 지움 · 그대로 둠'],
])}
{note('법인 포탈(엣지) 쪽은 지금의 스캔 대역 화면을 그대로 씁니다. 바뀌는 것은 맨 위 한 줄(「이 대역은 중앙에 요약으로 올라갑니다 · 마지막으로 올린 시각 · 중앙이 받은 판」)과, 중앙이 정한 법인 · 데이터센터를 읽기 전용으로 보여 주는 칸, 그리고 「스캔 주체」 칸을 없애는 것(엣지에서는 늘 그 엣지)입니다.')}
{h2('구현 단계','vCenter 때의 5단계 가운데 마지막 「5 iDRAC」 을 넷으로 나눈 것입니다. 단계마다 따로 내놓을 수 있습니다.')}
{tbl([('단계',7),('내용',45),('동작 변화',22),('규모(추정)',10),('필요한 결정',16)],[
 ['5-1','엣지 → 중앙 대역 요약 올리기(판 번호 · 정제 · 못 읽음 상태), 중앙 저장, 「법인 대역 대조」 보기(읽기 전용) · 옛 엣지별 배정이 남은 엣지 수 세기','없음 — 보기만 추가','중간','—'],
 ['5-2','전환 절차 가 — 넘겨주기 · 엣지 저장 회신 · 첫 스캔 확인 · 중앙 비밀번호 지움 · 「법인 관리」 표지 · 중앙 화면 잠금 · 되돌림','전환한 대역만','큼','I1 · I8'],
 ['5-3','비밀 없는 「지금 스캔」 요청 · 대역의 데이터센터 지정 · 승인 대기 · 대역 겹침 · 법인에서 삭제됨','법인 관리 대역','중간','I2 · I3 · I4 · I5'],
 ['5-4','전환 절차 나(중앙 직접 스캔 대역) · 옛 엣지별 배정 경로 닫기','법인별로 진행','큼','I6 · I7'],
])}
{h2('범위 밖 · 따로 정할 것')}
{tbl([('항목',24),('지금',38),('이 시안에서',38)],[
 ['스캔 없이 한 대씩 등록한 서버','엣지 등록부에 넣은 것은 엣지가 수집하고 중앙에 보입니다. 중앙 등록부에 넣은 것은 중앙이 직접 수집합니다.','엣지 쪽은 그대로. 중앙 쪽은 전환 절차 나의 대상이 될 수 있으나 5-4 에서 수를 보고 정합니다.'],
 ['OME(OpenManage Enterprise) 등록','등록한 노드가 수집합니다.','손대지 않습니다. 물리서버 다음 순서(스토리지)를 할 때 함께 봅니다.'],
 ['엣지 이관 화면(v3.104)','iDRAC 대역은 넣지 않았습니다(스캔 주체를 바꾸면 비밀을 버리기 때문).','전환 뒤에는 대역이 법인 것이라 「이관」 = 새 엣지에 등록 + 옛 엣지에서 삭제. 화면에는 겹침 표시로 돕습니다.'],
 ['IP 관리(IPMS)의 iDRAC 대역 표시','중앙 대역 저장소를 읽습니다.','법인 관리 대역은 요약의 대역으로 보입니다(계정 없이).'],
 ['서버 원격 접속(콘솔) · 전원 · LED','지금 구조 그대로.','바뀌지 않습니다.'],
])}
{h2('확인하지 못한 것')}
{note('① 운영에서 스캔 주체가 엣지인 대역과 중앙 직접 대역이 각각 몇 개인지, 옛 엣지별 배정을 아직 쓰는 엣지가 있는지는 이 저장소에서 알 수 없습니다 — 5-1 의 대조 보기가 셉니다. ② 엣지 포탈의 스캔 대역 화면과 주기 스캐너가 들어 있다는 것은 코드로 확인했지만, 운영 엣지에서 실제로 대역을 넣어 돌려 보지는 않았습니다. ③ 규모는 코드 분량을 보고 어림한 값입니다.')}
</div>'''
page('Screen.dc.html','화면 · 구현 단계 · 범위',1360,2100,scr)

order=['Main.dc.html','AsIs.dc.html','ToBe.dc.html','Process.dc.html','Screen.dc.html']
titles={'Main.dc.html':'1. 요약 · 결정 항목','AsIs.dc.html':'2. 현재 구조','ToBe.dc.html':'3. 제안 구조','Process.dc.html':'4. 전환 절차 · 주인 · 예외','Screen.dc.html':'5. 화면 · 구현 단계 · 범위'}
hs=json.load(open('./heights.json')) if os.path.exists('./heights.json') else {}
pos={'Main.dc.html':(0,0),'AsIs.dc.html':(1440,0),'ToBe.dc.html':(2880,0),'Process.dc.html':(1440,960),'Screen.dc.html':(2880,960)}
boards={}
for k in order:
    x,y=pos[k]; boards[k]={'x':x,'y':y,'w':1360,'h':hs.get(k,1000),'title':titles[k]}
idx={'v':3,'createdOnFiles':{'v':1,'at':'2026-12-22T08:10:00Z'},'title':'iDRAC 법인 전환 시안','launch':{'view':'canvas'},'pages':[],'boards':boards,'order':order,'notes':{'t1':{'x':0,'y':-300,'text':'iDRAC 법인 전환 시안','kind':'title1','maxW':4240}},'designSystems':[]}
json.dump(idx,open(os.path.join(OUT,'canvas.json'),'w'),ensure_ascii=False)
