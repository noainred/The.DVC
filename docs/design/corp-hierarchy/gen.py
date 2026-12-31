import json, os, datetime
OUT=os.environ.get('OUT','./out/project')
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


# ====== 포탈 화면 예시용(어두운 표면 · web/src/styles.css :root 값) ======
P_BG='#0a0e17'; P_PANEL='#141b2d'; P_PANEL2='#1a2236'; P_BD='#243049'; P_TX='#e6edf6'; P_DIM='#8b9bb4'; P_AC='#3b82f6'; P_GRN='#22c55e'; P_AMB='#f59e0b'; P_RED='#ef4444'
def pchip(t,c,fill=False):
    bg=f'background: {c}22; ' if fill else ''
    return f'<span style="display: inline-block; {bg}padding: 0 8px; border-radius: 999px; border: 1px solid {c}; color: {c}; font-size: 12px; line-height: 20px; white-space: nowrap">{t}</span>'
def pbtn(t,on=False,n=None):
    c=P_AC if on else P_BD; tx=P_TX if on else P_DIM
    cnt=f' <b style="color: {P_TX}; font-weight: 700">{n}</b>' if n is not None else ''
    return f'<button type="button" style="font: inherit; font-size: 13px; line-height: 20px; padding: 5px 12px; border-radius: 8px; border: 1px solid {c}; background: {"#1d2c4d" if on else P_PANEL2}; color: {tx}; white-space: nowrap">{t}{cnt}</button>'
def ptable(cols,rows,minw=None):
    th=''.join(f'<th scope="col" style="padding: 8px 12px; text-align: left; font-weight: 600; color: {P_DIM}; background: #0f1626; border-bottom: 1px solid {P_BD}; white-space: nowrap{"; width: "+str(w)+"%" if w else ""}">{n} <span aria-hidden="true" style="color: #5d6b85">↕</span></th>' for n,w in cols)
    body=''
    for r in rows:
        body+='<tr>'+''.join(f'<td style="padding: 8px 12px; border-bottom: 1px solid #1f2a40; vertical-align: top">{c}</td>' for c in r)+'</tr>\n'
    mw=f'min-width: {minw}px; ' if minw else ''
    return f'<div style="overflow-x: auto; border: 1px solid {P_BD}; border-radius: 10px"><table style="{mw}width: 100%; border-collapse: collapse; font-size: 13px; line-height: 20px; color: {P_TX}">\n<thead><tr>{th}</tr></thead>\n<tbody>\n{body}</tbody>\n</table></div>'
def screen(inner,w=None):
    ws=f'width: {w}px; ' if w else ''
    return f'<div style="{ws}box-sizing: border-box; padding: 20px; background: {P_BG}; border-radius: 14px; color: {P_TX}; font-size: 13px; line-height: 20px; display: flex; flex-direction: column; gap: 14px; min-width: 0">{inner}</div>'
def kick(t): return f'<div style="font-size: 13px; line-height: 20px; font-weight: 700; color: {BLUE}">{t}</div>'
def head(k,t,sub=None):
    s=kick(k)+f'<h1 style="margin: 0; font-size: 28px; line-height: 40px; font-weight: 700">{t}</h1>'
    if sub: s+=f'<p style="margin: 0; max-width: 1040px; font-size: 15px; line-height: 24px; color: {MUT}">{sub}</p>'
    return f'<div style="display: flex; flex-direction: column; gap: 4px">{s}</div>'
BASE='main v3.140.1(4247f046) 기준'

