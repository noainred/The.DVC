# VMware Global Monitoring Portal — 오프라인 설치 (Rocky Linux 9)

이 패키지는 **인터넷이 없는(air-gapped) Rocky Linux 9** 서버에 그대로 설치할 수 있는
자체 완결형 번들입니다. Node.js 런타임, 서버 의존성, 미리 빌드된 웹 UI가 모두 포함되어
있어 **인터넷·npm·컴파일러가 필요 없습니다.**

## 패키지 구성

```
vmware-portal-offline-<버전>-el9-x64/
├── runtime/node/           # 번들된 Node.js 런타임 (linux-x64)
├── app/                    # 포탈 (server + 벤더링된 node_modules + web/dist)
├── install.sh              # 설치 스크립트
├── uninstall.sh            # 제거 스크립트
├── release-verify-lib.sh   # install.sh 가 쓰는 패키지 서명 확인
├── vmware-portal.service   # systemd 유닛 템플릿
├── vmware-portal-rma@.service  # RMA(원격 명령 에이전트) 유닛 템플릿
├── vmware-portal-firewall-cmd  # 호스트 접근 제어 firewall-cmd 인자 검사 래퍼(install.sh 가 root 소유로 설치)
├── vmware-portal-sec.service   # 보안 서비스(OS 보안 점검 — 해석 · 판정 · 저장) 격리 유닛(v3.78)
├── vmware-portal-collector.service  # 로컬 수집 프로세스 유닛 템플릿(v3.91 — 켤 때만 · local-collector.sh)
├── local-collector.sh      # 로컬 수집 프로세스 켜기/끄기/상태(v3.91)
├── portal.env.example      # 환경설정 예시
├── VERSION
└── README.md               # (이 문서)
```

### 로컬 수집 프로세스(선택 · v3.91)

vCenter 수집이 무거워 포탈(한 Node 프로세스)의 CPU 가 높으면, 같은 서버에 vCenter 수집 전용 두 번째 프로세스를 켤 수 있습니다.

```bash
sudo ./local-collector.sh enable      # 127.0.0.1:4100 · 설정 폴더 /etc/vmware-portal-collector (중앙 CENTRAL_TOKEN 이 없으면 만들고 포탈을 재시작) · 중앙 서버 전용 — 법인 엣지(portal.env 에 CENTRAL_URL)에서는 거절된다(v3.91.1)
sudo ./local-collector.sh status
sudo ./local-collector.sh disable     # 먼저 화면에서 넘긴 vCenter 를 모두 되돌릴 것(아니면 --force)
```

켠 뒤 포탈 화면 '설정 › 서버 성능 측정 › CPU › 로컬 수집 프로세스' 에서 넘길 vCenter 를 고릅니다(설정 소유자). 수집 프로세스는 밖에서 닿지 않고(127.0.0.1),
스스로 업그레이드하지 않으며 포탈이 업그레이드되면 따라 재시작합니다. 포탈이 TLS 로만 열려 있으면 `TLS_HTTP_ALSO=true` 가 필요합니다(스크립트가 알려 줍니다).

## 패키지 만들기

설치는 항상 오프라인입니다. 패키지(tarball)를 만드는 방법은 두 가지입니다.

### A. 인터넷 되는 곳에서 빌드 (가장 간단)

```bash
packaging/offline/build-package.sh
# → dist-offline/vmware-portal-offline-<버전>-el9-x64.tar.gz
```

### B. 인터넷이 전혀 없는 곳에서 빌드 (air-gapped 빌드 호스트)

미리 두 가지만 준비하면 네트워크 없이도 패키지를 만들 수 있습니다:

1. Node.js 런타임 압축본을 미리 받아 복사:
   `https://nodejs.org/dist/v22.23.5/node-v22.23.5-linux-x64.tar.xz`
   (런타임 계약: Node 22.x 만, 검증 버전 22.23.5 — 다른 major 를 넣으면 장비 통신이 실패할 수 있습니다. `docs/INSTALL.md` 부록 A.0)
   빌드는 압축본을 풀기 전에 해시를 저장소 고정값(`packaging/node-runtime.sha256`)과 대조하고, 다르면 멈춥니다.
   고정되지 않은 다른 버전은 nodejs.org `SHASUMS256.txt` 의 서명을 확인한 뒤 `--node-sha256 <해시>` 로 지정해야 합니다.
2. 의존성이 포함된 저장소(온라인에서 `npm run install:all` 1회 실행 → `node_modules` 포함).

그런 다음 네트워크 없이:

```bash
packaging/offline/build-package.sh --offline \
  --node-tarball /경로/node-v22.23.5-linux-x64.tar.xz
```

> 인터넷이 어디에도 없다면 빌드 과정 없이 **미리 빌드된 tarball을 받아** 바로 설치하면 됩니다.

## 설치

1. tarball을 USB/내부망으로 Rocky 9 서버에 복사합니다.
2. 압축을 풀고 설치 스크립트를 실행합니다(root 필요):

```bash
tar -xzf vmware-portal-offline-<버전>-el9-x64.tar.gz
cd vmware-portal-offline-<버전>-el9-x64
sudo ./install.sh --port 4000
```

- 서비스 계정은 기본 `vmportal` 이고 `--user <계정>` 으로 바꿀 수 있다. 계정 이름은 `^[a-z_][a-z0-9_-]{0,31}$` 형식만 받는다
  (점·대문자·공백은 거부). 이미 있는 **사람 계정**을 지정하지 말 것 — 설치가 그 계정에 포탈 파일 소유권과 sudoers 규칙을 준다.
