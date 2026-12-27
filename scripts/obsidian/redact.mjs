/**
 * scripts/obsidian/redact.mjs — 대화 · 작업 폴더의 글을 노트에 담기 전에 비밀로 보이는 값을 가린다.
 *
 * 꼴이 정해진 것(토큰 · 개인 키 · 주소 속 비밀번호 · 명령줄 옵션)과 '비밀번호: 값' 처럼 이름이 붙은 값을 `[가림]` 으로 바꾼다.
 * 글을 마크다운으로 막거나(escapeText) 파일 이름으로 줄이기(noteName) **전에** 부른다 — 뒤에 부르면 `ghp\_…` · `password- …` 가 되어 꼴이 맞지 않는다.
 * 지나치게 가리는 쪽이 낫다: 여기서 놓친 비밀번호는 볼트에 남지만, 잘못 가린 낱말은 읽기에 조금 불편할 뿐이다.
 * 이름도 꼴도 없는 비밀번호까지 찾지는 못한다 — 그래서 이 노트들은 저장소에 올리지 않고 볼트에만 둔다.
 */
const KO = '(?:비밀번호|비번|패스워드)';
const NAME = `(?:${KO}|암호|토큰|passwd|password|passphrase|pass|pwd|pw|secrets?|token|api[_-]?key|access[_-]?key|auth[_-]?key|private[_-]?key|secrets?[_-]?key|encryption[_-]?key|signing[_-]?key|license[_-]?key|credentials?)`;
const DECO = '["\'`*_\\\\ \\t]{0,6}';                     // 이름과 값 사이에 끼는 따옴표 · 강조 · 이스케이프
const VALUE = '([^\\s"\'`\\\\]{4,200})';                   // 쉼표 · 세로줄도 비밀번호에 쓰인다 — 여기서 끊으면 뒷부분이 남는다
// 값이 아니라 설명 · 코드로 보이는 꼴.
const PLAIN = /^(?:string|number|boolean|null|none|undefined|true|false|required|optional|password|passwd|token|secret|bearer|basic|hidden|text|config|process|env|value|example|changeme)$/i;
const CODE = /^(?:\$(?:[({]|\d|[A-Za-z_]\w*$)|\[가림|=>|\.\.\.)|^<[^>]*>?$|^\{\{|^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*(?:\(\D*|\[\D*)?$|^(?:~|\.{0,2})\/|^https?:|^v?\d+(?:\.\d+)+$|^(?:aes|sha|rsa|tls|ssl|md5|chacha|pbkdf2|scrypt|argon|hmac|ed25519|base64|utf-?8|totp|otp)[\w-]*$|^\d+[/:)\]]/i;
const hasDigit = (v) => /\d/.test(v); const hasMark = (v) => /[!@#$%^&*?~+]/.test(v);
const ALGO = /^(?:aes|sha|rsa|tls|ssl|md5|chacha|pbkdf2|scrypt|argon|hmac|ed25519|base64|utf)/i;
/** 숫자나 기호가 섞였으면 비밀로 본다. 숫자가 든 낱말(`vcPass2026` · `abc123.def456`)은 코드 이름 꼴이어도 가린다. `120k` 같은 수량은 아니다. */
const trim = (v) => v.replace(/[)\]}*_.:,;|<>]{1,200}$/, '');
const looksSecret = (v) => {
  const w = trim(v); if (CODE.test(v) && v.startsWith('<')) return false;
  if (w.length < 4 || PLAIN.test(w) || !/[A-Za-z]/.test(w) || !(hasDigit(w) || hasMark(w)) || /^\d[\d.]{0,12}[A-Za-z%]{1,3}$/.test(w)) return false;
  return hasDigit(w) && /^[\w$.]+$/.test(w) && !ALGO.test(w) && !/^v?\d+(?:\.\d+)+$/i.test(w) ? true : !CODE.test(w);
};
/** '비밀번호:' 바로 뒤의 값 — 숫자만 · 글자만이어도 가린다. */
const afterPassword = (v0, v = trim(v0)) => !(CODE.test(v0) && v0.startsWith('<')) && !/^#?\d[\d-]{0,10}\]\]/.test(v0) && (looksSecret(v) || (/^[\x21-\x7e]{4,}$/.test(v) && !PLAIN.test(v) && !CODE.test(v)) || /^\d{4,}$/.test(v) || (/^[a-z]{4,}$/.test(v) && !PLAIN.test(v)));
/** 쌍점 · 등호 없이 이름 뒤에 온 값('암호는 값' · 'pw 값') — 글자와 숫자가 섞인 6자 이상만. 판 번호 · 수량 · 파일 이름은 아니다. */
const strict = (v) => { const w = trim(v.replace(/[가-힣(].{0,200}$/, '')); return w.length >= 6 && /[A-Za-z]/.test(w) && hasDigit(w) && looksSecret(w) && !/[\w-]\.[a-z]{1,5}(?::[\d~-]+)?$/i.test(w); };
const named = (test) => (m, a, v) => (test(v) ? `${a}[가림]` : m);
const RULES = [
  [/-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----[\s\S]{0,12000}?(?:-----END [A-Z ]{0,30}PRIVATE KEY-----|$)/g, () => '[가림: 개인 키]'],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,255}|github_pat_\w{20,255}|glpat-[\w-]{16,64})/g, () => '[가림: GitHub 토큰]'],
  [/\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,255}/g, () => '[가림: API 키]'],
  [/\b(?:npm_[A-Za-z0-9]{30,64}|hf_[A-Za-z0-9]{30,64}|[sr]k_(?:live|test)_[A-Za-z0-9]{16,128}|dckr_pat_[\w-]{20,64}|ya29\.[\w-]{20,400})/g, () => '[가림: API 키]'],
  [/\b(?:ntn_[A-Za-z0-9]{20,100}|secret_[A-Za-z0-9]{30,100})/g, () => '[가림: 노션 키]'],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, () => '[가림: AWS 키]'],
  [/\bAIza[\w-]{30,60}/g, () => '[가림: Google 키]'],
  [/\bxox[abeprs]-[\w-]{10,255}|\bhooks\.slack\.com\/services\/[\w/]{20,120}/g, () => '[가림: Slack 토큰]'],
  [/\beyJ[\w-]{8,2000}\.[\w-]{8,4000}(?:\.[\w-]{0,1000})?/g, () => '[가림: 로그인 토큰]'],
  [/(\b[a-z][a-z0-9+.-]{1,15}:\/\/[^/\s:@'"`]{0,80}):[^/\s@'"`]{1,200}@/gi, (m, a) => `${a}:[가림]@`],
  [/(\b(?:Bearer|Basic)\s{1,3})([A-Za-z0-9._~+/=-]{16,2000})/gi, (m, a, v) => (hasDigit(v) ? `${a}[가림]` : m)],
  // 명령줄: curl -u 이름:값 · sshpass -p 값 · --password 값
  [/((?:^|\s)(?:-u|--user|--proxy-user)[ =]{1,3}["']?[^\s:"'`]{1,80}:)([^\s"'`]{1,200})/g, (m, a) => `${a}[가림]`],
  [/(\bsshpass\s{1,3}-p\s{0,3}["']?)([^\s"'`]{1,200})/g, (m, a) => `${a}[가림]`],
  [/(--(?:[a-z]{1,20}-)?(?:password|passwd|pass|token|secret|api-key)[ =]{1,3}["']?)([^\s"'`-][^\s"'`]{3,200})/gi, (m, a, v) => (/^[$<{[]/.test(v) || PLAIN.test(v) ? m : `${a}[가림]`)],
  [/(\b(?:mysql|mysqldump|mysqladmin|mariadb)\b[^\n]{0,200}?\s-p)([^\s"'`]{3,200})/g, (m, a) => `${a}[가림]`],
  // 빈칸이 든 값은 따옴표가 있을 때만 끝을 안다.
  [new RegExp(`(${NAME}\\\\?["']?[ \\t]{0,3}[:=][ \\t]{0,3}\\\\?(["']))([^"'\\n\\\\]{4,200})(?=\\\\?\\2)`, 'gi'), (m, a, q, v) => (/\s/.test(v) && looksSecret(v.replace(/\s+/g, '')) ? `${a}[가림]` : m)],
  // 한글로 적은 비밀번호: '비밀번호: 값' · '비밀번호는 값' · '비밀번호 값' · 표의 '| 비밀번호 | 값 |'
  [new RegExp(`(${KO}${DECO}(?:는|은|이|가|를|을)?${DECO}(?:[:=|]|[:=]>)${DECO})${VALUE}`, 'g'), named(afterPassword)],
  [new RegExp(`(${KO}${DECO}(?:는|은|이|가|를|을)?[ \\t]{1,3}${DECO})${VALUE}`, 'g'), named((v) => looksSecret(v) || /^\d{6,}$/.test(v))],
  // 그 밖의 이름이 붙은 값. 값에 숫자나 기호가 섞였을 때만 — `password: string` 같은 설명까지 가리면 글을 못 읽는다.
  [new RegExp(`((?:^|[^A-Za-z가-힣])[\\w-]{0,40}?${NAME}${DECO}(?:는|은|이|가)?${DECO}[:=|]${DECO})${VALUE}`, 'gim'), named(looksSecret)],
  [new RegExp(`((?:^|[^A-Za-z])[A-Z0-9_]{0,40}(?:PASS|PASSWORD|SECRET|TOKEN|_KEY)${DECO}=${DECO})${VALUE}`, 'gm'), named((v) => afterPassword(v))],
  [new RegExp(`((?:^|[^A-Za-z])[A-Z0-9_]{0,40}_(?:KEY|PASS|PW)${DECO}:${DECO})${VALUE}`, 'gm'), named(looksSecret)],
  // 쌍점 없이 · 줄을 바꿔 적은 값
  [new RegExp(`(\\b(?:password|passwd|passphrase|pwd|pw|token|secret)(?:[ \\t]{1,3}(?:is|was))?[ \\t]{1,3}${DECO})${VALUE}`, 'gi'), named(strict)],
  [new RegExp(`((?:암호|토큰|시크릿)(?:는|은|이|가|를|을)?[ \\t]{1,3}${DECO})${VALUE}`, 'g'), named(strict)],
  [new RegExp(`(${NAME}${DECO}[:=]?${DECO}\\n{1,2}[ \\t>*+\`"'-]{0,8})${VALUE}(?=[\`"'*]{0,4}[ \\t]{0,20}$)`, 'gim'), named(strict)],
];

/** @returns {{ text: string, hidden: number }} */
export function redact(input) {
  let text = String(input ?? ''); let hidden = 0;
  for (const [re, fn] of RULES) text = text.replace(re, (...a) => { const out = fn(...a); if (out !== a[0]) hidden += 1; return out; });
  return { text, hidden };
}

const SOURCE_EXT = /\.(?:m?[jt]sx?|cjs|py|sh|ps1|bat|md|css|html?|svg|go|java|cs|rb|vue)$/i;
const SECRET_FILE = /^(?:\.env.*|.*\.env|.*\.(?:pem|key|p12|pfx|jks|kdbx|ppk|crt|cer|der|p8|tfstate(?:\.backup)?|ovpn|sqlite3?|db|ndjson)|id_(?:rsa|ed25519|ecdsa|dsa).*|.*\.(?:tfvars|conf|cnf|ini|sql|dump|bak)|g?shadow|settings\.local\.json|[._](?:npmrc|netrc|pgpass|htpasswd|git-credentials|pypirc)|kubeconfig.*|authorized_keys|known_hosts)$/i;
const SECRET_WORD = /(?:secret|passw|passphrase|credential|token|api[-_]?key|ssh[-_]?key|private|비밀번호|비번|계정)/i;
// 접속 계정이 든 포탈 설정(대표만) — 목록을 못 읽은 때에도 막는다.
const LOGIN_FILE = /^(?:vcenters?|users|auth|agents|collectors|datacenters|idrac|nsx|hyperv|horizon|mail|llm|bareos|veeam|(?:storage|sanswitch|pdu)-devices|cvp-servers|gpu-(?:guest|physical)|curuser-settings|guest-scans|central-[\w-]+|service-map|server-info)(?:[-_. (].*)?\.(?:json|txt|csv|ya?ml|xlsx?)$/i;
// 문서라도 이름이 접속 정보라고 말하는 것 — `접속정보.md` · `passwords.md`
const SECRET_DOC = /(?:비밀번호|비번|패스워드|접속[ _-]?정보|계정[ _-]?(?:정보|목록))|^(?:passwords?|credentials?|secrets?|accounts?|logins?)\.(?:md|html?|svg|css)$/i;
const SECRET_DIR = /(?:^|\/)(?:config|configs|secrets?|credentials?|certs?|keys?|backups?|\.ssh|\.aws|\.kube|\.gnupg|\.docker)\//i;

/**
 * 내용을 노트에 옮기지 않는 파일(이름만 적는다).
 * known = 포탈이 쓰는 설정 파일 이름(docs/CONFIG-FILES.md) — 접속 정보가 든 `vcenters.json` · `users.json` 을 다른 폴더에 복사해 둔 것까지 막는다.
 */
export function isSecretFile(p, known = new Set()) {
  // 사본의 꼬리(`.bak` · `.old` · `~` …)를 떼고 본다 — `vcenters.json.bak` 도 vcenters.json 이다.
  const base = p.slice(p.lastIndexOf('/') + 1).normalize('NFC').replace(/(?:\.(?:bak|old|orig|save|swp|tmp|copy|\d{1,8})|~){1,4}$/i, '');
  if (SECRET_FILE.test(base) || SECRET_DOC.test(base)) return true;
  if (SOURCE_EXT.test(base)) return false;
  return SECRET_WORD.test(base) || LOGIN_FILE.test(base) || SECRET_DIR.test(p) || known.has(base) || /(?:^|-)(?:key|secret)$/i.test(base);
}

/** docs/CONFIG-FILES.md → 설정 파일 이름. */
export const configNames = (md) => new Set([...String(md || '').matchAll(/`([\w.-]{3,80})`/g)].map((m) => m[1]).filter((n) => /\.(?:json|db|ndjson|txt|conf|env|pem)$/.test(n) && !/^(?:package|package-lock|index|release-notes)\.json$/.test(n)));