# ---------- 1. Main ----------
dec=[
 ['H1','계층을 어디에 보일지',f'새 화면 「법인 구성」 하나(읽기 전용)를 만들고, 물리 장비 목록 네 곳(물리서버 관리 · 스토리지 모니터링 · SAN 스위치 · PDU)에 「데이터센터」 열과 거르기를 더합니다. {REC}','새 화면만 · 또는 목록 열만'],
 ['H2','물리 서버의 데이터센터를 무엇으로 정할지',f'① 랙 실장도에 꽂힌 자리 → ② 그 서버를 찾은 iDRAC 스캔 대역의 데이터센터 → ③ ESXi 호스트이면 그 vCenter 의 데이터센터. 셋 다 없으면 「데이터센터 미지정」. {REC}','스캔 대역을 랙보다 먼저'],
 ['H3','출처끼리 값이 다를 때',f'순위가 높은 값을 쓰고 「위치 어긋남」 으로 따로 세어 목록으로 보입니다. 저장된 값을 자동으로 고치지 않습니다. {REC}','어긋나면 값을 보이지 않고 「모름」'],
 ['H4','범위 계정에 보이는 것',f'「법인 구성」 은 장비 종류마다 지금 쓰는 범위 규칙으로 자른 목록만 재료로 씁니다. 데이터센터 이름은 그 계정에 보이는 장비가 한 대라도 있을 때만 싣고, 합계에는 「일부만 보임」 을 붙입니다. {REC}','전체 범위 계정에만 화면을 엽니다'],
 ['H5','「서비스」 라는 말',f'계층은 「법인 › 데이터센터 › vCenter」 로 부르고, 「서비스」 는 서비스 인벤토리의 뜻(vCenter 바로 아래 폴더) 하나로만 씁니다. {REC}','vCenter 를 「서비스(vCenter)」 로 부릅니다(11-13 시안의 기본값)'],
 ['H6','섞인 표기를 고치는 방법',f'자리마다 뜻을 판정한 분류표를 저장소에 두고 화면 묶음 단위로 고칩니다. 끝난 표기는 스윕 테스트로 다시 생기지 않게 막습니다. {REC}','화면을 고칠 일이 있을 때만 그때그때'],
 ['H7','저장 키를 어디까지 옮길지',f'물리서버 폴더 두 파일만 키를 vCenter 에서 법인으로 옮깁니다. 뜻이 원래 vCenter 인 다섯 곳은 키와 파일 모양을 그대로 두고, 코드에서 이름만 바로잡습니다. {REC}','다섯 곳의 파일 필드 이름도 바꿉니다(옛 이름과 함께 읽는 기간 필요)'],
 ['H8','키 이전을 누가 언제 실행할지',f'전체 범위 관리자가 미리 보기를 확인한 뒤 실행합니다. 실행 전 사본을 남기고 되돌릴 수 있습니다. 실행 전에는 지금처럼 동작합니다. {REC}','업그레이드 때 자동으로'],
 ['H9','같은 법인의 두 vCenter 에 같은 경로의 폴더가 있을 때',f'하나로 합치고, 합쳐지는 폴더를 미리 보기에 한 줄씩 보입니다. {REC}','vCenter 이름을 앞에 붙여 따로 둡니다'],
 ['H10','11-13 법인 모델 시안(PR 1039)과의 관계',f'그 시안의 용어 · 폴더 구조 · 키 이전 · 문구 항목은 이 시안이 대신합니다. Bareos 묶음 표시와 사용률 수집 부분은 지금 코드에 다시 맞춘 후속 시안으로 남기고 PR 1039 는 닫습니다. {REC}','PR 1039 를 그대로 두고 따로 컨펌'],
]
main=f'''<div style="{ROOT}">
<div style="display: flex; flex-direction: column; gap: 12px">
{kick('법인별 분산 관리 · 재검토 항목 D3 · D4 · 시안 1판 · 2026-12-31')}
<h1 style="margin: 0; font-size: 40px; line-height: 52px; font-weight: 700">법인 › 데이터센터 › 장비를 화면에 보이고, 섞인 말과 저장 키를 바로잡는다</h1>
<p style="margin: 0; max-width: 1040px; font-size: 17px; line-height: 28px; color: {MUT}">데이터센터는 이미 설정에서 정할 수 있지만 그 값이 조회 화면 어디에도 나오지 않습니다. 「법인」 · 「DataCenter」 · 「사이트」 는 화면마다 다른 뜻으로 쓰이고, 물리서버 폴더는 이름이 「법인」 인 칸에 vCenter 를 키로 씁니다. 이 시안은 그 세 가지를 한 모델로 맞춥니다. 구현은 컨펌 뒤에 합니다.</p>
</div>
<div style="display: flex; gap: 24px">
{box(f'코드에서 확인한 지금({BASE})',[
 '데이터센터 값은 vCenter · 스토리지 · SAN 스위치 · PDU · iDRAC 스캔 대역에 저장됩니다. 그러나 그 값을 읽는 서버 경로는 설정 화면용 두 곳뿐이라, 목록 · 개요 · 상세 화면은 달라지지 않습니다.',
 '물리 서버 한 대 · CVP 장비에는 데이터센터를 잇는 값이 없습니다. 랙 실장도 · 스캔 대역 · vCenter 에서 유도할 수는 있습니다.',
 '「법인(vCenter)」 표기가 44개 파일 66곳에 있습니다. 한 법인에 vCenter 가 둘이면 틀린 말이 됩니다.',
 '물리서버 폴더는 vCenter 를 키로 저장합니다. 그래서 법인에 vCenter 가 둘 이상이면 물리 전용 서버가 「법인 미지정」 이 되어 폴더에 넣을 수 없습니다.'],ORG)}
{box('바꾸려는 모습',[
 '데이터센터 판정을 서버의 한 함수로 모으고, 결과를 <b>지정 · 미지정 · 위치 어긋남 · 모름</b> 네 갈래로 따로 셉니다.',
 '새 화면 「법인 구성」 에서 법인 › 데이터센터 › 장비를 한 번에 봅니다. 물리 장비 목록에는 데이터센터 열이 생깁니다.',
 '낱말은 <b>법인 · 데이터센터 · vCenter · 서비스</b> 네 개로 정하고 뜻을 하나씩만 갖게 합니다.',
 '물리 서버 귀속을 「법인 + (알면) vCenter」 로 바꾸고, 물리서버 폴더의 키를 법인으로 옮깁니다. 미리 보기 · 사본 · 되돌리기를 둡니다.'],BLUE)}
</div>
{h2('정해 주실 것','답이 없으면 추천으로 구현한다고 보지 않고, 컨펌을 기다립니다. 「전부 추천대로」 라고 답하셔도 됩니다.')}
{tbl([('번호',6),('무엇을',22),('추천',48),('다른 길',24)],dec)}
{note('이 시안의 법인 · 데이터센터 · 장비 이름과 수치는 모두 꾸민 값입니다. 주소는 문서용 대역만 썼습니다.')}
</div>'''
page('Main.dc.html','요약 · 결정 항목',1360,1700,main)

# ---------- 2. Now ----------
now=f'''<div style="{ROOT}">
{head('지금','값은 저장되지만 보이지 않고, 같은 말이 다른 뜻으로 쓰입니다',f'{BASE}. 표의 「곳」 수는 테스트와 주석을 뺀 web/src 를 정규식으로 센 값이라 화면에 나오지 않는 문자열이 조금 섞일 수 있습니다.')}
{h2('데이터센터 값이 있는 곳과 보이는 곳')}
{tbl([('대상',22),('데이터센터 값',38),('보이는 곳',40)],[
 ['vCenter','저장됨(datacenters.json 의 siteAssign)','설정 › DataCenter(법인) 한 곳'],
 ['스토리지 · SAN 스위치 · PDU','저장됨(같은 파일의 deviceSiteAssign)','설정의 연결 카드 · 등록 창'],
 ['iDRAC 스캔 대역','저장됨(같은 저장소 · 대역 단위)','설정 › iDRAC 의 대역 자리 지정'],
 ['랙에 꽂힌 장비','랙 원장(데이터센터 › 전산실 › 랙 › 자리)','랙 실장도. 서버는 서비스 태그로 iDRAC 정보와 이어집니다.'],
 ['물리 서버 한 대 · CVP 장비 · 호스트 · VM','<b>값 없음</b>','없음'],
])}
{note('데이터센터 목록은 12-19 결정대로 랙 실장도의 데이터센터(rack_site) 하나입니다. 새 표는 만들지 않습니다.')}
{h2('같은 말, 다른 뜻')}
{tbl([('화면 표기',24),('파일 · 곳',12),('실제로 가리키는 것',34),('문제',30)],[
 ['법인(vCenter) · vCenter(법인)','49 · 72','vCenter 한 대','법인에 vCenter 가 둘이면 틀린 말'],
 ['DataCenter','40 · 109','대부분 법인 묶음, 일부는 vCenter 안의 Datacenter 개체','영어 낱말만 보면 물리 데이터센터로 읽힙니다'],
 ['법인(DataCenter) · DataCenter(법인)','28 · 41','법인 묶음','괄호 속 낱말이 물리 위치로 읽힙니다'],
 ['데이터센터','45 · 144','랙 실장도의 물리 위치. 일부 화면은 뜻을 하나씩 확인해야 합니다','법인 뜻으로 쓴 곳이 섞여 있을 수 있습니다(미확인)'],
 ['사이트','42 · 108','물리 위치 · 엣지 현장 · 웹 사이트','세 뜻이 섞임'],
])}
{h2('이름과 내용이 다른 저장 키')}
{tbl([('저장 파일',30),('필드 이름',12),('실제 키',18),('뜻에 맞는 키',20),('이 시안에서',20)],[
 ['bm-folders.json · bm-folders-assign.json(물리서버 폴더 · 등록)','corps','vCenter id','법인','법인으로 옮김(H7)'],
 ['service-map.json · service-map-pins.json','corps','vCenter id','vCenter','키 그대로 · 코드 이름만'],
 ['vm-dns-policy.json','corps','vCenter id','vCenter','키 그대로 · 코드 이름만'],
 ['베어메탈 사용률 켬 설정 · bmusage-tuning.json','corps','vCenter id','vCenter(법인 직속 서버는 후속 시안)','키 그대로 · 엣지로 내려가는 값이라 모양 유지'],
 ['vm-clone-corp.json','corps','실행 노드(중앙 · 엣지 이름)','실행 노드','손대지 않음'],
 ['스토리지 · SAN · PDU · CVP · iDRAC 등록부','datacenterId','법인 id','법인','손대지 않음(이미 맞음)'],
])}
{note('「뜻에 맞는 키」 열은 파일 구조와 읽는 코드를 보고 내린 판정입니다. 구현 전에 소비처를 전수로 다시 확인합니다.')}
</div>'''
page('Now.dc.html','지금',1360,1700,now)