- 설치는 설치 폴더 · 설정 폴더 · 서비스 단위의 그룹으로 **계정과 같은 이름의 그룹**을 쓴다. 계정이 없으면 install.sh 가 계정과 그 그룹을 함께 만든다
  (`useradd --user-group` — `/etc/login.defs` 의 `USERGROUPS_ENAB` 와 상관없이). 아래 두 경우는 **아무것도 바꾸기 전에 멈추고** 사유와 할 일을 알린다:
  `--user` 로 준 이미 있는 계정에 같은 이름의 그룹이 없음(`groupadd <계정>` 뒤 다시 실행 — install.sh 는 남의 계정의 그룹을 바꾸지 않는다) ·
  계정은 없는데 같은 이름의 그룹만 남아 있음(그 그룹을 쓰는 곳이 없으면 `groupdel <계정>` 뒤 다시 실행 — 구성원이 있으면 그 사람이 설정 폴더를 읽게 되어 쓰지 않는다).
- 꾸러미에 위 '패키지 구성' 의 설치 파일(`release-verify-lib.sh` · 단위 템플릿 셋 · `vmware-portal-firewall-cmd` · `portal.env.example`) 가운데 하나라도 없으면
  손상된 꾸러미로 보고 **아무것도 바꾸지 않고 멈춘다** — 설치 패키지를 다시 받아 푼다.
- v2.742 이후 패키지는 tar 안의 파일 소유자가 `0:0`(root)이다. 그 이전 패키지를 root 로 풀면 빌드 머신의 uid 가 그대로
  붙을 수 있다 — `tar --no-same-owner -xzf …` 로 풀면 안전하다.

설치가 끝나면:

- 서비스: `vmware-portal` (systemd, 부팅 시 자동 시작)
- URL: `http://<서버 IP>:4000`
- 최초 로그인: **admin** + 비번은 `DEFAULT_ADMIN_PASSWORD`(설정 시) 또는 최초 기동에 임의 생성되어 `sudo cat /etc/vmware-portal/initial-admin-password.txt` (로그인 후 즉시 변경·파일 삭제)

## 설치 후 설정

환경설정은 `/etc/vmware-portal/portal.env` 에 있습니다. 수정 후 재시작:

```bash
sudo vi /etc/vmware-portal/portal.env      # DATA_SOURCE, vCenter, 비밀번호 등
sudo systemctl restart vmware-portal
```

> ⚠ 설치본은 설정 파일을 **`/etc/vmware-portal`**(portal.env 의 `CONFIG_DIR` — install.sh 가 넣는다)에서 읽습니다.
> 앱 폴더(`/opt/vmware-portal/app/server/config`)에 쓴 `vcenters.json`·`users.json` 은 **읽지 않습니다**(그 폴더에는 예시 파일만 있습니다).

실제 vCenter 연결: `DATA_SOURCE=live` 로 바꾸고
`/etc/vmware-portal/vcenters.json` 을 작성하세요(서비스 계정 소유로)
(예시: `/opt/vmware-portal/app/server/config/vcenters.example.json`).

사용자 관리: 콘솔 메뉴 `sudo vmware-portal-users`(계정 생성·편집·비밀번호·로그인 방식·OTP) 또는 포탈 화면에서 합니다.
계정은 `/etc/vmware-portal/users.json` 에 저장됩니다 — root 로 직접 고치면 파일이 root 소유가 되어 포탈이 저장하지 못합니다.

### 호스트 접근 제어 sudoers (v2.485 · 보안 잔여 11-27 M-5 인자 검사 래퍼)

`install.sh` 는 서비스 계정(`vmportal`)이 포탈 화면(설정 › Security › 호스트 접근 제어)에서 firewalld 를 제어할 수 있도록
root 소유 **인자 검사 래퍼** `/usr/local/libexec/vmware-portal-firewall-cmd`(이 패키지의 `vmware-portal-firewall-cmd` — 포탈이 실제로 쓰는
`firewall-cmd` 인자 형태만 받는다)를 root:root 0755 로 놓고, `/etc/sudoers.d/vmware-portal-hostaccess` 에 **그 래퍼 한 줄** +
`systemctl {stop,start,disable,enable} sshd.service` 만 설치한다(visudo 검증 실패 시 미설치). `firewall-cmd` 를 인자 제한 없이 허용하는 옛 줄은 지운다 —
그 줄이 있으면 포탈 계정이 탈취됐을 때 기본 존 바꾸기 · direct passthrough · panic 으로 방화벽 전체를 바꿀 수 있었다(2026-09-12 감사 M-5).

**업그레이드 번들로만 올라온 서버**(자동 업그레이드는 서비스 계정으로 앱 트리만 바꿔 sudoers · `/usr/local/libexec` 를 바꾸지 못한다)는
새 패키지의 `install.sh` 를 root 로 다시 실행하면 래퍼와 sudoers 가 함께 좁혀진다. 그 전까지는 옛 방식으로 예전처럼 동작하고 화면의 계획 보기에
'옛 설치 방식' 경고가 붙는다. **래퍼 파일 없이 화면 안내 줄만 넣으면 동작하지 않는다**(포탈이 래퍼가 없으면 옛 경로를 부르고 sudo 가 거부한다).
install.sh 를 쓸 수 없는 수동 설치에서만 root 가 직접:

```bash
install -o root -g root -m 0755 ./vmware-portal-firewall-cmd /usr/local/libexec/vmware-portal-firewall-cmd
visudo -f /etc/sudoers.d/vmware-portal-hostaccess
# vmportal ALL=(root) NOPASSWD: /usr/local/libexec/vmware-portal-firewall-cmd
# vmportal ALL=(root) NOPASSWD: /usr/bin/systemctl stop sshd.service, /usr/bin/systemctl start sshd.service, /usr/bin/systemctl disable sshd.service, /usr/bin/systemctl enable sshd.service
```

