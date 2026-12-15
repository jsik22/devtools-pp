// 낱말 묶음. apix 의 words.json 가운데 탐지가 쓰는 것을 옮겼다.
// 낱말은 코드에 흩지 않고 여기에 모은다. 순수: chrome 도 DOM 도 부르지 않는다.
//
// 묶음은 두 꼴이다. 목록(글의 배열)과, exact·contains·suffix·regex·except 를 가진 것.
// 뒤의 꼴은 keyMatches 로 견준다. 낱말은 모두 normKey 를 거친 꼴(소문자, 기호 없음)로 적는다.

export const WORDS = {
  login_pin: { exact: ['pin', 'pinno', 'pincode', 'pinnum', 'pinnumber', 'userpin', 'loginpin', 'simplepin'] },
  name_keys: ['name', 'nm', 'usernm', 'username', 'mbernm', 'mbername', 'emplyrnm', 'kornm', 'korname', 'fullname',
    'realname', 'custnm', 'customername', 'applcntnm', 'wrternm', 'chargernm', '성명', '이름'],
  name_labels: ['성명', '이름'],
  address_labels: ['주소', '자택주소', '집주소', '도로명주소', '지번주소', '상세주소', '기본주소', '주소지', '거주지', '배송지',
    '배송지주소', '수령지', '직장주소', '회사주소', '자택', '본적', '등록기준지'],
  birth_labels: ['생년월일', '생일'],
  address_keys: ['addr', 'address', 'adres', 'detailaddr', 'detailaddress', 'detailadres', 'homeaddr', 'homeaddress',
    'roadaddr', 'roadaddress', 'rdnmadr', 'lnmadr', 'addr1', 'addr2', 'address1', 'address2', '주소'],
  birth: { contains: ['birth', 'brth'], exact: ['dob', '생년월일'] },
  password: {
    contains: ['password', 'passwd', 'pswd', 'passphrase', 'passcode', '비밀번호', '암호', '패스워드'],
    suffix: ['pwd', 'pw'],
    exact: ['pass'],
    regex: [
      /(?:pw|pwd|pass)(?:\d+|re|chk|check|cnfm|cnfrm|confirm|conf|new|old|org|cur|current|again|repeat|retype|verify)$/,
      /(?:user|usr|login|lgn|logon|mbr|mber|member|admin|adm|mgr|emp|acct|account|cust|my|new|old|cur|current|confirm|re|chk)pass$/,
    ],
    except: ['passport', '암호화'],
  },
  secret: { contains: ['secret', 'apikey', 'accesskey', 'privatekey', 'salt'] },
  token: { contains: ['token'], exact: ['jwt', 'sessionid', 'jsessionid'] },
  csrf: { contains: ['csrf', 'xsrf'] },
  rrn_keys: { contains: ['jumin', 'ihidnum', 'rrn', 'resno', 'residentno', 'ssn', '주민'] },
  phone_keys: { contains: ['tel', 'phone', 'mobile', 'mbtlnum', 'hp', 'fax'] },
  // 비밀값을 설명하는 키의 끝말(tokenType, passwordChangeDate). 값이 비밀값이 아니다
  meta_suffix: ['type', 'date', 'dt', 'time', 'pnttm', 'at', 'yn', 'cnt', 'count', 'len', 'length', 'policy', 'status',
    'sttus', 'hint', 'url', 'uri', 'link', 'page', 'msg', 'message', 'error', 'rule', 'regex', 'pattern', 'min', 'max',
    'enabled', 'required', 'strength', 'level', 'label', 'name', 'nm', 'field', 'id', 'expire', 'expired', 'expires',
    'expiry', 'expiresin', 'ttl', 'format', 'mode', 'header', 'param', 'prefix'],
  stack_words: ['org.springframework', 'egovframework.com', 'javax.servlet.ServletException',
    'java.lang.NullPointerException', 'com.mysql.jdbc', 'oracle.jdbc', 'org.apache.ibatis', 'java.sql.SQLException',
    'Traceback (most recent call last)'],
  internal_tlds: ['local', 'internal', 'corp', 'lan', 'intra'],
  session_cookies: { contains: ['sess', 'token', 'auth'], suffix: ['sid'] },
  nav_keys: { contains: ['page', 'menu'] },
  // ── 아래는 Crawl 이 쓴다 ──
  // 기능을 가르는 매개변수(값까지 봐야 무슨 요청인지 안다)와 화면의 종류를 가르는 매개변수
  dispatch_params: ['cmd', 'command', 'action', 'act', 'method', 'mode', 'proc', 'job', 'task', 'op', 'oper', 'operation', 'event'],
  kind_params: ['menuno', 'menuid', 'menucd', 'menuseq', 'menu', 'mid', 'bbsid', 'bbscd', 'boardid', 'boardcd', 'brdid', 'botable', 'category', 'cate', 'tab', 'gubun', 'type', 'kind', 'section', 'pageid', 'siteid', 'code'],
  // 이름에 든 읽기·쓰기 꼴의 말. 추측 꼬리표(read? / write?)에만 쓴다
  write_words: ['delete', 'del', 'remove', 'destroy', 'drop', 'erase', 'update', 'modify', 'edit', 'change', 'set', 'save', 'insert', 'add', 'create', 'regist', 'register', 'write', 'send', 'submit', 'upload', 'import', 'approve', 'reject', 'cancel', 'confirm', 'apply', 'pay', 'purchase', 'transfer', 'reset', 'lock', 'unlock', 'enable', 'disable', 'grant', 'revoke', 'merge', 'move', 'copy', 'exec', 'execute'],
  read_words: ['select', 'list', 'search', 'view', 'get', 'query', 'retrieve', 'fetch', 'show', 'detail', 'inqire', 'lookup', 'exists', 'load', 'tree', 'combo', 'paging', 'autocomplete', 'stats', 'statistics', 'chart'],
  // 화면이 아니라 파일인 주소의 확장자
  skip_ext: ['pdf', 'zip', 'hwp', 'hwpx', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'csv', 'txt', 'jpg', 'jpeg', 'png', 'gif', 'bmp', 'svg', 'ico', 'webp', 'css', 'js', 'map', 'woff', 'woff2', 'ttf', 'mp3', 'mp4', 'avi', 'mov', 'exe', 'msi', 'apk', 'dmg', 'iso', 'tar', 'gz', '7z', 'rar'],
  // 화면(문서)을 내주는 주소의 확장자. 스크립트에서 뽑은 주소를 page 와 api 로 가를 때 쓴다
  page_ext: ['do', 'jsp', 'jspx', 'php', 'asp', 'aspx', 'action', 'cgi', 'html', 'htm'],
  // 누르거나 열면 세션이 끊기거나 무엇이 지워질 수 있는 말. word: 낱말이 통째로 같을 때, last: 끝 낱말일 때만(drop-down, exit-intent 는 아니다),
  // korean: 들어 있기만 하면
  danger_words: {
    word: ['logout', 'logoff', 'signout', 'signoff', 'withdraw', 'withdrawal', 'secede', 'secession', 'unregister', 'delete', 'del', 'remove', 'destroy', 'erase', 'deactivate'],
    last: ['exit', 'quit', 'drop'],
    korean: ['로그아웃', '탈퇴', '나가기', '접속종료', '세션종료', '삭제', '제거', '초기화', '해지', '폐기'],
  },
  // 응답에 실려 오는 권한·내부용 꼴의 이름
  internal_keys: {
    contains: ['role', 'admin', 'permission', 'privilege', 'authorit', 'superuser', 'internal', 'debug', 'memo'],
    exact: ['auth', 'authyn', 'authcd', 'authcode', 'authlevel', 'perm', 'perms', 'grade', 'level', 'ip', 'ipaddr',
      'ipaddress', 'regip', 'loginip', 'lastloginip', 'clientip', 'remoteip', 'userip', 'accessip'],
  },
  // 요청이 스스로 보내면 안 되는 꼴의 이름(권한, 금액)
  trust_keys: {
    contains: ['role', 'admin', 'price', 'amount', 'discount', 'permission', 'privilege', 'authorit'],
    exact: ['auth', 'authcd', 'authcode', 'authlevel', 'grade', 'level', 'point', 'balance', 'paid', 'approved',
      'verified'],
  },
};

// 키 이름을 견줄 꼴로 바꾼다. 소문자로 바꾸고 영문·숫자·한글만 남긴다(login_Pwd → loginpwd).
export function normKey(name) {
  return String(name ?? '').toLowerCase().replace(/[^0-9a-z가-힣]/g, '');
}

// 키 이름이 낱말 묶음에 걸리는가. except 의 말이 들었으면 아니다.
export function keyMatches(group, name) {
  const spec = WORDS[group];
  const key = normKey(name);
  if (!key || (spec.except || []).some((w) => key.includes(w))) return false;
  return (spec.exact || []).includes(key)
    || (spec.contains || []).some((w) => key.includes(w))
    || (spec.suffix || []).some((w) => key.endsWith(w))
    || (spec.regex || []).some((re) => re.test(key));
}