# ---------- 3. Model ----------
d=D()
d.band(0,0,1232,470,'#ffffff',LINE,'법인(저장소의 DataCenter 묶음) 예: 폴란드 법인')
d.band(24,52,720,394,'#F3F6FB','#B9C7DD','데이터센터(랙 실장도의 데이터센터) 예: 브로츠와프 A동',BLUE)
d.band(48,100,330,322,'#ffffff',LINE,'vCenter(+ 그 vCenter 의 Bareos)')
d.card(68,144,290,44,'ESXi 호스트',bg='#F6F7F9')
d.card(68,200,290,44,'VM',bg='#F6F7F9')
d.card(68,268,290,130,'<b>서비스</b> = 이 vCenter 바로 아래 폴더<br>(서비스 인벤토리 · 위치와 무관한 묶음)',bg='#FFF7ED',bd='#E7C9A5',color='#7A3A08')
d.band(402,100,318,322,'#ffffff',LINE,'물리 장비')
d.card(422,144,278,44,'물리 서버(iDRAC · iLO)',bg='#F6F7F9')
d.card(422,200,278,44,'스토리지 · SAN 스위치',bg='#F6F7F9')
d.card(422,256,278,44,'PDU · 네트워크(CVP)',bg='#F6F7F9')
d.text(422,316,'물리 서버가 ESXi 호스트이기도 하면 두 칸에 같은 장비로 이어 보입니다(서비스 태그).',13,MUT,w=278)
d.band(768,52,440,118,'#FBF6F0','#E7C9A5','데이터센터 미지정',ORG)
d.text(788,90,'법인은 알지만 데이터센터를 정하지 않은 장비. 0 으로 치지 않고 따로 셉니다.',14,INK,w=400)
d.band(768,186,440,260,'#F6F7F9',LINE,'법인 직속 물리 서버')
d.text(788,224,'법인은 알지만 어느 vCenter 에도 속하지 않는 서버. 지금은 법인에 vCenter 가 둘 이상이면 「법인 미지정」 으로 빠집니다. 바꾼 뒤에는 그 법인 아래에 놓이고 물리서버 폴더에 넣을 수 있습니다.',14,INK,w=400)
model=f'''<div style="{ROOT}">
{head('제안 모델','법인 › 데이터센터 › vCenter 와 물리 장비','낱말 네 개가 뜻을 하나씩만 갖습니다. 서비스는 위치 계층에 넣지 않고 vCenter 아래 폴더의 뜻으로 둡니다(H5).')}
<div style="position: relative; height: 470px">
{d.out()}
</div>
{h2('장비의 데이터센터를 정하는 순서(H2)','판정은 서버의 한 함수에 둡니다. 화면과 내보내기는 그 결과만 씁니다.')}
{tbl([('장비',18),('1순위',24),('2순위',22),('3순위',18),('없으면',18)],[
 ['물리 서버','랙 실장도에 꽂힌 자리(서비스 태그로 이음)','그 서버를 찾은 iDRAC 스캔 대역의 데이터센터','ESXi 호스트이면 그 vCenter 의 데이터센터','데이터센터 미지정'],
 ['스토리지 · SAN 스위치 · PDU','장비에 직접 정한 값(지금 저장되는 값)','','','데이터센터 미지정'],
 ['vCenter','vCenter 에 직접 정한 값(지금 저장되는 값)','','','데이터센터 미지정'],
 ['ESXi 호스트 · VM','호스트가 물리 서버로 이어지면 그 서버의 판정','그 vCenter 의 데이터센터','','데이터센터 미지정'],
 ['네트워크 장비(CVP)','CVP 등록 단위로 직접 정한 값(새로 더함)','','','데이터센터 미지정'],
])}
{note('랙을 1순위로 둔 까닭: 랙 원장은 사람이 장비 한 대의 실제 자리를 적은 값입니다. 스캔 대역은 주소 묶음이라 두 건물에 걸칠 수 있고, vCenter 는 클러스터가 두 건물에 걸칠 수 있어 가장 약한 근거입니다.')}
{h2('결과는 네 갈래로 따로 셉니다')}
{tbl([('갈래',16),('언제',44),('화면 표시',40)],[
 [chip('지정',GRN),'출처가 하나이거나 출처끼리 값이 같을 때','데이터센터 이름과 근거(랙 원장 · 스캔 대역 · vCenter · 직접 지정)'],
 [chip('미지정',ORG),'읽을 것은 다 읽었는데 어느 출처에도 값이 없을 때','「데이터센터 미지정」 가지와 대수. 설정으로 가는 링크'],
 [chip('위치 어긋남',RED),'출처끼리 값이 다를 때(H3)','순위 높은 값 아래에 세고, 어긋난 두 값을 나란히 보이는 목록 제공. 자동으로 고치지 않습니다'],
 [chip('모름',MUT),'랙 원장이나 데이터센터 저장소를 읽지 못했을 때','대수만 따로 세고 값은 보이지 않습니다. 「미지정」 에도 「지정」 에도 넣지 않습니다'],
])}
{h2('물리 서버 귀속(키 이전의 전제)')}
{tbl([('아는 것',30),('지금',35),('바꾼 뒤',35)],[
 ['vCenter 까지 아는 서버(사람 지정 · ESXi 호스트와 같은 장비 · 등록 값)','그 vCenter 로 귀속','법인 = 그 vCenter 의 법인, vCenter = 그대로. 달라지지 않습니다'],
 ['법인만 아는 서버(스캔 대역의 법인 · 올린 엣지의 법인)','법인의 vCenter 가 정확히 하나일 때만 귀속. 아니면 「법인 미지정」','법인 직속. 법인에 vCenter 가 몇이든 그 법인 아래에 놓입니다'],
 ['둘 다 모르는 서버','법인 미지정','법인 미지정(그대로)'],
])}
</div>'''
page('Model.dc.html','제안 모델',1360,2000,model)