`/usr/local/libexec` 와 그 위 폴더는 root 만 쓸 수 있어야 한다(install.sh 는 길 전체를 확인하고 아니면 설치하지 않는다 — 포탈은 래퍼가 링크 · 비root 소유 ·
그룹/기타 쓰기 가능이면 쓰지 않는다). `RMA_SERVICE_UNITS` 에 방화벽 유닛(firewalld · nftables · iptables 등)을 넣으면 같은 서비스 계정이 방화벽을 끌 수 있어
install.sh 가 경고한다. `uninstall.sh` 가 sudoers 와 래퍼를 함께 제거한다. 설계·잠금 방지·남는 권한·오픈소스 권고는 `docs/HOST-ACCESS.md`.

### RMA sudoers 확장 (v2.742)

`install.sh` 는 `portal.env` 의 `RMA_SERVICE_UNITS`(서비스 제어 허용 유닛)·`RMA_ALLOW_REBOOT` 로 `/etc/sudoers.d/vmware-portal-rma`
를 넓힌다. 그런데 `portal.env` 는 서비스 계정이 쓸 수 있는 파일이라, v2.742 부터는 **`portal.env` 가 root 소유이고 그룹·기타
쓰기 권한이 없을 때만** 이 두 값으로 sudoers 를 넓힌다. 그렇지 않으면 이미 설치돼 있던 같은 규칙만 유지하고(새로 넓히지 않는다)
무시한 항목을 경고로 알린다. 넓혀야 하면 root 가 값을 확인한 뒤:

```bash
sudo chown root:root /etc/vmware-portal/portal.env && sudo chmod go-w /etc/vmware-portal/portal.env
sudo ./install.sh --port 4000      # 이 실행이 sudoers 를 넓힌 뒤 portal.env 소유권을 다시 서비스 계정으로 돌린다
```

원격 RMA 배포(설정 › RMA 배포)는 root 로 sudoers 를 직접 쓰므로 이 제한과 무관하다.

### 서명 확인용 호스트 신뢰 키 (v2.742)

`/etc/vmware-portal/release-signing-keys.conf`(선택)는 **`root:root` · `chmod 644`** 로 둔다(포탈도 읽어야 한다). root 로 도는 확인은
root 소유일 때만 이 파일의 키 추가를 받고, 서비스 계정 소유면 회수 항목만 합친다. install.sh 는 root 소유 파일의 사본을
`/usr/local/libexec/vmware-portal<설치경로>/trust/` 에 남긴다. 절차는 `docs/RELEASE-SIGNING.md` 8절.

### 보안 서비스 (v3.78 OS 보안 점검)

`vmware-portal-sec.service` 는 특수 기능 'OS 보안 점검' 의 결과를 해석 · 판정 · 저장하는 **별도 프로세스**다(DB `/var/lib/vmware-portal-sec/ossec.db`).
install.sh 가 계정 `vmportal-sec` 를 만들고 유닛을 설치 · 활성화하며, 포탈 유닛이 함께 띄운다(`Wants=` · 포탈을 멈추거나 다시 시작하면 함께 — `PartOf=`).
- **데모(데이터 원천 mock)** 에서는 이 유닛이 있어도 쓰지 않는다 — 포탈이 데모 전용 보안 서비스(자식 프로세스 · 설정 폴더 안의 별도 DB)를 띄워 데모 결과가 운영 보안 기록에 섞이지 않는다.
- `uninstall.sh --purge` 는 계정 `vmportal-sec` 를 이 설치가 만든 것(설명 'VMware Portal security service' · 셸 `/sbin/nologin` 또는 `/usr/sbin/nologin`)일 때만 지운다.
- **격리**: 포탈과 **다른 OS 계정**으로 돌고 포탈 프로세스를 보지 못한다(같은 계정이면 침해된 보안 서비스가 포탈 프로세스의 비밀을 읽을 수 있었다).
  설정 폴더를 가리고 파일 시스템을 읽기 전용 · 네트워크 없이 돌린다 — portal.env · 계정 파일을 읽지 못한다. 포탈은 그 계정의 그룹에만 들어가(`SupplementaryGroups=`)
  `/var/lib/vmware-portal-sec`(systemd 가 만든다 · 0750)의 소켓 · 토큰에 닿는다. 보안 기록과 계정은 `uninstall.sh --purge` 일 때만 지운다.
- **업그레이드**: 관리자 UI · 자동 업그레이드는 포탈만 다시 시작한다 — 보안 서비스는 새 판을 1분 안에 알아채고 스스로 다시 뜬다.
- **이 유닛이 없는 설치본**(예전 install.sh 로 설치한 뒤 자동 업그레이드만 받은 서버 · Windows)은 OS 보안 점검을 **돌리지 않는다** — 화면이 '설치 필요' 와 사유를 보이고,
  전체 범위 관리자에게는 이 서버에 맞는 명령을 보인다(2026-12-04 결정 '격리 단위 하나' — 격리 없는 자식 프로세스로 대신 돌리지 않는다). 쓰려면 **같은 판의 설치 패키지**로
  위 '방법 1' 처럼 `install.sh` 를 root 로 한 번 실행한다(설정 · 데이터는 그대로 · 포탈이 다시 시작된다). 처음 설치 때 `--prefix` · `--user` · `--port` 를 바꿨으면 같은 값을 준다
  (`--port` 가 빠지면 firewalld 에 4000/tcp 를 새로 연다 — portal.env 의 PORT 는 그대로라 포탈은 원래 포트로 돈다). 화면에 보이는 명령은 이 값들을 이미 담고 있다.
  설치 패키지와 같은 판의 `vmware-portal-<판>.manifest.json` 을 **같은 폴더**에 두고 그 폴더에서 푼다(install.sh 가 그 폴더에서 서명 파일을 찾는다).
