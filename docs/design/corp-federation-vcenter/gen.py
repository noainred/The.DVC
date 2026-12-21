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
<div style="font-size: 13px; line-height: 20px; font-weight: 700; color: {BLUE}">법인별 분산 관리 · 전환 1순위(결정 D5) · 시안 1판 · 2026-12-19</div>
<h1 style="margin: 0; font-size: 40px; line-height: 52px; font-weight: 700">vCenter 는 법인에서 한 번만 등록한다</h1>
<p style="margin: 0; max-width: 1000px; font-size: 17px; line-height: 28px; color: {MUT}">지금은 법인 엣지가 수집하는 vCenter 도 중앙에서 같은 id 로 한 번 더 등록해야 화면에 나옵니다. 법인 엣지의 등록분에서 중앙 항목을 만들고, 중앙에는 비밀번호를 두지 않는 구조를 제안합니다. 같은 틀을 다음 순서인 iDRAC 물리서버에도 씁니다.</p>
</div>
<div style="display: flex; gap: 24px">
{box('코드에서 확인한 현재 상태 (main 7929f855 기준)',['엣지는 자기 등록부(vcenters.json)로 vCenter 를 직접 수집해 중앙으로 올립니다. 중앙이 설정을 내려보내는 경로는 없습니다.','중앙은 올라온 자료를 받아 두지만, <b>중앙 등록부에 같은 id 가 「엣지 수집」 방식으로 있을 때만</b> 전체 화면에 싣습니다(store.js 의 사이트 위임 분기).','중앙 등록은 주소와 계정이 필수이고, 직접 수집하던 항목을 엣지 수집으로 바꿔도 저장된 비밀번호가 그대로 남습니다(vcenter/registry.js normalize).','vCenter 의 지역 값은 계정 범위 판정에 쓰이는 값이라 엣지가 보낸 값이 아니라 중앙 등록부 값이 이깁니다(v2.611 규칙).','올린 자료의 주인은 「처음 올린 엣지」 이고, 다른 엣지는 덮어쓸 수 없습니다. 바꾸려면 중앙 관리자가 해제 · 지정합니다.'],ORG)}
{box('바꾸려는 모습',['법인 관리자가 법인 포탈(엣지)에서 vCenter 를 등록하면 중앙 화면에 나타납니다. 중앙에서 다시 입력하지 않습니다.','주소 · 계정 · 비밀번호 · 수집 주기는 법인이 주인입니다. 중앙에는 비밀번호가 없습니다(결정 D3).','어느 법인 · 지역 · 데이터센터에 속하는지는 중앙이 주인입니다. 엣지가 스스로 정할 수 없습니다.','이미 엣지가 수집 중인 vCenter 는 수집을 멈추지 않고 표지만 바꿔 전환합니다.','등록 · 수정 · 삭제는 v3.106.0 의 엣지 작업 기록으로 중앙에 모입니다.'],BLUE)}
</div>
{h2('핵심 규칙 여섯 가지')}
{tbl([('규칙',20),('내용',50),('이어 쓰는 기존 코드',30)],[
 ['엣지가 등록 요약을 올린다','엣지가 자기 등록부에서 비밀을 뺀 요약(id · 이름 · 주소 · 위치 표시값 · 켜짐 · 점검중)을 중앙으로 올립니다. 판 번호를 붙여 늦게 온 옛 판은 버립니다.','엣지 설정 올리기(agent/configPush.js) · v3.106.0 작업 기록 올리기의 묶음 번호 방식'],
 ['중앙 항목은 올라온 요약에서 만든다','중앙 등록부에 「법인 관리」 표지가 붙은 항목이 생깁니다. 주소 · 계정 · 비밀번호 칸은 중앙에서 고칠 수 없고 비밀번호는 저장하지 않습니다.','중앙 등록부(vcenter/registry.js) — 표지 하나와 비밀 없는 항목 허용을 더함'],
 ['귀속은 중앙이 정한다','법인 · 지역 · 데이터센터는 중앙 값만 씁니다. 엣지가 보낸 요약에 이 값이 들어 있어도 읽지 않습니다.','지역은 등록부가 이김(store.js withRegistryRegion) · 법인 묶음(datacenters.json) · 랙 사이트 연결(v3.103.0)'],
 ['이름은 인증된 엣지 기준','개별 토큰으로 인증한 엣지가 올린 것만 자동으로 항목이 됩니다. 공유 토큰 엣지는 이름을 믿을 수 없으므로 승인 대기로만 둡니다.','개별 토큰의 이름 강제(routes/central.js) · 첫 등록 엣지 소유 규칙'],
 ['목록에서 빠졌다고 지우지 않는다','엣지가 올린 요약에서 vCenter 가 사라져도 중앙 항목과 이력은 그대로 두고 「법인에서 삭제됨」 으로 표시합니다. 엣지가 등록부를 읽지 못했을 때는 빈 목록을 올리지 않습니다.','못 읽으면 빈 목록 대신 오류(registryUnreadable 규칙)'],
 ['원본은 한 곳','항목마다 관리 주체가 「중앙」 또는 「법인」 중 하나입니다. 법인 관리 항목은 중앙에서 접속 정보를 고칠 수 없고, 중앙 관리 항목은 지금과 같습니다.','—(새로 만듦)'],
])}
{h2('결정이 필요한 항목 8가지','추천에 이유를 붙였습니다. 답이 없는 항목은 추천대로 진행하겠습니다.')}
{tbl([('번호',6),('정할 것',22),('선택지',44),('추천 이유',28)],[
 ['V1','법인이 새로 등록한 vCenter 가 중앙에 나타나는 방식',f'가. 항상 승인 대기 — 중앙 관리자가 법인 · 지역을 정해야 보임<br>나. 엣지에 법인 · 지역을 미리 정해 두면 바로 보이고, 정해 두지 않은 엣지는 승인 대기 {REC}<br>다. 전부 바로 보임','중앙이 다시 입력하지 않는다는 목표에 맞고, 귀속을 엣지가 정하지 못한다는 규칙도 지킵니다. 엣지마다 한 번만 정하면 됩니다.'],
 ['V2','전환한 항목의 중앙 저장 비밀번호',f'가. 전환하는 순간 지움 {REC}<br>나. 30일 보관 뒤 지움<br>다. 그대로 둠','D3(자격증명은 법인에만)와 같습니다. 되돌릴 때는 비밀번호를 다시 입력해야 합니다.'],
 ['V3','이름 · 위치(도시 · 좌표) 표시값의 주인',f'가. 법인 {REC}<br>나. 중앙','현지에서 아는 값입니다. 지역(범위 판정에 쓰는 값)은 이 항목과 별개로 중앙이 주인입니다.'],
 ['V4','점검중 표시',f'가. 법인만 켜고 끔<br>나. 법인이 켜면 수집을 멈추고, 중앙도 표시 · 알림 제외를 따로 켤 수 있음 {REC}','지금 동작과 같습니다. 중앙 운영자가 법인 연락 없이도 알림을 잠시 끌 수 있습니다.'],
 ['V5','법인에서 vCenter 를 지웠을 때 중앙',f'가. 「법인에서 삭제됨」 으로 표시하고 중앙 관리자가 확인해 지움 {REC}<br>나. 정한 기간 뒤 자동으로 지움<br>다. 바로 지움','실수로 지운 경우 이력 · 보고 자료를 잃지 않습니다.'],
 ['V6','전환 순서',f'가. 이미 엣지가 수집하는 vCenter 를 먼저 한꺼번에, 중앙이 직접 수집하는 vCenter 는 법인별로 나중에 {REC}<br>나. 법인 하나를 골라 전부 먼저','앞쪽은 수집 경로가 바뀌지 않아 위험이 가장 작습니다.'],
 ['V7','담당 엣지를 바꿀 때 비밀번호',f'가. 새 엣지에서 다시 입력 {REC}<br>나. 같은 법인 엣지끼리는 넘겨줌','엣지 사이에 비밀을 옮기는 경로를 만들지 않습니다. vCenter 수는 법인당 몇 개라 부담이 작습니다.'],
 ['V8','iDRAC 물리서버(다음 순서)',f'가. 같은 틀로 이어서 진행하되, 스캔 대역 부분만 짧은 추가 시안 {REC}<br>나. vCenter 를 운영해 본 뒤 다시 결정','5번 판에 차이를 정리했습니다. 스캔 계정을 중앙이 엣지로 내려보내는 경로가 있어 vCenter 보다 바꿀 것이 많습니다.'],
])}
</div>'''
page('Main.dc.html','요약과 결정 항목',1360,2000,main)

# ---------- 2. AsIs ----------
H=800
d=D(); dtitle(d,'구성도 1','현재 — 법인과 중앙에 두 번 등록','엣지가 수집해 올린 자료는 중앙 등록부에 같은 id 가 있어야 화면에 실립니다. 그래서 같은 vCenter 를 양쪽에서 등록합니다.')
d.band(64,192,560,380,'#FCF1E6','#EBCBA6','법인 A',ORG)
d.card(96,248,200,88,'<b>법인 관리자</b><br>엣지 포탈에서 등록')
d.card(392,248,200,88,'<b>엣지 등록부</b><br>주소 · 계정 · 비밀번호',bg='#fff')
d.card(392,432,200,88,'<b>엣지 수집기</b><br>현지에서 직접 수집')
d.card(96,432,200,88,'<b>vCenter</b><br>법인 데이터센터')
d.h(296,391,292,'법인 관리자가 엣지 등록부에 등록')
d.v(492,336,431,'엣지 등록부를 엣지 수집기가 읽음')
d.h(392,297,476,'엣지 수집기가 vCenter 를 수집')
d.lab(344,262,'① 등록',w=60)
d.lab(344,446,'수집',w=40)
d.band(736,192,560,380,'#EAF1FB','#B9CFF0','중앙 포탈(한국)',BLUE)
d.card(768,432,200,88,'<b>받은 자료 보관</b><br>주인 = 처음 올린 엣지')
d.card(1064,432,200,88,'<b>전체 화면</b><br>같은 id 가 있을 때만 실림')
d.card(1064,248,200,88,'<b>중앙 등록부</b><br>같은 id · 주소 · 계정<br>비밀번호가 남을 수 있음',fs=13)
d.card(768,248,200,88,'<b>중앙 관리자</b><br>같은 vCenter 를 다시 등록')
d.h(968,1063,292,'중앙 관리자가 중앙 등록부에 다시 등록')
d.lab(1016,262,'② 다시 등록',w=90)
d.h(592,767,476,'엣지 수집기가 중앙으로 수집 결과를 올림',color=ORG)
d.lab(680,446,'수집 결과 올림',w=110,color=ORG)
d.h(968,1063,476,'받은 자료가 전체 화면으로')
d.v(1164,336,431,'중앙 등록부가 전체 화면에 실을지 결정',color=BLUE)
d.lab(1216,376,'id 대조',w=60,color=BLUE)
px=[64,484,904]; pt=['<b>두 번 등록</b><br>법인이 등록한 뒤 중앙 관리자가 같은 id 로 다시 등록해야 보입니다. id 가 한 글자만 달라도 화면에 나오지 않습니다.','<b>중앙에 남는 비밀번호</b><br>직접 수집하던 vCenter 를 엣지 수집으로 바꿔도 저장된 비밀번호가 중앙에 남습니다. 결정 D3 와 어긋납니다.','<b>어긋남을 알 길이 없음</b><br>법인이 주소를 바꾸거나 지워도 중앙 등록부는 그대로입니다. 두 곳이 다르다는 표시가 없습니다.']
for x,t in zip(px,pt): d.card(x,632,392,112,t,align='flex-start')
page('AsIs.dc.html','현재 구조',1360,H,f'<div style="{droot(H)}">\n{d.out()}\n</div>')

# ---------- 3. ToBe ----------
H=840
d=D(); dtitle(d,'구성도 2','제안 — 법인에서 한 번 등록, 중앙 항목은 자동','엣지가 수집 결과와 함께 비밀을 뺀 등록 요약을 올리고, 중앙은 그 요약으로 항목을 만듭니다. 귀속(법인 · 지역 · 데이터센터)만 중앙이 정합니다.')
d.band(64,192,560,380,'#FCF1E6','#EBCBA6','법인 A — 접속 정보의 주인',ORG)
d.card(96,248,200,88,'<b>법인 관리자</b><br>엣지 포탈에서 등록')
d.card(392,248,200,88,'<b>엣지 등록부</b><br>주소 · 계정 · 비밀번호',bg='#fff')
d.card(392,432,200,88,'<b>엣지 수집기</b><br>현지에서 직접 수집')
d.card(96,432,200,88,'<b>vCenter</b><br>법인 데이터센터')
d.h(296,391,292,'법인 관리자가 엣지 등록부에 등록')
d.v(492,336,431,'엣지 등록부를 엣지 수집기가 읽음')
d.h(392,297,476,'엣지 수집기가 vCenter 를 수집')
d.lab(344,262,'① 등록',w=60)
d.lab(344,446,'수집',w=40)
d.band(736,192,560,380,'#EAF1FB','#B9CFF0','중앙 포탈(한국) — 귀속의 주인',BLUE)
d.card(768,248,200,88,'<b>법인 등록분</b><br>비밀 없는 요약 · 판 번호',bg='#fff',bd=GRN)
d.card(1064,248,200,88,'<b>중앙 등록부</b><br>「법인 관리」 항목<br>비밀번호 없음',bd=GRN,fs=13)
d.card(768,432,200,88,'<b>받은 자료 보관</b><br>주인 = 처음 올린 엣지')
d.card(1064,432,200,88,'<b>전체 화면</b><br>법인 · 지역은 중앙 값')
d.h(592,767,292,'엣지 등록부의 요약을 중앙 법인 등록분으로 올림',color=GRN)
d.lab(680,262,'② 등록 요약 올림',w=130,color=GRN)
d.lab(680,304,'새로 만드는 경로',w=130,color=GRN)
d.h(968,1063,292,'법인 등록분에서 중앙 등록부 항목을 만듦',color=GRN)
d.lab(1016,262,'③ 자동',w=60,color=GRN)
d.h(592,767,476,'엣지 수집기가 중앙으로 수집 결과를 올림',color=ORG)
d.lab(680,446,'수집 결과 올림',w=110,color=ORG)
d.h(968,1063,476,'받은 자료가 전체 화면으로')
d.v(1164,336,431,'중앙 등록부가 전체 화면에 실을지 결정',color=BLUE)
d.lab(1216,376,'id 대조',w=60,color=BLUE)
d.card(768,604,496,72,'<b>중앙 관리자</b> — 엣지마다 법인 · 지역을 한 번 정함. 승인 대기 · 충돌 · 삭제 표시만 처리',align='flex-start')
d.card(96,604,496,72,'<b>작업 기록</b> — 등록 · 수정 · 삭제가 엣지 작업 기록으로 중앙에 모임(v3.106.0)',align='flex-start')
px=[64,484,904]; pt=['<b>한 번 등록</b><br>법인이 등록하면 중앙 항목이 생깁니다. id 를 손으로 맞출 일이 없습니다.','<b>중앙에 비밀번호 없음</b><br>법인 관리 항목은 중앙에 비밀번호 칸이 없습니다. 전환할 때 남아 있던 것도 지웁니다.','<b>어긋남이 보임</b><br>법인이 주소를 바꾸면 요약이 다시 올라오고, 지우면 「법인에서 삭제됨」 으로 표시됩니다.']
for x,t in zip(px,pt): d.card(x,712,392,88,t,align='flex-start')
page('ToBe.dc.html','제안 구조',1360,H,f'<div style="{droot(H)}">\n{d.out()}\n</div>')

# ---------- 4. Process ----------
proc=f'''<div style="{ROOT}">
<div style="display: flex; flex-direction: column; gap: 4px">
<div style="font-size: 13px; line-height: 20px; font-weight: 700; color: {BLUE}">전환 절차 · 주인 · 예외</div>
<h1 style="margin: 0; font-size: 28px; line-height: 40px; font-weight: 700">어떻게 옮기고, 누가 무엇의 주인이며, 어긋날 때 어떻게 되는가</h1>
</div>
{h2('전환 절차 가 — 이미 엣지가 수집하는 vCenter','수집 경로는 그대로이고 표지와 비밀번호만 바뀝니다. 수집이 멈추는 순간이 없습니다.')}
{tbl([('단계',6),('하는 일',38),('누가',14),('확인 · 되돌리기',42)],[
 ['1','엣지를 새 판으로 올리면 등록 요약이 중앙에 올라옵니다. 이 단계에서는 화면 동작이 바뀌지 않습니다.','자동','중앙 「법인 등록분 대조」 화면에 엣지별 요약이 보입니다.'],
 ['2','중앙이 등록부 항목과 법인 등록분을 id 로 대조해 「일치 · 주소 다름 · 중앙에만 있음 · 법인에만 있음」 으로 나눠 보여 줍니다.','자동','주소가 다르면 전환 대상에서 빼고 사유를 표시합니다. 어느 쪽이 맞는지는 사람이 정합니다.'],
 ['3','일치하는 항목을 골라 「법인 관리로 전환」 을 누릅니다. 중앙 항목에 표지가 붙고 저장된 비밀번호를 지웁니다(V2).','중앙 관리자','작업 기록에 항목마다 한 줄. 전환 전에 대상 · 지워질 비밀번호 수를 미리 보여 줍니다.'],
 ['4','그 뒤로 접속 정보는 법인 포탈에서만 고칩니다. 중앙 화면에서는 귀속 · 표시 순서 · 점검중만 고칠 수 있습니다.','법인 관리자','되돌리기: 「중앙 관리로 되돌림」 — 표지를 떼고, 중앙이 직접 수집하려면 비밀번호를 다시 입력합니다.'],
])}
{h2('전환 절차 나 — 중앙이 직접 수집하는 vCenter','수집 주체가 중앙에서 엣지로 바뀝니다. 엣지 수집이 확인된 뒤에만 중앙 수집을 멈춥니다.')}
{tbl([('단계',6),('하는 일',38),('누가',14),('확인 · 되돌리기',42)],[
 ['1','법인 포탈에서 같은 id 로 vCenter 를 등록합니다. 비밀번호는 법인에서 입력합니다(중앙에서 내려보내지 않습니다).','법인 관리자','중앙 대조 화면에 「양쪽 등록 — 전환 준비」 로 보입니다. 이때까지 화면 자료는 중앙 수집분입니다.'],
 ['2','엣지가 올린 수집 결과가 중앙에 도착했는지, VM · 호스트 수가 중앙 수집분과 크게 다르지 않은지 확인합니다.','자동 + 중앙 관리자','차이가 크면 전환을 막고 수치를 나란히 보여 줍니다.'],
 ['3','「법인 관리로 전환」 — 중앙 수집을 멈추고 엣지 자료로 바꿉니다. 중앙 비밀번호를 지웁니다.','중앙 관리자','전환 직후 한 주기 동안 화면에 「전환 중」 표시. 엣지 자료가 끊기면 낡음 표시(지금과 같은 5분 기준).'],
 ['4','되돌리기: 「중앙 관리로 되돌림」 + 비밀번호 다시 입력. 엣지 쪽 등록은 법인 관리자가 끕니다.','중앙 · 법인 관리자','두 곳이 동시에 수집하는 기간은 1 ~ 3단계뿐이고, 화면에 싣는 쪽은 항상 한 곳입니다.'],
])}
{h2('항목별 주인','「주인」 만 고칠 수 있습니다. 다른 쪽은 읽기만 합니다.')}
{tbl([('항목',24),('주인',12),('중앙 화면',30),('비고',34)],[
 ['접속 주소','법인','보기만','중앙으로 올립니다(통신 점검 · 대조에 필요).'],
 ['계정 이름 · 비밀번호','법인','보이지 않음','중앙으로 올리지 않습니다. 「비밀번호 있음」 표시도 중앙에 두지 않습니다.'],
 ['수집 주기 · 시한 · 켜짐','법인','보기만','—'],
 ['이름 · 도시 · 좌표','법인 (V3)','보기만','지도 · 목록 표시값.'],
 ['id','법인이 정함','보기만','바꾸면 다른 vCenter 로 봅니다. 이력을 잇지 않습니다.'],
 ['법인 · 지역 · 데이터센터 귀속','중앙','고침','계정 범위 판정에 쓰는 값이라 엣지가 정할 수 없습니다.'],
 ['담당 엣지(자료의 주인)','중앙','해제 · 지정','지금의 해제 · 지정 기능을 엣지 이관 화면(v3.104.0)에 잇습니다.'],
 ['점검중','양쪽 (V4)','중앙 표시분만 고침','법인이 켜면 수집 중단, 중앙이 켜면 표시 · 알림 제외.'],
 ['표시 순서','중앙','고침','—'],
])}
{h2('어긋나는 경우 아홉 가지')}
{tbl([('경우',26),('중앙의 처리',44),('화면 표시',30)],[
 ['같은 id 를 다른 엣지가 올림','받지 않습니다. 먼저 등록한 엣지가 주인이라는 지금 규칙 그대로입니다.','「충돌 — 다른 엣지와 같은 id」'],
 ['같은 id 가 중앙 관리 항목으로 이미 있음','자동으로 바꾸지 않습니다. 전환 절차 가 · 나의 대상으로만 보여 줍니다.','「양쪽 등록 — 전환 준비」'],
 ['엣지가 법인 · 지역 값을 보냄','읽지 않습니다. 받는 칸 목록에 없습니다.','—'],
 ['공유 토큰 엣지가 올림','이름이 인증되지 않아 항목을 자동으로 만들지 않습니다.','「승인 대기 — 개별 토큰 필요」'],
 ['엣지가 등록부를 읽지 못함','엣지가 올리기를 건너뛰고 그 사실을 상태로 올립니다. 중앙은 삭제로 보지 않습니다.','「법인 등록분 못 읽음」'],
 ['엣지가 오래 올리지 않음','항목을 지우지 않습니다. 수집 자료는 지금처럼 낡음 표시.','「등록 요약 낡음」 + 마지막 수신 시각'],
 ['늦게 도착한 옛 판','판 번호가 지금 것보다 작으면 버립니다.','—'],
 ['법인에서 지움','항목 · 이력을 그대로 두고 표시만 바꿉니다(V5).','「법인에서 삭제됨」 + 확인 버튼'],
 ['중앙 등록부를 읽지 못함','항목을 만들거나 바꾸지 않고 오류로 답합니다. 엣지는 다음 주기에 다시 올립니다.','설정 화면의 등록부 오류 표시(기존)'],
])}
</div>'''
page('Process.dc.html','전환 절차와 주인',1360,2600,proc)

# ---------- 5. Screen + iDRAC + stages ----------
def st(t,c): return chip(t,c)
scr=f'''<div style="{ROOT}">
<div style="display: flex; flex-direction: column; gap: 4px">
<div style="font-size: 13px; line-height: 20px; font-weight: 700; color: {BLUE}">화면 · 구현 단계 · iDRAC</div>
<h1 style="margin: 0; font-size: 28px; line-height: 40px; font-weight: 700">중앙 화면의 모습과 만드는 순서</h1>
</div>
{h2('중앙 설정 › vCenter 목록에 더해지는 것','열 두 개(관리 주체 · 등록 상태)와 「법인 등록분 대조」 보기를 더합니다. 아래는 표시 예이고 이름 · 수치는 꾸민 값입니다.')}
{tbl([('vCenter',16),('법인 · 지역',14),('관리 주체',12),('담당 엣지',12),('등록 상태',22),('할 수 있는 일',24)],[
 ['vc-seoul-01','한국 · APAC',st('중앙',MUT),'—','—','지금과 같음(수정 · 삭제 · 연결 시험)'],
 ['vc-poland-01','폴란드 · EMEA',st('법인',GRN),'edge-pl-1',st('일치',GRN),'귀속 · 순서 · 점검중 · 중앙 관리로 되돌림'],
 ['vc-poland-02','폴란드 · EMEA',st('중앙',MUT),'edge-pl-1',st('양쪽 등록 — 전환 준비',BLUE),'법인 관리로 전환(지워질 비밀번호 1개)'],
 ['vc-us-east-03','(미정)',st('법인',GRN),'edge-us-2',st('승인 대기',ORG),'법인 · 지역을 정하고 승인'],
 ['vc-us-east-01','미국 · AMER',st('법인',GRN),'edge-us-1',st('법인에서 삭제됨',RED),'확인하고 지움 · 그대로 둠'],
 ['vc-india-01','인도 · APAC',st('중앙',MUT),'edge-in-1',st('주소 다름',ORG),'양쪽 주소를 나란히 보고 사람이 정함'],
])}
{note('법인 포탈(엣지) 쪽 화면은 지금의 vCenter 등록 화면을 그대로 씁니다. 바뀌는 것은 맨 위 한 줄 — 「이 등록은 중앙에 올라갑니다. 마지막으로 올린 시각 · 중앙이 받은 판」 — 과, 중앙이 정한 법인 · 지역을 읽기 전용으로 보여 주는 칸입니다.')}
{h2('구현 단계','단계마다 따로 내놓을 수 있습니다. 1단계는 동작을 바꾸지 않아 먼저 넣어 두고 실제 자료로 대조 화면을 확인할 수 있습니다.')}
{tbl([('단계',6),('내용',44),('동작 변화',24),('규모(추정)',12),('필요한 결정',14)],[
 ['1','엣지 → 중앙 등록 요약 올리기(판 번호 · 정제 · 못 읽음 상태), 중앙 저장, 「법인 등록분 대조」 보기(읽기 전용)','없음 — 보기만 추가','중간','—'],
 ['2','중앙 등록부의 「법인 관리」 표지, 비밀 없는 항목 허용, 전환 절차 가(전환 · 되돌림 · 비밀번호 지움), 중앙 화면의 접속 정보 잠금','전환한 항목만','중간','V2 · V4 · V6'],
 ['3','새 vCenter 자동 표시 · 승인 대기, 엣지별 법인 · 지역 미리 정하기, 「법인에서 삭제됨」 처리','새로 등록하는 항목','중간','V1 · V3 · V5'],
 ['4','전환 절차 나(중앙 직접 수집 → 법인) — 수치 비교 · 전환 중 표시','법인별로 진행','큼','V6 · V7'],
 ['5','iDRAC 물리서버에 같은 틀 적용','—','큼','V8'],
])}
{h2('iDRAC 물리서버에 적용할 때 다른 점','다음 순서(결정 D5 의 두 번째)입니다. 틀은 같지만 지금 구조가 vCenter 와 반대라 바꿀 것이 더 많습니다.')}
{tbl([('항목',20),('vCenter',26),('iDRAC',34),('그래서',20)],[
 ['지금 설정이 있는 곳','엣지 자기 등록부','중앙 — 스캔 대역 · 계정을 중앙에 저장하고 엣지가 받아 갑니다(스캔 배정 · 스캔 작업에 계정이 실려 내려갑니다).','방향을 뒤집어야 합니다'],
 ['중앙의 비밀','남아 있을 수 있음(직접 수집 흔적)','대역마다 저장(idrac-scan-ranges.json · agent-assignments.json)','지울 대상이 더 많습니다'],
 ['담당 엣지를 바꾸면','새 엣지에서 다시 입력(V7)','지금도 저장 비밀번호를 버립니다(v2.606 규칙)','규칙이 이미 같습니다'],
 ['등록 단위','vCenter 한 대','대역(법인 · 서비스별) + 발견된 서버','요약의 모양이 다릅니다'],
 ['엣지 등록 화면','있음','엣지에서 대역 · 계정을 입력하는 화면이 필요(지금 있는지는 아직 확인하지 못함)','추가 시안에서 확인합니다'],
])}
{note('확인하지 못한 것: 실제 운영 등록부에 비밀번호가 남은 엣지 수집 항목이 몇 개인지는 이 저장소에서 알 수 없습니다. 1단계의 대조 보기가 그 수를 보여 줍니다. 규모는 코드 분량을 보고 어림한 값입니다.')}
</div>'''
page('Screen.dc.html','화면 · 구현 단계 · iDRAC',1360,1900,scr)

order=['Main.dc.html','AsIs.dc.html','ToBe.dc.html','Process.dc.html','Screen.dc.html']
titles={'Main.dc.html':'1. 요약 · 결정 항목','AsIs.dc.html':'2. 현재 구조','ToBe.dc.html':'3. 제안 구조','Process.dc.html':'4. 전환 절차 · 주인 · 예외','Screen.dc.html':'5. 화면 · 구현 단계 · iDRAC'}
import sys
hs=json.load(open('./heights.json')) if os.path.exists('./heights.json') else {}
pos={'Main.dc.html':(0,0),'AsIs.dc.html':(1440,0),'ToBe.dc.html':(2880,0),'Process.dc.html':(1440,960),'Screen.dc.html':(2880,960)}
boards={}
for k in order:
    x,y=pos[k]; boards[k]={'x':x,'y':y,'w':1360,'h':hs.get(k,1000),'title':titles[k]}
idx={'v':3,'createdOnFiles':{'v':1,'at':'2026-12-19T10:20:00Z'},'title':'vCenter 법인 전환 시안','launch':{'view':'canvas'},'pages':[],'boards':boards,'order':order,'notes':{'t1':{'x':0,'y':-300,'text':'vCenter 법인 전환 시안','kind':'title1','maxW':4240}},'designSystems':[]}
json.dump(idx,open(os.path.join(OUT,'canvas.json'),'w'),ensure_ascii=False)