# ---------- 4. Screen ----------
def trow(indent,label,n,on=False,mark='▸',c=P_TX,extra=''):
    bg=f'background: #1d2c4d; ' if on else ''
    return f'<div style="{bg}display: flex; align-items: center; gap: 8px; padding: 6px 10px 6px {10+indent*18}px; border-radius: 8px; min-width: 0"><span aria-hidden="true" style="color: {P_DIM}; width: 12px; flex: none">{mark}</span><span style="flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: {c}">{label}</span>{extra}<span style="color: {P_DIM}; font-variant-numeric: tabular-nums">{n}</span></div>'
tree=''.join([
 trow(0,'폴란드 법인','226',mark='▾'),
 trow(1,'브로츠와프 A동','148',on=True,mark='▾'),
 trow(1,'브로츠와프 B동','58'),
 trow(1,'데이터센터 미지정','17',mark='·',c=P_AMB),
 trow(1,'모름','3',mark='·',c=P_DIM),
 trow(0,'미국 법인','412'),
 trow(0,'한국 본사','1,084'),
 trow(0,'인도 법인','96',extra=pchip('일부 엣지 못 받음',P_AMB)+' '),
 trow(0,'법인 미지정','7',mark='·',c=P_AMB),
])
def tile(l,v,sub=''):
    s=f'<div style="color: {P_DIM}; font-size: 12px; line-height: 16px">{sub}</div>' if sub else ''
    return f'<div style="flex: 1 1 150px; min-width: 0; box-sizing: border-box; padding: 10px 12px; background: {P_PANEL2}; border: 1px solid {P_BD}; border-radius: 10px"><div style="color: {P_DIM}; font-size: 12px; line-height: 18px">{l}</div><div style="font-size: 20px; line-height: 28px; font-weight: 700; font-variant-numeric: tabular-nums">{v}</div>{s}</div>'