- install.sh 가 보안 서비스 단위를 **깔지 않는 경우**(포탈은 그대로 설치되고 화면이 '설치 필요'): ① 계정 `vmportal-sec` 를 만들지 못함
  (계정은 없고 같은 이름의 그룹만 남았으면 만들지 않는다 — 그 그룹을 쓰는 곳이 없으면 구성원을 뺀 뒤 `groupdel vmportal-sec` 하고 다시 실행 · install.sh 는 그룹을 지우거나 재사용하지 않는다)
  ② 같은 이름의 계정이 이미 있는데 시스템 계정이 아니거나 · 로그인 셸이 있거나 · 같은 이름의 그룹에 **계정 자신 밖의** 구성원이 있거나(포탈 계정 포함 —
  `gpasswd -d <구성원> vmportal-sec` 뒤 다시 실행 · 포탈은 구성원이 아니어도 단위의 `SupplementaryGroups=` 로 닿는다) · 같은 gid 를 쓰는 다른 이름의 그룹에 구성원이 있거나 ·
  같은 uid 를 쓰는 다른 계정(포탈 계정 포함)이 있음(그 사람이 보안 서비스의 토큰 · 소켓에 닿는다 — 남의 계정을 고치지 않는다. 할 일은 install.sh 출력의 ⚠ 다음 줄)
  ③ `--user vmportal-sec` 로 설치함(포탈 계정이 곧 그 이름 — 보안 서비스는 포탈과 다른 계정으로만 돈다. 쓰려면 포탈을 다른 `--user` 로 설치한다 · 포탈 계정을 지우지 말 것)
  ④ 그 계정이 설치 폴더의 런타임 · 앱에 닿지 못함(이미 있는 `$PREFIX` · `runtime` · `app` 을 0750 등으로 좁혀 둔 경우 — 예전 판을 umask 027 서버에 설치했으면 그렇다.
  install.sh 는 이미 있는 폴더의 권한을 바꾸지 않는다: 출력의 '처음 막힌 곳'(위 폴더일 수도 있다)에 `chmod o+x` 로 통과만 연 뒤 다시 실행한다 · 설치 패키지를 일반 계정이 umask 027 로 풀었으면 앱 안쪽
  파일까지 닫혀 있다 — root 로 `umask 022` 에서 다시 푼 뒤 실행한다). 이때 지난 설치가 깐 보안 단위가 있으면 끄고 지운다
  (보안 기록 `/var/lib/vmware-portal-sec` 은 그대로). 사유는 install.sh 출력의 ⚠ 줄에 있다.
- 보안 서비스가 없던 옛 판으로 되돌리면(`app.bak.<시각>` 복원 등) 보안 단위는 진입점이 없어 **시작을 건너뛴다**(`ConditionPathExists=` — 실패가 아니라 'condition failed' ·
  포탈을 다시 시작할 때 다시 판정한다). 단위를 지우려면 `systemctl disable --now vmware-portal-sec` 뒤 `/etc/systemd/system/vmware-portal-sec.service` 를 지운다.
- ⚠ 포탈 단위에 `UMask=0027` 같은 드롭인을 건 서버에서는 앱 내 업그레이드가 새 앱을 0750/0640 으로 만들어 보안 서비스 계정이 새 코드를 읽지 못할 수 있다(추정 — 실제 systemd 로 확인 못 함).
  업그레이드 뒤 화면이 '응답 없음' 이면 `systemctl status vmware-portal-sec` 로 확인하고, 그 경우 드롭인을 빼고 같은 판의 install.sh 를 다시 실행한다(새 앱을 패키지 권한으로 다시 놓는다 — ④ 의 안내).
- 런타임 · 앱 교체는 설치 폴더 안의 **root 전용 임시 폴더** `$PREFIX/.vp-install.<무작위>`(root 소유 0700)에 새 꾸러미를 다 복사한 뒤,
  설치 폴더 바로 아래 이름을 바꾸는(rename) 것으로만 한다 — 옛 앱 → `app.bak.<초>` · 옛 런타임 → 임시 폴더 · 새 런타임 · 새 앱 → 제자리, 그 뒤 옛 런타임을 임시 폴더 안에서 지우고 임시 폴더를 지운다.
  이때 설치 폴더는 경로(`$PREFIX/…`)로 다시 찾지 않고 임시 폴더에서 본 `..` 로 부른다. 임시 폴더는 root 0700 이라 서비스 계정이 같은 폴더 안에서 이름은 바꿀 수 있어도
  다른 폴더로 옮길 수는 없으므로 `..` 는 늘 처음 들어간 설치 폴더다. 그래서 서비스 계정이 설치가 도는 동안 설치 폴더 이름이나 그 안의 이름을 링크로 바꿔도
  root 가 설치 폴더 밖의 파일을 지우거나 덮거나 권한을 바꾸지 않는다(위 폴더가 `/tmp` 같은 sticky 폴더여도 마찬가지). 4) 설정 이전 · 5) 소유 변경 · SELinux 임시 보정도
  처음 들어간 그 설치 폴더(장치:inode — 경로 글자는 대조하지 않는다)에 다시 들어가서 하고, 다른 것으로 바뀌었으면 하지 않고 알린다(소유 변경은 멈춘다).
  복사가 실패하면(디스크 부족 등) 기존 런타임 · 앱은 그대로이고, 교체 중 한 단계가 실패하면 한 단계씩 되돌린다. 되돌리기까지 실패하면 옛 앱(`app.bak.<초>` — 그 자리에 없으면 없다고)과
  임시 폴더 안에 **그때 실제로 있는 것**, 제자리 runtime · app 에 이 설치가 마지막으로 둔 것(옛 것 · 새 것 · 없음)을 알리고 아무것도 더 지우지 않은 채 멈춘다 —
  안내대로 옛 것을 제자리로 옮긴(`mv -T`) 뒤 다시 실행한다.
- 설치 폴더의 **위 길**(위 폴더들 · 그 길의 링크가 놓인 폴더)을 root 말고 다른 계정도 바꿀 수 있으면 install.sh 는 **아무것도 바꾸지 않고 멈춘다**(끝 코드 1 · 2026-12-11 사용자 결정 —
  예전에는 ⚠ 로 알리고 계속했다). 위 폴더를 고친 뒤 다시 실행하거나, 위험을 알고 그대로 진행하려면 `--allow-shared-parent` 를 더한다(예전처럼 알리고 계속한다).
  `uninstall.sh` 도 같은 판정으로 멈추고 같은 인자를 받는다. 기본 `/opt/vmware-portal` 과 포탈 안의 자동 업그레이드 · 관리자 화면 업그레이드(install.sh 를 거치지 않는다)는 해당하지 않는다.
  첫 설치라 위 폴더가 아직 없으면 있는 가장 가까운 조상을 같은 규칙으로 보고, 그 조상에 ACL 이 있으면(새로 만들 폴더의 권한을 알 수 없다) 멈춘다.
  **바로 위 폴더는 sticky(`/tmp` 같은 1777)여도 해당한다** — sticky 는 남의 항목만 막고, 설치 폴더는 서비스 계정 소유라 그 계정이 자기 폴더 이름을 바꿀 수 있다. 그대로 진행하면:
  ① 위 폴더를 **다른 계정이 쓸 수 있거나**(sticky 아님) 준 경로가 **다른 계정 폴더 안의 링크**를 지나면, 그 계정은 설치가 자리를 고정하기 **전에**(서명 확인 · 계정 단계 동안 포함) 설치 폴더 이름 자리에 다른 root 폴더
  (비었거나 app · runtime 을 가진 것)를 두거나 링크를 다른 곳으로 겨눌 수 있다 — 그러면 install.sh 가 그 폴더의 `runtime` 을 지우고 `app` 을 `app.bak.<초>` 로 바꾼 뒤
  새 꾸러미를 놓고 그 폴더 **전체의 소유를 서비스 계정에 넘긴다**(설치 폴더 밖 작용 · 끝 코드 0).
  ② 설치가 자리를 고정한 뒤의 이름 맞바꿈은 위 구조 덕분에 설치 폴더 밖에 작용하지 않지만 설치를 멈추게 할 수 있고, SELinux 라벨 복원(`restorecon` — 경로로 받는다)과
  서비스 단위(systemd 가 `$PREFIX/…` 경로로 실행)는 그 이름을 따른다.
  위 폴더를 root 소유 · 그룹/기타 쓰기 없음(sticky 도 아님)으로 두는 것을 권한다(기본 `/opt` 는 보통 그렇다).
- 설치 폴더에 setgid 나 **기본 ACL**(`setfacl -d …`)이 있어도(직접 걸었거나 위 폴더에서 물려받음) 설치된다 — install.sh 는 임시 폴더를 만든 뒤 그 안에 들어가
  소유자를 확인하고 권한을 직접 0700 으로 닫은 다음(특수 비트 · ACL 지움 — `setfacl` 이 없으면 `chmod` 가 ACL 마스크를 닫는다) 비었는지 본다. 그 사이 다른 계정이
  기본 ACL 로 들어와 무엇을 넣었으면 멈춘다. 새 꾸러미의 runtime · app 은 설치 폴더의 기본 ACL 을 물려받는다(관리자 설정을 따른다).
- 설치를 시작할 때 `$PREFIX/runtime` · `$PREFIX/app` 이 심볼릭 링크이거나 폴더가 아니면 **아무것도 바꾸지 않고 멈춘다**(이 설치가 만든 것이 아니다 — 침해 여부 확인).
  방금 만든 임시 폴더가 들어가기 전에 다른 것(링크 · 다른 소유 · 내용 있는 폴더)으로 바뀌어 있어도 멈춘다. 앱 백업 이름(`app.bak.<초>`)이 이미 있으면 다음 초의 이름을 쓴다.
- 설치가 중간에 끊기면(전원 · kill) `$PREFIX/.vp-install.*` 가 남을 수 있다. 다음 install.sh 는 그것을 **건드리지 않고 알리기만** 한다(이름은 서비스 계정이 바꿀 수 있어 경로로 지우지 않는다 ·
  소유 변경 단계도 그 폴더는 넘기지 않아 root 0700 그대로 남는다). 안에 `runtime.old` 가 있으면 끊긴 시점에 옛 런타임이 거기 있었다는 뜻이니 포탈이 정상인지 먼저 확인하고,
  그 뒤 직접 지운다: `sudo rm -rf -- /opt/vmware-portal/.vp-install.<이름>`. 런타임 · 앱을 바꾸는 도중 Ctrl-C · kill(INT · TERM · HUP 등 셸을 끝내는 신호 — KILL 은 빼고)로 끊기면
  그때 설치 폴더와 임시 폴더에 무엇이 있는지 알리고 끝난다 — install.sh 를 다시 실행하면 새 런타임 · 앱을 다시 놓는다.