tiles=''.join([tile('vCenter','2'),tile('ESXi 호스트','64'),tile('VM','1,930'),tile('물리 서버','84','호스트 64 · 베어메탈 20'),tile('스토리지','4'),tile('SAN 스위치','4'),tile('PDU','12'),tile('위치 어긋남','3','아래 표에 표시')])
rows=[
 ['물리 서버','pl-esx-a-014','vc-pl-mes','랙 원장 <span style="color: '+P_DIM+'">전산실 2 · R07 · 12U</span>',pchip('지정',P_GRN)],
 ['물리 서버','pl-esx-a-015','vc-pl-mes','랙 원장 <span style="color: '+P_DIM+'">전산실 2 · R07 · 14U</span>',pchip('위치 어긋남',P_RED)+f'<div style="color: {P_DIM}; margin-top: 2px">스캔 대역은 브로츠와프 B동</div>'],
 ['물리 서버','pl-bm-db-03','법인 직속','스캔 대역 <span style="color: '+P_DIM+'">198.51.100.0/25</span>',pchip('지정',P_GRN)],
 ['물리 서버','pl-esx-a-031','vc-pl-erp','vCenter',pchip('지정',P_GRN)],
 ['스토리지','pl-pmax-01','—','직접 지정',pchip('지정',P_GRN)],
 ['SAN 스위치','pl-san-a1','—','직접 지정',pchip('지정',P_GRN)],
 ['PDU','pl-pdu-r07-a','—','직접 지정',pchip('지정',P_GRN)],
]
right=f'''<div style="flex: 999 1 560px; min-width: 0; display: flex; flex-direction: column; gap: 14px">
<div style="display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 12px"><div style="font-size: 16px; line-height: 24px; font-weight: 700">폴란드 법인 › 브로츠와프 A동</div><div style="color: {P_DIM}">장비 148 · 랙 실장도에서 정한 데이터센터</div><a href="#" style="color: {P_AC}; margin-left: auto">랙 실장도에서 열기</a></div>
<div style="display: flex; flex-wrap: wrap; gap: 10px">{tiles}</div>
<div style="display: flex; flex-wrap: wrap; gap: 8px; align-items: center">{pbtn('전체',True,148)}{pbtn('물리 서버',n=84)}{pbtn('스토리지',n=4)}{pbtn('SAN 스위치',n=4)}{pbtn('PDU',n=12)}{pbtn('위치 어긋남',n=3)}<span style="margin-left: auto; color: {P_DIM}">148대 중 7대 표시(예시)</span></div>
{ptable([('종류',12),('이름',20),('vCenter',16),('위치 근거',30),('판정',22)],rows,minw=640)}
</div>'''
scr1=screen(f'''<div style="display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: flex-end; justify-content: space-between">
<div><div style="font-size: 17px; line-height: 26px; font-weight: 700">법인 구성</div><div style="color: {P_DIM}">법인 › 데이터센터 › 장비 · 읽기 전용 · 정하는 곳은 설정과 랙 실장도</div></div>
<div style="display: flex; flex-wrap: wrap; gap: 8px; align-items: center"><label style="display: flex; align-items: center; gap: 8px; color: {P_DIM}">찾기 <input type="text" value="" placeholder="법인 · 데이터센터 · 장비 이름" style="font: inherit; width: 240px; max-width: 100%; box-sizing: border-box; padding: 6px 10px; border-radius: 8px; border: 1px solid {P_BD}; background: {P_PANEL2}; color: {P_TX}"></label>{pbtn('미지정',n=41)}{pbtn('위치 어긋남',n=9)}{pbtn('모름',n=3)}{pbtn('CSV')}</div>
</div>
<div style="padding: 8px 12px; border: 1px solid {P_AMB}; border-radius: 8px; color: {P_TX}; background: #2a2110">인도 법인의 엣지 한 대에서 서버 목록을 받지 못했습니다. 그 법인의 대수는 부분 합이며 「미지정」 으로 세지 않았습니다.</div>
<div style="display: flex; flex-wrap: wrap; gap: 16px; align-items: flex-start">
<div style="flex: 1 1 300px; min-width: 0; box-sizing: border-box; padding: 8px; background: {P_PANEL}; border: 1px solid {P_BD}; border-radius: 10px; display: flex; flex-direction: column; gap: 2px">{tree}</div>
{right}
</div>''')
lrows=[
 ['pl-esx-a-014','폴란드 법인','브로츠와프 A동','vc-pl-mes','PowerEdge R760',pchip('정상',P_GRN)],
 ['pl-esx-a-015','폴란드 법인','브로츠와프 A동 '+pchip('어긋남',P_RED),'vc-pl-mes','PowerEdge R760',pchip('정상',P_GRN)],
 ['pl-bm-db-03','폴란드 법인','브로츠와프 A동','법인 직속','PowerEdge R660',pchip('주의',P_AMB)],
 ['pl-bm-ai-01','폴란드 법인','<span style="color: '+P_AMB+'">미지정</span>','법인 직속','PowerEdge XE9680',pchip('정상',P_GRN)],
 ['pl-esx-b-002','폴란드 법인','<span style="color: '+P_DIM+'">모름</span>','vc-pl-erp','ProLiant DL380',pchip('정상',P_GRN)],
]
scr2=screen(f'''<div style="display: flex; flex-wrap: wrap; gap: 8px; align-items: center"><div style="font-size: 15px; font-weight: 700; margin-right: 8px">물리서버 관리</div>
<label style="display: flex; align-items: center; gap: 8px; color: {P_DIM}">데이터센터 <select style="font: inherit; padding: 6px 10px; border-radius: 8px; border: 1px solid {P_AC}; background: {P_PANEL2}; color: {P_TX}"><option>전체(226)</option><option>브로츠와프 A동(148)</option><option>브로츠와프 B동(58)</option><option>미지정(17)</option><option>모름(3)</option></select></label></div>
{ptable([('서버',18),('법인',14),('데이터센터',24),('vCenter',14),('모델',18),('상태',12)],lrows,minw=680)}''')
narrow=screen(f'''<div><div style="font-size: 16px; line-height: 24px; font-weight: 700">법인 구성</div><div style="color: {P_DIM}">법인 › 데이터센터 › 장비</div></div>
<div style="display: flex; flex-wrap: wrap; gap: 8px">{pbtn('미지정',n=41)}{pbtn('위치 어긋남',n=9)}{pbtn('모름',n=3)}</div>
<div style="box-sizing: border-box; padding: 6px; background: {P_PANEL}; border: 1px solid {P_BD}; border-radius: 10px; display: flex; flex-direction: column; gap: 2px">{trow(0,'폴란드 법인','226',mark='▾')}{trow(1,'브로츠와프 A동','148',on=True,mark='▾')}{trow(1,'브로츠와프 B동','58')}{trow(1,'데이터센터 미지정','17',mark='·',c=P_AMB)}{trow(0,'미국 법인','412')}</div>
<div style="font-weight: 700">브로츠와프 A동 · 장비 148</div>
<div style="display: flex; flex-wrap: wrap; gap: 8px">{tile('vCenter','2')}{tile('호스트','64')}{tile('물리 서버','84')}{tile('스토리지','4')}</div>
{ptable([('이름',None),('위치 근거',None),('판정',None)],[[r[1],r[3],r[4]] for r in rows[:3]])}''',400)
scr=f'''<div style="{ROOT}">
{head('화면','새 화면 「법인 구성」 과 목록의 데이터센터 열','어두운 판은 포탈 화면의 예시입니다. 색은 포탈의 지금 값(styles.css)을 썼고 배치는 구현 때 기본 틀의 간격을 따릅니다. 새 틀은 만들지 않습니다.')}
{h2('① 법인 구성(새 도구 · 조회 전용)','왼쪽에서 법인과 데이터센터를 고르면 오른쪽에 그 자리의 장비가 나옵니다. 대수는 계정 범위 안의 것만 셉니다.')}
{scr1}
{note('표는 포탈 공용 표(머리 클릭 정렬)로 만듭니다. 「미지정」 · 「모름」 은 정렬에서 늘 뒤로 갑니다. 무거운 집계이므로 열 때 한 번 읽고 「다시 읽기」 버튼을 둡니다(주기 폴링 없음).')}
<div style="display: flex; gap: 32px; align-items: flex-start">
<div style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 16px">
{h2('② 있는 목록에 더하는 것','물리서버 관리 · 스토리지 모니터링 · SAN 스위치 · PDU 네 곳에 같은 열과 거르기를 더합니다. CSV 에도 같은 열이 실립니다.')}
{scr2}
{note('「어긋남」 을 누르면 법인 구성의 위치 어긋남 목록으로 갑니다. 값이 없을 때는 이름 대신 「미지정」 · 「모름」 만 적고 단위나 0 을 붙이지 않습니다.')}
</div>
<div style="flex: none; display: flex; flex-direction: column; gap: 16px">
{h2('③ 좁은 화면(400px)')}
{narrow}
</div>
</div>
{h2('화면이 지키는 것')}
{tbl([('상황',30),('동작',70)],[
 ['범위 계정(H4)','장비 종류마다 지금 쓰는 범위 함수로 자른 목록만 재료로 씁니다. 보이는 장비가 없는 데이터센터는 이름도 싣지 않습니다. 법인의 vCenter 를 일부만 가진 계정의 합계에는 「일부만 보임」 을 붙입니다.'],
 ['관리자가 아닌 계정','관리 주소 · 서비스 태그 · 랙 자리 상세는 랙 실장도와 물리서버 폴더가 지금 쓰는 가림 규칙을 그대로 따릅니다. 새 응답 칸은 그 판정을 지나게 합니다.'],
 ['엣지에서 목록을 못 받음','그 법인의 수를 부분 합으로 표시하고 빠진 장비를 「미지정」 으로 세지 않습니다.'],
 ['랙 원장 · 데이터센터 저장소를 못 읽음','해당 장비를 「모름」 으로 따로 셉니다. 빈 화면이나 0 을 보이지 않습니다.'],
 ['데이터센터를 정하고 싶을 때','이 화면에서는 바꾸지 않습니다. 설정(vCenter · 장비 · 스캔 대역)과 랙 실장도로 가는 링크를 줍니다.'],
])}
</div>'''
page('Screen.dc.html','화면',1360,2300,scr)