- install.sh 와 uninstall.sh 는 **한 번에 하나만** 돈다(잠금 — root 전용 폴더 `/run/vmware-portal-install/` 안의 `install.lock` · `flock`) — 다른 실행이 돌고 있으면 아무것도 바꾸지 않고 멈춘다.
  그 폴더는 root 소유 0700 이라 다른 계정은 그 안의 파일을 열 수도 쥘 수도 없다. 위 길(`/run`)이 root 전용이 아니거나(바로 위 폴더는 sticky 여도 안 된다 — 다른 계정이 그 이름을
  먼저 만들 수 있다) 폴더가 링크 · 폴더 아님 · 남의 소유 · 넓은 권한이거나 잠금 파일이 남의 소유 · 그룹/기타 권한이면 install.sh 가 쓰지 않고 멈춘다 — 권한을 고치지 말고
  (그 안의 파일을 이미 연 프로세스가 잠금을 계속 쥔다) 도는 install.sh · uninstall.sh 가 없는지 확인한 뒤 폴더째 치우고(`sudo rm -rf -- /run/vmware-portal-install`) 다시 실행한다.
  폴더를 만들지 못했으면(읽기 전용 · 가득 참 등) mkdir 이 알린 사유를 그대로 싣고 멈춘다.
  잠금 fd 는 잡은 셸만 쥐고, 설치 · 제거는 그 셸이 같은 스크립트를 같은 인자로 다시 실행한 자식이 한다 — 자식이 부르는 프로그램(보안 서비스 계정으로 내려가는 runuser 등)은
  잠금을 물려받지 않는다. 그래서 `ps` 에는 install.sh(uninstall.sh)가 둘 보인다(잡은 셸 · 자식). 잠금은 잡은 셸이 끝날 때(= 자식이 끝날 때) 풀린다 — 끊긴 실행 뒤에도 다음 실행이
  막히지 않는다. 신호(반증 13회차 I — 셸을 끝내는 신호 전부: INT · TERM · HUP · QUIT · USR1 · ALRM · PIPE … · 실시간 신호):
  · 잡은 셸에게만 보낸 신호는 잡은 셸을 끝내지 않는다 — 자식이 끝날 때까지 기다리고(잠금도 그때까지) 끝은 자식을 따른다(그 신호는 버려진다).
  · 자식에게만 보낸 신호는 **그때 돌던 명령(`chown -R` · `restorecon -R` · 제거의 `rm -rf` 등)이 끝난 뒤** 자식을 멈춘다 — 그 명령이 잠금 없이 고아로 남지 않고, 잠금은 그때까지
    유지된다(그래서 곧바로 멈추지 않을 수 있다).
  · 곧바로 멈추려면 터미널의 Ctrl-C 처럼 **프로세스 그룹 전체에** 보낸다 — `ps -eo pid,pgid,args | grep -E 'install\.sh|uninstall\.sh'` 로 PGID 를 보고 `kill -TERM -- -<PGID>`(잡은 셸 · 자식 ·
    그때 돌던 명령이 함께 받는다). 신호로 멈춘 실행은 `✖ … 신호 <이름> 을 받아 멈췄습니다` 를 알리고, 잡은 셸도 **같은 신호로 끝난다**(셸의 끝 코드 128+n — install.sh 를
    차례로 부르는 스크립트도 Ctrl-C 에 함께 멈춘다. 코어를 남기는 신호(QUIT · SEGV 등)는 다시 보내지 않고 128+n 으로 끝난다).
    돌던 명령이 끝나기를 기다리는 동안 신호가 둘 이상 왔으면 먼저 보낸 신호가 아니라 **INT(Ctrl-C)가 있으면 INT, 없으면 번호가 가장 낮은 신호**의 이름으로 알리고 그 신호로
    끝난다(bash 는 기다리는 동안 INT 만 따로 받아 두었다가 명령이 끝나면 먼저 처리하고, 나머지 쌓인 처리는 번호 차례로 돌린다 — bash 5.2 에서 신호 쌍 전부로 확인 · Rocky 9 의
    bash 5.1 도 같다고 추정. 예: 자식에게 TERM 을 보냈는데 멈추지 않아 Ctrl-C 를 누르면 INT · HUP 뒤 Ctrl-C 도 INT · TERM 뒤 HUP 이면 HUP). 알리기 시작한 뒤 온 신호는 버린다.
  · 막지 못하는 것: 잡은 셸에게 보낸 SIGKILL(과 C 라이브러리가 예약한 실시간 신호 32 · 33) — 그때는 자식이 잠금 없이 끝까지 돈다(root 만 보낼 수 있다).
  잠금 폴더 · 파일은 첫 실행 때 생기고 남는다(빈 파일 · 재부팅 때 사라짐 — 지우지 않는다: 도는 실행이 있을 때 지우면 다음 실행이 새 파일을 잡아 둘이 함께 돌 수 있다).
  확인에서 멈춘 실행(위 길 · 단위 링크 · 계정 등 — 잠금 아래에서 본다)의 '아무것도 바꾸지 않았습니다' 는 이 잠금 자리를 뺀 말이다.
  옛 판(v3.87.4)의 잠금 자리 `/run/vmware-portal-install.lock` 은 쓰지 않는다(열지도 지우지도 않는다 — 남아 있으면 그대로 둔다). 그래서 그 판과 이 판의 install.sh · uninstall.sh 를
  같은 순간에 함께 돌리면 서로 막지 않는다 — 두 판을 겹쳐 돌리지 않는다.
  멈췄을 때 잠금을 쥔 프로세스는 **root 로** `sudo find /proc -ignore_readdir_race -mindepth 3 -maxdepth 3 -path '/proc/[0-9]*/fd/*' -lname '/run/vmware-portal-install/install.lock*'`
  로 본다 — 나온 `/proc/<pid>/fd/<n>` 의 `<pid>` 가 잠금을 잡은 셸이다(`ps -fp <pid>` · 그 자식이 실제 설치 · 제거). `/proc/[0-9]*/fd/*` 는 따옴표 안이라 부르는 셸이 펼치지 않고
  find 가 root 로 맞춰 본다 — 일반 계정 셸의 `/proc` 보기(`hidepid` 로 단 서버면 남의 pid 가 보이지 않는다)와 무관하다(반증 16회차 I16-2: 예전 안내 `sudo find /proc/[0-9]*/fd …`
  는 글롭을 부르는 셸이 펼쳐 hidepid 서버에서 0줄이었고, 알림의 sudo 없는 꼴은 일반 계정 셸에서 권한 오류를 `2>/dev/null` 이 숨겨 0줄이었다). 오류는 숨기지 않는다 —
  sudo 없이 돌리면 `Permission denied` 가 보이고 찾지 못한다. 권한 오류 없이 아무것도 나오지 않으면 잠금을 쥔 실행이 없다. `lslocks` 로는 보이지 않는다 — 잠금을 건 것은 곧 끝나는 `flock` 명령이라 lslocks 가
  그 pid 를 `(unknown)` · 경로 `/...` 로만 낸다(util-linux 2.39 확인 · Rocky 9 의 2.37 도 같은 원리로 추정).
- `--prefix` 로 `/home` · `/root` · `/run/user` · `/tmp` · `/var/tmp` 아래(링크로 그곳을 가리키는 경로 포함)는 받지 않는다 — 포탈 · 보안 서비스 단위의
  `ProtectHome=true` · `PrivateTmp=true` 가 그 폴더를 단위 안에서 비워 node 를 실행하지 못한다(systemd.exec 문서 근거 · 실기 확인 전).
- 서비스 단위 파일은 같은 폴더의 임시 파일에 쓴 뒤 이름을 바꿔 놓는다(쓰다 실패하면 이전 단위가 그대로). 단위 자리가 링크(`systemctl mask` · `systemctl link`)면
  따라가 쓰거나 갈아끼우지 않는다 — 포탈 단위면 아무것도 바꾸기 전에 멈추고, 보안 서비스 단위면 그 단위만 깔지 않는다(`systemctl unmask vmware-portal-sec` 뒤 다시 실행).
  보안 서비스 단위를 깔았으면 설치 끝에 그 상태도 보고, 실행 중이 아니면 ⚠ 와 `systemctl status vmware-portal-sec` 를 안내한다.

## 운영 명령

```bash
systemctl status vmware-portal       # 상태
journalctl -u vmware-portal -f       # 실시간 로그
systemctl restart vmware-portal      # 재시작(보안 서비스도 함께)
systemctl status vmware-portal-sec   # 보안 서비스(OS 보안 점검) 상태
journalctl -u vmware-portal-sec -f   # 보안 서비스 로그
```

## 업그레이드 (오프라인)

빌드 시 두 가지 산출물이 나옵니다:

| 파일 | 용도 |
|------|------|
| `vmware-portal-offline-<버전>-el9-x64.tar.gz` | **설치 패키지**(런타임 포함) — 최초 설치 / 수동 재설치 |
| `vmware-portal-<버전>.tar.gz` | **업그레이드 번들**(앱만, ~1MB) — 자동/수동 업그레이드 |

> 업그레이드는 새 버전(`package.json`의 version이 더 높을 때)만 적용되며, 기존 앱은
> `app.bak.<timestamp>` 로 백업되어 롤백할 수 있습니다.

### 방법 1) 설치 패키지 재실행 (가장 단순한 수동 업그레이드)

새 **설치 패키지**를 받아서 풀고 다시 설치하면 됩니다:

```bash
tar -xzf vmware-portal-offline-<새버전>-el9-x64.tar.gz
cd vmware-portal-offline-<새버전>-el9-x64
sudo ./install.sh --port 4000
```
기존 앱이 백업된 뒤 교체되고 서비스가 자동 재시작됩니다. (설정 `portal.env` 는 유지)

> **v2.730+ 서명 확인(검토 S-10)**: 같은 버전의 `vmware-portal-<버전>.manifest.json` 을 릴리스 자산에서 함께 받아 패키지 옆에 두세요.
> 업그레이드 설치는 **기존 설치본의** 확인 도구·신뢰 공개키로 패키지와 manifest 를 먼저 확인하고, 실패하면 아무것도 바꾸지 않고 멈춥니다.
> 풀기 전에 직접 확인하려면 `sudo vmware-portal-verify --file <패키지.tar.gz> --manifest vmware-portal-<버전>.manifest.json`.
> 다른 위치면 `sudo ./install.sh --port 4000 --package <파일> --manifest <파일>`, 확인을 건너뛰는 `--skip-signature-check` 는 권장하지 않습니다.
> 상세: `docs/RELEASE-SIGNING.md`.

### 방법 2) 관리자 UI로 수동 업그레이드 (새 파일 받아서 적용)

1. `portal.env` 에 한 번만 설정:
   ```
   UPGRADE_ENABLED=true
   UPGRADE_WATCH_DIR=/opt/vmware-portal/incoming
   UPGRADE_INSTALL_DIR=/opt/vmware-portal/app
   ```
   ```bash
   sudo mkdir -p /opt/vmware-portal/incoming
   sudo chown vmportal:vmportal /opt/vmware-portal/incoming
   sudo systemctl restart vmware-portal
   ```
2. 새 **업그레이드 번들**(`vmware-portal-<새버전>.tar.gz`)과 **같은 버전의 서명 manifest**(`vmware-portal-<새버전>.manifest.json`)를
   **둘 다** 감시 폴더에 복사합니다(v2.730+ — manifest 가 없으면 '서명 manifest 가 없습니다' 로 적용이 거부됩니다. 두 파일 모두 릴리스 `downloads` 자산에 있습니다):
   ```bash
   sudo cp vmware-portal-<새버전>.tar.gz vmware-portal-<새버전>.manifest.json /opt/vmware-portal/incoming/
   sudo chown vmportal:vmportal /opt/vmware-portal/incoming/vmware-portal-*
   ```
   v2.809+ 는 '새 버전 확인' 에서 manifest 가 빠졌으면 감시 폴더 줄 아래에 미리 알립니다.
3. 포탈 로그인(admin) → **업그레이드** 탭 → **새 버전 확인** → **업그레이드 적용** →
   **프로세스 재시작**. (또는 `sudo systemctl restart vmware-portal`)

### 방법 3) 완전 자동 업그레이드 (감시 폴더 폴링)

방법 2의 설정에 더해 자동 적용을 켭니다:
```
UPGRADE_ENABLED=true
UPGRADE_WATCH_DIR=/opt/vmware-portal/incoming
UPGRADE_INSTALL_DIR=/opt/vmware-portal/app
UPGRADE_POLL_INTERVAL_MS=300000     # 5분마다 확인
UPGRADE_AUTO_APPLY=true             # 새 번들 발견 시 자동 적용 + 재시작
```
이후에는 새 번들과 같은 버전의 manifest 를 감시 폴더에 **넣기만** 하면, 폴링 주기 내에 자동으로 적용되고
서비스가 재시작됩니다. (더 높은 버전만 적용)