# ---------- 5. Terms ----------
terms=f'''<div style="{ROOT}">
{head('용어','낱말 네 개, 뜻은 하나씩','지금 화면의 표기를 아래 표의 「앞으로」 로 맞춥니다. 같은 낱말이 다른 뜻으로 쓰인 곳이 있어 한꺼번에 바꿔 치울 수 없습니다. 자리마다 뜻을 판정합니다(H6).')}
{tbl([('낱말',12),('뜻',34),('코드에서',24),('화면 표기 규칙',30)],[
 ['법인','회사 단위의 묶음. vCenter · 데이터센터 · 장비가 속합니다.','datacenter/store.js 의 DataCenter(이름은 옛 가정)','「법인」. 괄호로 다른 말을 붙이지 않습니다.'],
 ['데이터센터','법인 아래의 물리 위치(건물 · 전산 센터).','랙 원장의 rack_site','「데이터센터」. 물리 위치를 뜻하는 「사이트」 는 쓰지 않습니다.'],
 ['vCenter','vCenter 한 대와 그 vCenter 를 백업하는 Bareos 한 벌. 백업 실행 단위입니다.','vcenterId','「vCenter」. 「법인(vCenter)」 는 쓰지 않습니다.'],
 ['서비스','vCenter 바로 아래 폴더. 이름이 같으면 한 서비스입니다(서비스 인벤토리 결정).','서비스 인벤토리 · 물리서버 폴더의 서비스 연결','「서비스」. vCenter 를 서비스라고 부르지 않습니다(H5).'],
])}
{note('H5 에서 「다른 길」 을 고르시면 셋째 줄의 화면 표기가 「서비스(vCenter)」 가 되고, 넷째 줄은 두 뜻이 함께 나오는 화면에서만 「인벤토리 서비스」 로 가릅니다. 저장소 규칙 문서의 「서비스 1 = vCenter 1 + Bareos 1」 문장은 고르신 쪽에 맞춰 고칩니다.')}
{h2('표기를 이렇게 바꿉니다')}
{tbl([('지금',28),('뜻',26),('앞으로',22),('곳(어림)',10),('비고',14)],[
 ['법인(vCenter) · vCenter(법인)','vCenter 한 대','vCenter','72','열 머리 · 거르기 이름'],
 ['DataCenter(법인) · 법인(DataCenter)','법인 묶음','법인','41','설정 메뉴 이름 포함'],
 ['DataCenter','법인 묶음','법인','109 가운데 대부분','자리마다 판정'],
 ['DataCenter','vCenter 안의 Datacenter 개체','Datacenter(vCenter 개체)','일부','vCenter 용어라 영어 유지'],
 ['사이트','물리 위치','데이터센터','108 가운데 일부','자리마다 판정'],
 ['사이트','엣지 현장 · 웹 사이트','그대로','나머지','바꾸지 않음'],
 ['(법인 미지정)','법인을 모르는 서버','법인 미지정','—','법인 직속과 구별'],
 ['(없음)','법인만 아는 물리 서버','법인 직속','새 표기','귀속 변경과 함께'],
])}
{h2('고치는 방법')}
{tbl([('순서',8),('하는 일',52),('남기는 것',40)],[
 ['1','위 낱말이 나오는 자리를 전수로 뽑아 뜻을 판정한 분류표를 만듭니다.','저장소의 분류표 파일(자리 · 지금 글 · 뜻 · 앞으로)'],
 ['2','화면 묶음 단위로 고칩니다. 설정 › 법인 화면, 물리 장비 화면, vCenter 점검 화면, 나머지 순서입니다.','묶음마다 화면 확인(1440 · 400)'],
 ['3','끝난 표기(「법인(vCenter)」 등)가 web/src 에 다시 생기면 실패하는 스윕 테스트를 둡니다.','테스트'],
 ['4','도구 키(#/tools/…) · 권한 파일의 값 · API 필드 이름 · 저장 파일 이름은 바꾸지 않습니다. 찾기에서 옛 이름으로도 찾을 수 있게 별칭을 남깁니다.','별칭 목록'],
])}
{note('설정 메뉴 「DataCenter(법인)」 의 주소(#/settings/datacenter-admin)는 그대로 두고 글자만 「법인」 으로 바꿉니다. 코드의 DataCenter 식별자(파일 · 함수 이름)는 이번 범위에서 바꾸지 않습니다. 바꾸면 변경 줄이 매우 많아지고 동작 이득이 없기 때문이며, 이것은 이 시안이 고른 타협입니다.')}
</div>'''
page('Terms.dc.html','용어',1360,1700,terms)

# ---------- 6. Keys ----------
k=D()
xs=[0,252,504,756,1008]; ws=224
labs=[('1 미리 보기','옮길 폴더 · 등록 수<br>합쳐지는 폴더<br>남는 것(법인 없는 vCenter)'),('2 사본','두 파일을 실행 전 모습으로<br>따로 저장'),('3 실행','한 번에 두 파일 모두<br>도중 실패하면 원래대로'),('4 확인','옮긴 뒤 등록 수 대조<br>어긋난 등록 0 인지'),('5 되돌리기','사본으로 되돌림<br>되돌린 뒤 한 등록은 미리 보기에 표시')]
for i,(t,s) in enumerate(labs):
    k.card(xs[i],0,ws,44,f'<b>{t}</b>',bg='#EEF3FB' if i<4 else '#FBF6F0',bd='#B9C7DD' if i<4 else '#E7C9A5')
    k.text(xs[i]+4,56,s,13,MUT,w=ws-8)
    if i<3: k.h(xs[i]+ws+2,xs[i+1]-2,22,label=f'{t} 다음 {labs[i+1][0]}')