> 원격 자동 업그레이드: 사내 미러/웹에 `versions.json` + 번들을 두고 `UPGRADE_REMOTE_BASE`
> (+ 사설이면 `UPGRADE_TOKEN`)를 설정하면, 감시 폴더 없이 원격에서 받아 적용합니다.

### 누적된 백업 정리 (선택)
```bash
sudo rm -rf /opt/vmware-portal/app.bak.*    # 정상 동작 확인 후
```

## 제거

```bash
sudo ./uninstall.sh            # 앱/런타임/서비스 제거 (설정 유지)
sudo ./uninstall.sh --purge    # 설정과 사용자까지 완전 제거(로컬 수집 프로세스 설정 폴더 /etc/vmware-portal-collector 포함)
sudo ./uninstall.sh --purge --user ops_portal   # 설치 때 --user 로 바꾼 계정이면 같은 이름을 준다
sudo ./uninstall.sh --prefix /data/vmware-portal   # 설치 때 --prefix 를 바꿨으면 같은 값을 준다
```

`--user` 는 설치와 같은 형식 검사를 한다. `--purge` 는 uid 0 계정(서비스를 root 로 돌린 설치)을 지우지 않는다 — 표지 판정보다 먼저 보고 'uid 0 이라 지우지 않습니다' 로 알린다.
**`--purge` 는 이 설치가 만든 계정만 지운다**(2026-12-12 결정): install.sh 가 포탈 계정을 새로 만들 때 단 설명 'VMware Portal service'(보안 서비스 계정은
'VMware Portal security service')와 로그인 셸 없음이 맞을 때만. 이미 있던 계정으로 설치한 서버 · 이 표지를 달기 전 판이 만든 계정은 지우지 않고
'이 설치가 만든 계정인지 알 수 없어 지우지 않았습니다' 로 알린다 — 필요하면 확인한 뒤 직접 `userdel <계정>`.
설치 패키지를 푼 폴더에서 실행한다(같은 폴더의 `release-verify-lib.sh` 를 쓴다).

- **`--prefix` 를 바꿔 설치했으면 같은 값을 준다.** 준 폴더에 포탈 설치본이 없으면(경로를 잘못 줌) 서비스 · 단위 · sudoers · 설정 · 계정까지 **아무것도 바꾸지 않고 멈춘다**.
  설치 폴더를 이미 지웠고 나머지만 정리하려면 `--force` 를 더한다(설치 폴더는 어떤 경우에도 설치본일 때만 지운다). `--prefix` 가 링크면 멈춘다 — 실제 폴더 경로를 준다.
- 설치 폴더의 위 길을 root 말고 다른 계정도 바꿀 수 있으면 멈춘다(install.sh 와 같은 판정 · 진행하려면 `--allow-shared-parent`).
  설치 폴더는 위 폴더로 들어가 그 이름으로 자리를 고정한 뒤 그 자리에서 설치본인지 다시 보고 지운다.
- 콘솔 도구 링크 넷(`vmware-portal-otp` · `-users` · `-verify` · `-keys`)과 root 소유 도구 폴더, 그 도구 폴더의 빈 위 폴더를 지운다.
- `--purge` 는 로컬 수집 프로세스 설정 폴더(`/etc/vmware-portal-collector` — `local-collector.sh enable` 이 만든 것)도 지운다(반증 16회차 I16-1 — 예전에는 남았다).
  그 폴더에는 중앙 공유 토큰(`EDGE_TOKEN` = 중앙 `CENTRAL_TOKEN`) · 봉인 키(`SECRETS_KEY` · `secrets-key`) · 넘긴 vCenter 자격증명(봉인한 `vcenters.json`)이 든다.
  이 설치가 만든 꼴일 때만 지운다 — 링크 · 폴더 아님 · 소유가 root 나 서비스 계정이 아님 · `portal.env` 에 `LOCAL_COLLECTOR=1` 표지 없음이면 지우지 않고 ⚠ 로 알린다(그때는 확인한 뒤 직접 지운다).
  설정 폴더(`/etc/vmware-portal`)도 링크면 지우지 않고 알린다(링크만 지우고 대상의 설정 · 비밀을 남기지 않게). `--purge` 가 아니면 두 폴더 모두 남긴다.
- `--purge` 로 이 설치가 만든 계정(포탈 계정 · 보안 서비스 계정)을 지운 뒤 같은 이름의 그룹이 남으면(`USERGROUPS_ENAB no` 인 서버) 지운 계정의 기본 그룹이고 구성원 · 그 그룹을 쓰는 다른 계정이 없을 때만 지운다.
- install.sh 가 단위 파일을 쓰다 끊겨 남긴 임시 파일(`/etc/systemd/system/.vmware-portal*.service.vp-tmp.XXXXXX`)도 지운다(다음 install.sh 도 단위를 쓰기 전에 지운다 · 지운 것을 알린다).
  그 꼴(`.vp-tmp.` + 영숫자 6자)만 지운다 — 관리자의 숨김 사본(`.vmware-portal.service.backup` · `.rpmnew` 등)은 건드리지 않는다. 지난 판의 꼴(`.vmware-portal.service.XXXXXX`)은
  관리자 사본과 이름으로 가를 수 없어 지우지 않고 ⚠ 로 알리기만 한다(확인한 뒤 직접 지운다 — systemd 는 숨김 파일을 단위로 읽지 않는다).
  `--prefix` 가 `/opt` · `/usr` 밖이면 install.sh 가 등록한 SELinux 영구 라벨 규칙을 같은 글자(`.` 은 `\.`)로 지우고, 예전 판이 `.` 을 그대로 등록한 규칙도 지운다.