k.h(xs[3]+ws+2,xs[4]-2,22,label='확인 뒤 필요하면 되돌리기',dash=True)
PREVIEW=screen(f'''<div style="display: flex; flex-wrap: wrap; gap: 8px 16px; justify-content: space-between; align-items: flex-end"><div><div style="font-size: 16px; line-height: 24px; font-weight: 700">물리서버 폴더를 법인 단위로 옮기기</div><div style="color: {P_DIM}">미리 보기 · 아직 아무것도 바뀌지 않았습니다</div></div><div style="display: flex; flex-wrap: wrap; gap: 8px">{pbtn("사본 내려받기")}{pbtn("옮기기 실행",True)}</div></div>
<div style="display: flex; flex-wrap: wrap; gap: 10px">{tile("옮길 폴더","86")}{tile("옮길 등록","1,204")}{tile("합쳐지는 폴더","3","같은 경로")}{tile("남는 vCenter","1","법인 미배정")}{tile("새로 넣을 수 있는 서버","37","법인 직속")}</div>'''+ptable([("법인",16),("vCenter",18),("폴더",26),("등록",10),("옮긴 뒤",30)],[
 ["폴란드 법인","vc-pl-mes","생산\\MES","42","폴란드 법인 › 생산\\MES "+pchip("합침",P_AMB)],
 ["폴란드 법인","vc-pl-erp","생산\\MES","6","폴란드 법인 › 생산\\MES "+pchip("합침",P_AMB)],
 ["폴란드 법인","vc-pl-erp","재무","18","폴란드 법인 › 재무"],
 ["미국 법인","vc-us-eng","설계\\해석","64","미국 법인 › 설계\\해석"],
 [f'<span style="color: {P_AMB}">법인 미배정</span>',"vc-lab-01","시험","5","옮기지 않음 "+pchip("남김",P_DIM)],
],minw=720))
keys=f'''<div style="{ROOT}">
{head('저장 키 이전','물리서버 폴더의 키를 vCenter 에서 법인으로','귀속을 「법인 + vCenter」 로 바꾸는 것과 폴더 키를 옮기는 것은 한 판에서 함께 나갑니다. 하나만 바꾸면 등록이 어긋난 것으로 보이기 때문입니다.')}
{h2('무엇을 옮기고 무엇을 두는지(H7)')}
{tbl([('대상',30),('지금 키',14),('바꾼 뒤',18),('까닭',38)],[
 ['물리서버 폴더(폴더 · 규칙 · 설정)','vCenter','법인','폴더는 법인의 물리 서버를 묶는 것입니다. vCenter 키로는 법인 직속 서버를 넣을 수 없습니다.'],
 ['물리서버 폴더 등록(서버 → 폴더)','vCenter','법인','위와 같은 판에서 함께 옮깁니다.'],
 ['엣지로 내려가는 폴더 묶음','vCenter','법인(판 번호 올림)','옛 판 엣지는 새 묶음을 받지 않고 마지막으로 받은 사본을 계속 보입니다.'],
 ['서비스 맵 · VM DNS 정책 · 사용률 켬 · 조정값','vCenter','vCenter(그대로)','내용이 원래 vCenter 단위입니다. 파일의 필드 이름(corps)은 두고, 읽는 코드에 vCenter 임을 밝힌 접근 함수를 둡니다.'],
 ['vCenter 를 법인에 넣지 않은 경우','vCenter','옮기지 않고 남김','미리 보기에 「법인 미배정」 으로 보이고 설정 링크를 줍니다. 법인을 자동으로 만들지 않습니다.'],
])}
{h2('이전 절차(H8)','전체 범위 관리자만 실행합니다. 실행 전에는 지금처럼 동작합니다.')}
<div style="position: relative; height: 130px">
{k.out()}
</div>
{h2('미리 보기 화면 예시')}
{PREVIEW}
{h2('예외와 처리')}
{tbl([('상황',30),('처리',44),('화면 표시',26)],[
 ['같은 법인의 두 vCenter 에 같은 경로 폴더(H9)','하나로 합칩니다. 서버는 한 폴더에만 들어가므로 등록은 겹치지 않습니다. 자동 규칙이 같은 값이면 하나만 남깁니다.','미리 보기의 「합침」 줄'],
 ['합친 뒤 법인당 폴더 · 등록 상한을 넘음','실행하지 않습니다. 조용히 자르지 않습니다.','넘는 법인과 수'],
 ['두 파일 중 하나가 손상','미리 보기부터 막습니다(지금 규칙과 같음).','손상 안내'],
 ['실행 도중 실패','두 파일을 실행 전 모습으로 둡니다. 절반만 옮긴 상태를 남기지 않습니다.','실패 사유'],
 ['옛 판 엣지','새 묶음을 받지 못하고 마지막 사본을 보입니다. 엣지 화면에 받은 시각이 보입니다.','중앙에 「옛 판 엣지 N대」'],
 ['범위 계정','법인의 vCenter 를 전부 가진 계정만 법인 직속 서버와 법인 폴더 전체를 봅니다. 일부만 가진 계정은 자기 vCenter 의 서버와 그 서버가 든 폴더만 보고 폴더를 고칠 수 없습니다.','합계에 「일부만 보임」'],
 ['되돌린 뒤 다시 실행','다시 미리 보기부터 합니다. 되돌리기는 이전 뒤에 한 등록을 잃을 수 있어 그 수를 먼저 보입니다.','잃는 등록 수'],
 ['통합 백업 · 복원','옛 모양의 백업을 복원하면 「이전 전」 상태로 인식하고 다시 미리 보기를 안내합니다.','이전 상태 표시'],
])}
{note('범위 계정 줄은 지금보다 좁아지는 쪽입니다. 지금은 vCenter 하나가 폴더 한 벌이라 그 vCenter 를 가진 계정이 폴더를 고칩니다. 바꾼 뒤 법인의 vCenter 를 일부만 가진 계정은 폴더를 고칠 수 없게 됩니다. 넓히는 쪽(하나라도 가지면 고침)은 다른 vCenter 의 서버 이름이 보이게 되어 추천하지 않습니다.')}
</div>'''
page('Keys.dc.html','저장 키 이전',1360,2000,keys)

# ---------- 7. Plan ----------
plan=f'''<div style="{ROOT}">
{head('구현 단계 · 범위','만드는 순서와 하지 않는 것','단계마다 따로 내놓을 수 있습니다. 각 단계는 관련 테스트 · 변이 검증 · 반증 · 화면 확인(1440 · 400)을 거칩니다.')}
{tbl([('단계',7),('내용',45),('동작 변화',22),('규모(추정)',10),('필요한 결정',16)],[
 ['1','데이터센터 판정 함수 하나(네 갈래) · 조회 API · 새 화면 「법인 구성」 · CVP 등록 단위의 데이터센터 지정','새 화면이 생김. 있는 화면은 그대로','큼','H1 · H2 · H3 · H4'],
 ['2','목록 네 곳(물리서버 관리 · 스토리지 모니터링 · SAN 스위치 · PDU)에 데이터센터 열 · 거르기 · CSV 열','열 하나와 거르기 하나가 늘어남','중간','H1'],
 ['3','물리 서버 귀속을 「법인 + vCenter」 로 · 물리서버 폴더 키 이전(미리 보기 · 사본 · 실행 · 되돌리기) · 엣지 묶음 판 올림 · 범위 규칙','「법인 미지정」 이던 서버가 법인 직속으로. 폴더는 이전을 실행한 뒤에 바뀜','큼','H7 · H8 · H9'],
 ['4','용어 분류표 · 화면 묶음별 문구 정리 · 스윕 테스트','글자만 바뀜','중간(곳이 많음)','H5 · H6'],
 ['후속 시안','Bareos 를 법인 › vCenter 두 단으로 보이기 · 법인 직속 서버의 사용률 수집 켜기','—','—','H10'],
])}
{note('1 · 2 단계와 4 단계는 서로 기다리지 않습니다. 3 단계는 1 단계의 판정 함수를 쓰지 않으므로 순서를 바꿀 수 있지만, 권한과 자료 이전이 걸려 있어 따로 내놓습니다.')}
{h2('범위 밖')}
{tbl([('항목',26),('까닭',74)],[
 ['계정 범위에 「법인」 · 「데이터센터」 축을 새로 넣기','범위는 지금처럼 vCenter · 지역으로 정합니다. 축을 더하면 모든 조회 경로의 판정이 바뀌므로 따로 설계해야 합니다.'],
 ['SSH 로 등록한 서버(서버 정보 · 집중 모니터링 · 베어메탈 스토리지)의 데이터센터','이 등록부들은 iDRAC 서버와 이어지는 키가 없습니다. 잇는 방법부터 정해야 합니다.'],
 ['VM 목록 화면의 데이터센터 열','VM 은 vCenter 를 통해 「법인 구성」 에서 대수로 보입니다. 목록 열은 쓰임을 본 뒤 정합니다.'],
 ['코드 식별자 DataCenter 의 이름 바꾸기','변경 줄이 매우 많고 동작 이득이 없습니다.'],
 ['데이터센터를 이 화면에서 바로 정하기','정하는 곳은 설정과 랙 실장도 두 곳으로 둡니다. 세 번째 편집 자리를 만들지 않습니다.'],
])}
{h2('확인하지 못한 것')}
{note('① 운영에서 vCenter 가 둘 이상인 법인의 수, 데이터센터를 정한 장비의 비율, 물리서버 폴더와 등록의 수, 엣지 판 분포는 이 저장소에서 알 수 없습니다. 1 단계의 화면과 3 단계의 미리 보기가 그 수를 보여 줍니다. ② 「뜻에 맞는 키가 vCenter」 라고 본 다섯 곳은 파일 구조와 읽는 코드로 판정했고 소비처 전수 확인은 구현 때 합니다. ③ 스토리지 · SAN · PDU · CVP 화면이 범위 계정을 자르는 규칙이 종류마다 같은지는 확인하지 않았습니다. 1 단계에서 종류별로 읽고, 다르면 구현 전에 알립니다. ④ 랙 원장이 서버가 아닌 장비(스토리지 · 스위치)를 시리얼로 잇는지는 확인하지 않아, 이 시안은 그 장비들에 직접 정한 값만 씁니다. ⑤ 용어 표의 「곳」 수는 정규식으로 센 어림입니다. ⑥ 규모는 코드 분량을 보고 어림한 값입니다.')}
{h2('앞선 문서와의 관계')}
{tbl([('문서',34),('이 시안에서',66)],[
 ['12-19 결정(법인과 데이터센터를 나눔 · 데이터센터 = 랙 실장도의 데이터센터)','그대로 따릅니다.'],
 ['제안서 4판(데이터센터 = 물리 위치 · 서비스 = 위치와 무관한 묶음)','그대로 따릅니다.'],
 ['서비스 인벤토리 결정(서비스 = vCenter 바로 아래 폴더)','「서비스」 의 뜻으로 삼습니다(H5).'],
 ['11-13 법인 모델 시안(PR 1039 · 법인 › 서비스)','귀속 쌍 · 폴더 키 이전 · 범위 규칙을 가져왔습니다. 「서비스 = vCenter」 라는 용어는 뒤에 정해진 서비스 인벤토리 결정과 겹쳐 H5 로 다시 여쭙니다. Bareos · 사용률 수집 부분은 후속 시안으로 남깁니다(H10).'],
])}
</div>'''
page('Plan.dc.html','구현 단계 · 범위',1360,1700,plan)

order=['Main.dc.html','Now.dc.html','Model.dc.html','Screen.dc.html','Terms.dc.html','Keys.dc.html','Plan.dc.html']
titles={'Main.dc.html':'1. 요약 · 정해 주실 것','Now.dc.html':'2. 지금','Model.dc.html':'3. 제안 모델','Screen.dc.html':'4. 화면','Terms.dc.html':'5. 용어','Keys.dc.html':'6. 저장 키 이전','Plan.dc.html':'7. 구현 단계 · 범위'}
hs=HS
boards={}; x=0
row1=order[:4]; row2=order[4:]
for kname in row1:
    boards[kname]={'x':x,'y':0,'w':1360,'h':hs.get(kname,1800),'title':titles[kname]}; x+=1440
y2=max(boards[n]['h'] for n in row1)+120; x=0
for kname in row2:
    boards[kname]={'x':x,'y':y2,'w':1360,'h':hs.get(kname,1800),'title':titles[kname]}; x+=1440
T='법인 › 데이터센터 계층 표시 · 용어와 키 이전 시안'
idx={'v':3,'createdOnFiles':{'v':1,'at':'2026-12-31T13:50:00Z'},'title':T,'launch':{'view':'canvas'},'pages':[],'boards':boards,'order':order,'notes':{'t1':{'x':0,'y':-300,'text':T,'kind':'title1','maxW':5680}},'designSystems':[]}
json.dump(idx,open(os.path.join(OUT,'canvas.json'),'w'),ensure_ascii=False)
