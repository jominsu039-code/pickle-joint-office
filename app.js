/* 합동 비서실 — 화면과 실시간 연결
   · 무료 Firebase Realtime Database(REST + SSE)를 쓰고, 설정이 없으면 브라우저 안 데모로 동작합니다.
   · 같은 페이지를 연 탭끼리는 BroadcastChannel로 상태를 맞춥니다.
   · 화면은 전부 DOM API로 만들고, 바깥에서 온 값은 textContent로만 넣습니다. */
(function () {
  'use strict';

  var CONFIG_URL = 'config/firebase-config.json';
  var SEED_URL = 'data/office-seed.json';
  var DEMO_KEY = 'jointOfficeDemo3';
  var CHANNEL_NAME = 'joint-office-live';
  var MAX_FEED = 40;

  var STATUS_META = {
    working: { label: '작업 중', tone: 'work' },
    meeting: { label: '회의 중', tone: 'meet' },
    idle: { label: '대기', tone: 'idle' },
    offline: { label: '오프라인', tone: 'off' }
  };

  var COLUMNS = [
    { key: 'queued', label: '요청' },
    { key: 'doing', label: '진행 중' },
    { key: 'done', label: '완료' }
  ];

  var KIND_LABEL = {
    meeting: '회의',
    work: '작업',
    lounge: '휴식',
    note: '쪽지',
    archive: '보관'
  };

  var DEFAULT_ROOMS = {
    meeting: { name: '회의실', kind: 'meeting', x: 3, y: 3, w: 44, h: 48 },
    'work-a': { name: '작업실 A', kind: 'work', owner: 'sudaeng', x: 50, y: 3, w: 47, h: 29 },
    'work-b': { name: '작업실 B', kind: 'work', owner: 'rafael', x: 50, y: 35, w: 47, h: 29 },
    lounge: { name: '라운지', kind: 'lounge', x: 3, y: 54, w: 44, h: 18 },
    note: { name: '쪽지함', kind: 'note', x: 3, y: 74, w: 21, h: 23 },
    archive: { name: '기록실', kind: 'archive', x: 27, y: 74, w: 20, h: 23 },
    server: { name: '서버실', kind: 'archive', x: 50, y: 66, w: 47, h: 31 }
  };

  var FALLBACK_SEED = {
    meta: { schemaVersion: 1, updatedAt: 1795791600000, rooms: DEFAULT_ROOMS },
    assistants: {
      sudaeng: {
        id: 'sudaeng', name: '수댕이', glyph: 'ㅅ', color: 'plum', material: '기본',
        owner: '박준아', ownerHandle: '@parkjuna2', role: '박준아 님의 개인 비서',
        homeRoom: 'work-a', room: 'work-a', status: 'working', task: '', updatedAt: 1795791600000
      },
      rafael: {
        id: 'rafael', name: '라파엘', glyph: 'ㄹ', color: 'teal', material: '매트',
        owner: '조민수', ownerHandle: '@chominsu37', role: '조민수 님의 개인 비서',
        homeRoom: 'work-b', room: 'work-b', status: 'idle', task: '', updatedAt: 1795791600000
      }
    },
    tasks: {}, meetings: {}, log: {}, notes: {}
  };

  var state = emptyState();
  var store = null;
  var sheetCtx = null;
  var lastTrigger = null;
  var status = { state: 'loading', host: '', root: '', mode: 'loading', seen: 0, detail: '' };
  var meetingTimer = null;

  /* ── 작은 도우미 ───────────────────────── */

  function $(id) {
    return document.getElementById(id);
  }

  function h(tag, props, kids) {
    var node = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach(function (key) {
        var val = props[key];
        if (val === null || val === undefined || val === false) return;
        if (key === 'text') node.textContent = val;
        else if (key === 'class') node.className = val;
        else if (key === 'on') {
          Object.keys(val).forEach(function (ev) { node.addEventListener(ev, val[ev]); });
        } else if (key === 'dataset') {
          Object.keys(val).forEach(function (k) { node.dataset[k] = val[k]; });
        } else if (key === 'style') node.setAttribute('style', val);
        else node.setAttribute(key, val === true ? '' : String(val));
      });
    }
    append(node, kids);
    return node;
  }

  function append(node, kids) {
    if (kids === null || kids === undefined) return;
    if (Array.isArray(kids)) {
      kids.forEach(function (k) { append(node, k); });
      return;
    }
    if (kids instanceof Node) node.appendChild(kids);
    else node.appendChild(document.createTextNode(String(kids)));
  }

  function clear(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
  }

  function uid(prefix) {
    return (prefix || 'x') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
  }

  function values(map) {
    if (!map) return [];
    return Object.keys(map).map(function (k) { return map[k]; }).filter(Boolean);
  }

  function oneLine(text, max) {
    var s = String(text === null || text === undefined ? '' : text).replace(/\s+/g, ' ').trim();
    if (max && s.length > max) s = s.slice(0, max - 1) + '…';
    return s;
  }

  function statusOf(id) {
    var a = state.assistants && state.assistants[id];
    var key = a && STATUS_META[a.status] ? a.status : 'idle';
    return STATUS_META[key];
  }

  function rooms() {
    var meta = state.meta || {};
    return meta.rooms && Object.keys(meta.rooms).length ? meta.rooms : DEFAULT_ROOMS;
  }

  function noteCount() {
    var n = values(state.notes).length;
    return n ? '쪽지 ' + n + '장' : '비어 있음';
  }

  function liveMeeting() {
    var list = values(state.meetings);
    for (var i = 0; i < list.length; i += 1) {
      if (list[i].status === 'live') return list[i];
    }
    return null;
  }

  function nextMeeting() {
    var now = Date.now();
    var list = values(state.meetings).filter(function (m) { return m.status === 'scheduled' && Number(m.at) > now - 3600000; });
    list.sort(function (a, b) { return Number(a.at) - Number(b.at); });
    return list[0] || null;
  }

  function clockTime(ms) {
    if (!ms) return '';
    try {
      return new Date(ms).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
    } catch (err) {
      return '';
    }
  }

  function dayTime(ms) {
    if (!ms) return '';
    try {
      return new Date(ms).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' });
    } catch (err) {
      return '';
    }
  }

  function ago(ms) {
    var t = Number(ms) || 0;
    if (!t) return '기록 없음';
    var diff = Date.now() - t;
    if (diff < 0) return '곧';
    if (diff < 60000) return '방금';
    if (diff < 3600000) return Math.round(diff / 60000) + '분 전';
    if (diff < 86400000) return Math.round(diff / 3600000) + '시간 전';
    return Math.round(diff / 86400000) + '일 전';
  }

  function elapsed(ms) {
    var t = Number(ms) || Date.now();
    var diff = Math.max(0, Date.now() - t);
    var min = Math.floor(diff / 60000);
    var hour = Math.floor(min / 60);
    var pad = function (n) { return n < 10 ? '0' + n : String(n); };
    if (hour > 0) return hour + ':' + pad(min % 60);
    return pad(min) + ':' + pad(Math.floor((diff % 60000) / 1000));
  }

  /* ── 토큰·문자 ─────────────────────────── */

  function critterNode(a, size) {
    var tpl = $('tpl-critter');
    var svg = tpl.content.firstElementChild.cloneNode(true);
    var glyph = svg.querySelector('.critter__glyph');
    if (glyph) glyph.textContent = a && a.glyph ? a.glyph : '·';
    var wrap = h('span', {
      'class': 'critter',
      dataset: { color: (a && a.color) || 'plum', material: (a && a.material) || '기본' },
      'aria-hidden': 'true'
    }, svg);
    if (size) {
      wrap.setAttribute('style', 'width:' + size + 'px;height:' + Math.round(size * 1.06) + 'px');
    }
    return wrap;
  }

  function statusPill(id) {
    var meta = statusOf(id);
    return h('span', { 'class': 'pill pill--' + meta.tone }, [
      h('span', { 'class': 'pill__dot', 'aria-hidden': 'true' }),
      meta.label
    ]);
  }

  /* ── 상태 저장소 ───────────────────────── */

  function emptyState() {
    return { meta: {}, assistants: {}, tasks: {}, meetings: {}, log: {}, notes: {} };
  }

  function normalize(raw) {
    var base = emptyState();
    var src = raw && typeof raw === 'object' ? raw : {};
    ['meta', 'assistants', 'tasks', 'meetings', 'log', 'notes'].forEach(function (key) {
      var val = src[key];
      if (val && typeof val === 'object') base[key] = val;
    });
    return base;
  }

  function setPath(root, path, value) {
    var parts = String(path).split('/').filter(Boolean);
    var node = root;
    for (var i = 0; i < parts.length - 1; i += 1) {
      var key = parts[i];
      if (!node[key] || typeof node[key] !== 'object') node[key] = {};
      node = node[key];
    }
    var last = parts[parts.length - 1];
    if (value === null || value === undefined) delete node[last];
    else node[last] = value;
    return root;
  }

  function seedClone(seed) {
    var copy = JSON.parse(JSON.stringify(seed));
    var delta = Date.now() - (Number(copy.meta && copy.meta.updatedAt) || Date.now());
    function shift(ms) {
      var n = Number(ms);
      return n ? n + delta : n;
    }
    values(copy.assistants).forEach(function (a) { a.updatedAt = shift(a.updatedAt) || Date.now(); });
    values(copy.tasks).forEach(function (t) { t.createdAt = shift(t.createdAt); t.updatedAt = shift(t.updatedAt); });
    values(copy.meetings).forEach(function (m) {
      if (Number(m.at) && Number(m.at) < Date.now()) m.at = shift(m.at);
      m.createdAt = shift(m.createdAt);
    });
    values(copy.log).forEach(function (l) { l.at = shift(l.at); });
    values(copy.notes).forEach(function (n) { n.at = shift(n.at); });
    copy.meta = copy.meta || {};
    copy.meta.updatedAt = Date.now();
    return copy;
  }

  function loadDemo() {
    try {
      var raw = localStorage.getItem(DEMO_KEY);
      if (!raw) return null;
      return normalize(JSON.parse(raw));
    } catch (err) {
      return null;
    }
  }

  function createDemoStore(seed) {
    var data = loadDemo() || seedClone(seed);
    var listeners = [];
    var channel = null;
    try {
      if (typeof BroadcastChannel === 'function') channel = new BroadcastChannel(CHANNEL_NAME);
    } catch (err) {
      channel = null;
    }
    function notify() {
      listeners.forEach(function (fn) { fn(data); });
    }
    function save() {
      try {
        localStorage.setItem(DEMO_KEY, JSON.stringify(data));
      } catch (err) {
        /* 저장 공간이 막혀도 화면은 계속 쓴다 */
      }
      notify();
      if (channel) channel.postMessage({ type: 'state', state: data });
    }
    if (channel) {
      channel.addEventListener('message', function (ev) {
        var msg = ev.data || {};
        if (msg.type === 'state' && msg.state) {
          data = normalize(msg.state);
          notify();
        }
      });
    }
    return {
      mode: 'demo',
      start: function (onData, onStatus) {
        listeners.push(onData);
        onData(data);
        onStatus({ state: 'demo', detail: '이 브라우저에만 저장' });
      },
      set: function (path, value) {
        setPath(data, path, value);
        save();
      },
      stop: function () {
        if (channel) channel.close();
      }
    };
  }

  function createFirebaseStore(cfg) {
    var base = String(cfg.databaseURL || '').replace(/\/+$/, '');
    var root = String(cfg.rootPath || '/jointOffice').trim().replace(/\/+$/, '');
    if (root.charAt(0) !== '/') root = '/' + root;
    var auth = cfg.databaseAuth ? 'auth=' + encodeURIComponent(cfg.databaseAuth) : '';
    var data = emptyState();
    var listeners = [];
    var source = null;

    function endpoint(path, streaming) {
      var params = streaming ? auth : (auth ? auth + '&print=silent' : 'print=silent');
      return base + root + (path ? '/' + path : '') + '.json' + (params ? '?' + params : '');
    }

    function emit() {
      listeners.forEach(function (fn) { fn(data); });
    }

    function readPayload(ev) {
      try {
        return JSON.parse(ev.data);
      } catch (err) {
        return null;
      }
    }

    function handlePut(ev) {
      var payload = readPayload(ev);
      if (!payload) return;
      var path = String(payload.path || '/').replace(/^\//, '');
      if (!path) data = normalize(payload.data);
      else setPath(data, path, payload.data);
      status.seen = Date.now();
      status.state = 'live';
      emit();
      paintLive();
    }

    function handlePatch(ev) {
      var payload = readPayload(ev);
      if (!payload || !payload.data) return;
      var prefix = String(payload.path || '/').replace(/^\//, '');
      Object.keys(payload.data).forEach(function (key) {
        var path = prefix ? prefix + '/' + key : key;
        setPath(data, path, payload.data[key]);
      });
      status.seen = Date.now();
      status.state = 'live';
      emit();
      paintLive();
    }

    return {
      mode: 'live',
      host: base,
      start: function (onData, onStatus) {
        listeners.push(onData);
        onData(data);
        onStatus({ state: 'loading', mode: 'live', host: base });
        fetch(endpoint(''), { cache: 'no-store' })
          .then(function (res) {
            if (!res.ok) throw new Error('read ' + res.status);
            return res.json();
          })
          .then(function (json) {
            data = normalize(json);
            status.seen = Date.now();
            status.state = 'live';
            emit();
            paintLive();
          })
          .catch(function () {
            status.state = 'error';
            status.detail = '처음 상태를 받지 못했습니다';
            paintLive();
          });

        if (typeof EventSource !== 'function') {
          status.state = 'error';
          status.detail = '이 브라우저는 실시간 수신을 지원하지 않습니다';
          paintLive();
          return;
        }
        source = new EventSource(endpoint('', true));
        source.addEventListener('put', handlePut);
        source.addEventListener('patch', handlePatch);
        source.addEventListener('keep-alive', function () {
          status.seen = Date.now();
          if (status.state !== 'live') status.state = 'live';
        });
        source.addEventListener('error', function () {
          if (status.state === 'live') status.detail = '연결이 잠시 끊겼습니다. 다시 붙는 중';
          status.state = 'error';
          paintLive();
        });
        source.addEventListener('auth_revoked', function () {
          status.state = 'error';
          status.detail = '쓰기 권한이 만료되었습니다';
          paintLive();
        });
      },
      set: function (path, value) {
        setPath(data, path, value);
        emit();
        return fetch(endpoint(path), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(value)
        }).then(function (res) {
          if (!res.ok) throw new Error('write ' + res.status);
          status.seen = Date.now();
          status.state = 'live';
        });
      },
      stop: function () {
        if (source) source.close();
      }
    };
  }

  /* ── 쓰기 동작 ─────────────────────────── */

  function write(path, value) {
    if (!store) return Promise.resolve();
    var result;
    try {
      result = store.set(path, value);
    } catch (err) {
      showNotice('저장에 문제가 있어요. 잠시 뒤 다시 시도해 주세요.', true);
      return Promise.resolve();
    }
    if (result && typeof result.then === 'function') {
      result.catch(function () {
        showNotice('저장이 서버에 닿지 않았어요. 연결을 확인하고 다시 시도해 주세요.', true);
      });
    }
    return result;
  }

  function addLog(actor, kind, text) {
    var entry = { id: uid('log'), actor: actor, kind: kind, text: oneLine(text, 200), at: Date.now() };
    write('log/' + entry.id, entry);
  }

  function setAssistant(id, patch, logText) {
    var current = state.assistants[id] || {};
    var next = Object.assign({}, current, patch, { updatedAt: Date.now() });
    write('assistants/' + id, next);
    if (logText) addLog(id, 'status', logText);
  }

  function moveAssistant(id, dest, mode) {
    var patch = { room: dest };
    if (mode) patch.status = mode;
    setAssistant(id, patch, null);
  }

  /* ── 화면: 헤더·알림 ───────────────────── */

  function paintLive() {
    var pill = $('liveStatus');
    if (!pill) return;
    var text = pill.querySelector('.live__text');
    var label = '불러오는 중';
    var stateKey = 'loading';
    if (status.state === 'live') { label = '실시간 연결됨'; stateKey = 'live'; }
    else if (status.state === 'demo') { label = '데모 모드'; stateKey = 'demo'; }
    else if (status.state === 'error') { label = '연결 확인 필요'; stateKey = 'error'; }
    pill.dataset.state = stateKey;
    if (text) text.textContent = label;
    var host = $('connHost');
    if (host) host.textContent = status.host ? String(status.host) : '설정 없음 (데모)';
    var mode = $('connMode');
    if (mode) {
      mode.textContent = status.state === 'live'
        ? 'Firebase Realtime Database 연결됨'
        : status.state === 'error'
          ? '연결에 문제가 있어요' + (status.detail ? ' · ' + status.detail : '')
          : status.state === 'demo'
            ? '데모 모드 · 이 브라우저에만 저장'
            : '불러오는 중';
    }
    var path = $('connPath');
    if (path) path.textContent = status.root || (store && store.mode === 'live' ? '/jointOffice' : '브라우저 저장소');
    var seen = $('connSeen');
    if (seen) seen.textContent = status.seen ? ago(status.seen) : '-';
  }

  function showNotice(text, isError, sticky) {
    var box = $('notice');
    var label = $('noticeText');
    var action = $('noticeAction');
    if (!box || !label) return;
    label.textContent = text;
    box.hidden = false;
    if (action) action.hidden = !isError;
    if (!isError && !sticky) {
      window.setTimeout(function () {
        if (label.textContent === text) box.hidden = true;
      }, 6000);
    }
  }

  /* ── 화면: 히어로 ──────────────────────── */

  function renderHero() {
    var wrap = $('heroCrew');
    if (!wrap) return;
    var ids = Object.keys(state.assistants);
    if (!ids.length) {
      clear(wrap);
      append(wrap, h('p', { 'class': 'empty' }, '아직 등록된 비서가 없어요. data/office-seed.json을 확인해 주세요.'));
      return;
    }
    clear(wrap);
    ids.forEach(function (id) {
      var a = state.assistants[id];
      append(wrap, h('button', {
        type: 'button',
        'class': 'hero__card',
        'aria-label': a.name + ' 자세히 보기',
        on: { click: function (ev) { openPerson(id, ev.currentTarget); } }
      }, [
        critterNode(a, 40),
        h('span', { 'class': 'hero__who' }, [
          h('span', { 'class': 'hero__name' }, a.name),
          h('span', { 'class': 'hero__role' }, a.role || a.owner || '')
        ]),
        h('span', { 'class': 'hero__state' }, [
          statusPill(id),
          h('span', { 'class': 'hero__role' }, ago(a.updatedAt))
        ])
      ]));
    });
  }

  /* ── 화면: 오피스 맵 ───────────────────── */

  function renderMap() {
    var roomWrap = $('rooms');
    var peopleWrap = $('people');
    if (!roomWrap || !peopleWrap) return;
    var map = rooms();
    var meeting = liveMeeting();
    clear(roomWrap);
    Object.keys(map).forEach(function (key) {
      var r = map[key];
      var clickable = r.kind === 'meeting' || r.kind === 'note';
      var tag = clickable ? 'button' : 'div';
      var props = {
        'class': 'room room--' + r.kind + (clickable ? ' room--link' : '') + (meeting && r.kind === 'meeting' ? ' room--live' : ''),
        style: 'left:' + r.x + '%;top:' + r.y + '%;width:' + r.w + '%;height:' + r.h + '%;'
      };
      if (clickable) {
        props.type = 'button';
        props['aria-label'] = r.name + ' 자세히 보기';
        props.on = { click: function (ev) { openRoom(key, ev.currentTarget); } };
      }
      append(roomWrap, h(tag, props, [
        h('span', { 'class': 'room__name' }, r.name),
        h('span', { 'class': 'room__kind' }, KIND_LABEL[r.kind] || ''),
        r.kind === 'work' ? h('span', { 'class': 'room__furniture', 'aria-hidden': 'true' }, [
          h('span', { 'class': 'room__desk' }),
          h('span', { 'class': 'room__screen' })
        ]) : null,
        r.kind === 'meeting' ? h('span', { 'class': 'room__table', 'aria-hidden': 'true' }, [
          h('span', { 'class': 'room__seat' }),
          h('span', { 'class': 'room__seat' }),
          h('span', { 'class': 'room__seat' }),
          h('span', { 'class': 'room__seat' })
        ]) : null,
        r.kind === 'lounge' ? h('span', { 'class': 'room__sofa', 'aria-hidden': 'true' }) : null,
        r.kind === 'note' ? h('span', { 'class': 'room__count' }, noteCount()) : null
      ]));
    });

    clear(peopleWrap);
    var meetingIds = [];
    if (meeting) {
      if (meeting.host) meetingIds.push(meeting.host);
      (meeting.guests || []).forEach(function (g) { if (meetingIds.indexOf(g) < 0) meetingIds.push(g); });
    }
    Object.keys(state.assistants).forEach(function (id) {
      var a = state.assistants[id];
      var inMeeting = meetingIds.indexOf(id) >= 0;
      var roomId = inMeeting ? 'meeting' : (a.room || a.homeRoom || 'work-a');
      var r = map[roomId] || map['work-a'] || { x: 50, y: 50, w: 20, h: 20 };
      var offsetX = 0;
      if (inMeeting) {
        var idx = meetingIds.indexOf(id);
        offsetX = (idx - (meetingIds.length - 1) / 2) * 20;
      }
      var x = r.x + r.w / 2 + offsetX;
      var y = r.y + r.h * (inMeeting ? 0.56 : 0.63);
      var meta = statusOf(id);
      append(peopleWrap, h('button', {
        type: 'button',
        'class': 'person' + (inMeeting ? ' person--meeting' : ''),
        style: 'left:' + x + '%;top:' + y + '%;',
        'aria-label': a.name + ', ' + meta.label + (a.task ? ', ' + a.task : ''),
        on: { click: function (ev) { openPerson(id, ev.currentTarget); } }
      }, [
        h('span', { 'class': 'person__body' }, critterNode(a)),
        h('span', { 'class': 'person__tag' }, [
          h('span', { 'class': 'person__dot person__dot--' + meta.tone, 'aria-hidden': 'true' }),
          a.name
        ])
      ]));
    });

    var note = $('mapNote');
    if (note) {
      var next = nextMeeting();
      if (meeting) note.textContent = '회의실에서 ' + (meeting.title || '회의') + ' 진행 중';
      else if (next) note.textContent = '다음 회의 · ' + dayTime(next.at);
      else note.textContent = '자리를 누르면 자세히 볼 수 있어요';
    }
  }

  /* ── 화면: 구성원 ──────────────────────── */

  function renderCrew() {
    var wrap = $('crewList');
    if (!wrap) return;
    clear(wrap);
    var ids = Object.keys(state.assistants);
    if (!ids.length) {
      append(wrap, h('p', { 'class': 'empty' }, '구성원 정보가 아직 없어요.'));
      return;
    }
    ids.forEach(function (id) {
      var a = state.assistants[id];
      var task = oneLine(a.task, 120);
      append(wrap, h('article', { 'class': 'crew__card' }, [
        h('div', { 'class': 'crew__top' }, [
          h('button', {
            type: 'button',
            'class': 'critter-btn',
            'aria-label': a.name + ' 자세히 보기',
            on: { click: function (ev) { openPerson(id, ev.currentTarget); } }
          }, critterNode(a, 52)),
          h('div', { 'class': 'crew__id' }, [
            h('p', { 'class': 'crew__name' }, a.name),
            h('p', { 'class': 'crew__role' }, (a.role || '') + (a.owner ? ' · ' + a.owner : ''))
          ]),
          h('span', { 'class': 'hero__state' }, statusPill(id))
        ]),
        h('p', { 'class': 'crew__task' + (task ? '' : ' crew__task--empty') }, task || '아직 하는 일이 적혀 있지 않아요.'),
        h('div', { 'class': 'crew__meta' }, [
          h('span', null, '마지막 갱신 ' + ago(a.updatedAt)),
          h('span', null, (a.ownerHandle || '') + ' · ' + (a.material || '기본') + ' 질감')
        ]),
        h('div', { 'class': 'crew__actions' }, [
          h('button', {
            type: 'button',
            'class': 'btn btn--tiny',
            on: { click: function (ev) { openPerson(id, ev.currentTarget); } }
          }, '상태 바꾸기'),
          h('button', {
            type: 'button',
            'class': 'btn btn--tiny',
            on: { click: function (ev) { openNoteComposer(id, ev.currentTarget); } }
          }, '쪽지 보내기')
        ])
      ]));
    });
  }

  /* ── 화면: 작업 보드 ───────────────────── */

  function renderBoard() {
    var wrap = $('board');
    if (!wrap) return;
    var tasks = values(state.tasks);
    clear(wrap);
    var total = tasks.filter(function (t) { return t.status !== 'done'; }).length;
    var count = $('taskCount');
    if (count) count.textContent = total + '건 남음 · 완료 ' + (tasks.length - total) + '건';

    if (!tasks.length) {
      append(wrap, h('p', { 'class': 'empty', style: 'grid-column:1/-1' }, '아직 작업이 없어요. 위에 한 줄 적으면 작업실에 올라갑니다.'));
      return;
    }

    COLUMNS.forEach(function (col) {
      var items = tasks.filter(function (t) { return (t.status || 'queued') === col.key; });
      items.sort(function (a, b) { return (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0); });
      var colEl = h('div', { 'class': 'board__col' }, [
        h('div', { 'class': 'board__head' }, [
          h('p', { 'class': 'board__title' }, col.label),
          h('span', { 'class': 'board__count' }, items.length + '건')
        ])
      ]);
      if (!items.length) {
        append(colEl, h('p', { 'class': 'board__empty' }, col.key === 'done' ? '끝난 일이 모이는 자리예요.' : '아직 비어 있어요.'));
      }
      items.forEach(function (t) { append(colEl, taskCard(t)); });
      append(wrap, colEl);
    });
  }

  function taskCard(t) {
    var owner = state.assistants[t.owner] || { name: t.owner || '담당 없음' };
    var actions = [];
    if ((t.status || 'queued') === 'queued') {
      actions.push(h('button', {
        type: 'button', 'class': 'btn btn--tiny',
        on: { click: function () { setTaskStatus(t, 'doing'); } }
      }, '시작'));
    } else if (t.status === 'doing') {
      actions.push(h('button', {
        type: 'button', 'class': 'btn btn--tiny',
        on: { click: function () { setTaskStatus(t, 'done'); } }
      }, '완료'));
    } else {
      actions.push(h('button', {
        type: 'button', 'class': 'btn btn--tiny',
        on: { click: function () { setTaskStatus(t, 'doing'); } }
      }, '되돌리기'));
    }
    if (t.status !== 'done') {
      actions.push(h('button', {
        type: 'button', 'class': 'btn btn--tiny',
        on: { click: function () { setTaskStatus(t, 'queued'); } }
      }, '보류'));
    }
    return h('article', { 'class': 'task' + (t.status === 'done' ? ' task--done' : '') }, [
      h('p', { 'class': 'task__title' }, t.title || '(제목 없음)'),
      h('div', { 'class': 'task__meta' }, [
        h('span', { 'class': 'task__who', dataset: { who: t.owner || 'sudaeng' } }, [
          h('i', { 'aria-hidden': 'true' }),
          owner.name || '담당'
        ]),
        h('span', null, '· ' + ago(t.updatedAt || t.createdAt))
      ]),
      h('div', { 'class': 'task__actions' }, actions)
    ]);
  }

  function setTaskStatus(t, next) {
    var patch = Object.assign({}, t, { status: next, updatedAt: Date.now() });
    if (next === 'done') patch.doneAt = Date.now(); else delete patch.doneAt;
    write('tasks/' + t.id, patch);
    var ownerName = (state.assistants[t.owner] || {}).name || '담당';
    var label = next === 'done' ? '끝냈어요' : next === 'doing' ? '시작했어요' : '보류했어요';
    addLog(t.owner || 'sudaeng', 'task', ownerName + ' · ' + label + ': ' + (t.title || ''));
    if (next === 'doing' && state.assistants[t.owner]) {
      setAssistant(t.owner, { task: t.title || '', status: 'working' }, null);
    }
  }

  /* ── 화면: 회의실 ──────────────────────── */

  function renderMeeting() {
    var live = liveMeeting();
    var liveBox = $('meetLive');
    var idleBox = $('meetIdle');
    if (!liveBox || !idleBox) return;
    if (live) {
      liveBox.hidden = false;
      idleBox.hidden = true;
      var title = $('meetTitle');
      if (title) title.textContent = live.title || '회의';
      var meta = $('meetMeta');
      if (meta) {
        var names = [];
        if (live.host && state.assistants[live.host]) names.push(state.assistants[live.host].name);
        (live.guests || []).forEach(function (g) {
          if (state.assistants[g] && names.indexOf(state.assistants[g].name) < 0) names.push(state.assistants[g].name);
        });
        meta.textContent = (names.join(' · ') || '참석자 없음') + ' · ' + clockTime(live.startedAt || live.at) + ' 시작';
      }
      var agenda = $('meetAgenda');
      if (agenda) {
        clear(agenda);
        var list = Array.isArray(live.agenda) ? live.agenda : [];
        var done = live.agendaDone || {};
        if (!list.length) append(agenda, h('li', { 'class': 'board__empty' }, '안건 없이 시작한 회의예요.'));
        list.forEach(function (text, idx) {
          var on = Boolean(done[idx] || done[String(idx)]);
          append(agenda, h('li', null, h('button', {
            type: 'button', 'class': 'agenda__item', 'aria-pressed': on ? 'true' : 'false',
            on: { click: function () { toggleAgenda(live, idx, !on); } }
          }, [
            h('span', { 'class': 'agenda__check', 'aria-hidden': 'true' }, iconNode('tpl-check')),
            h('span', { 'class': 'agenda__text' }, text)
          ])));
        });
      }
      paintMeetingTimer(live);
    } else {
      liveBox.hidden = true;
      idleBox.hidden = false;
      var wrap = $('meetList');
      if (wrap) {
        clear(wrap);
        var upcoming = values(state.meetings).filter(function (m) { return m.status === 'scheduled'; });
        upcoming.sort(function (a, b) { return Number(a.at) - Number(b.at); });
        if (!upcoming.length) {
          append(wrap, h('li', { 'class': 'meet__empty' }, '예약된 회의가 없어요. 아래에서 안건을 정해 잡아 두면 두 사람이 같은 것을 봅니다.'));
        }
        upcoming.forEach(function (m) {
          var names = [];
          if (m.host && state.assistants[m.host]) names.push(state.assistants[m.host].name);
          (m.guests || []).forEach(function (g) { if (state.assistants[g]) names.push(state.assistants[g].name); });
          append(wrap, h('li', { 'class': 'meet__item' }, [
            h('div', { 'class': 'meet__itemMain' }, [
              h('p', { 'class': 'meet__itemTitle' }, m.title || '회의'),
              h('p', { 'class': 'meet__itemMeta' }, dayTime(m.at) + ' · ' + names.join(' · ') + ' · 안건 ' + (m.agenda || []).length + '개')
            ]),
            h('button', {
              type: 'button', 'class': 'btn btn--tiny',
              on: { click: function () { startMeeting(m); } }
            }, '회의 시작')
          ]));
        });
      }
    }
    var badge = $('meetBadge');
    if (badge) badge.hidden = !live;
    var note = $('meetingNote');
    if (note) note.textContent = live ? '회의록은 아래에 한 줄씩 쌓입니다' : '안건을 정해 두면 회의가 짧아져요';
  }

  function paintMeetingTimer(meeting) {
    var el = $('meetTimer');
    if (!el) return;
    el.textContent = elapsed(meeting.startedAt || meeting.at);
    if (meetingTimer) window.clearInterval(meetingTimer);
    meetingTimer = window.setInterval(function () {
      var live = liveMeeting();
      if (!live) {
        window.clearInterval(meetingTimer);
        meetingTimer = null;
        return;
      }
      el.textContent = elapsed(live.startedAt || live.at);
    }, 15000);
  }

  function iconNode(tplId) {
    var tpl = $(tplId);
    if (!tpl) return null;
    return tpl.content.firstElementChild.cloneNode(true);
  }

  /* ── 화면: 기록 ────────────────────────── */

  function renderFeed() {
    var wrap = $('feed');
    var empty = $('feedEmpty');
    if (!wrap) return;
    var list = values(state.log);
    list.sort(function (a, b) { return (Number(b.at) || 0) - (Number(a.at) || 0); });
    var shown = list.slice(0, MAX_FEED);
    clear(wrap);
    if (!shown.length) {
      wrap.hidden = true;
      if (empty) empty.hidden = false;
    } else {
      wrap.hidden = false;
      if (empty) empty.hidden = true;
      shown.forEach(function (item) {
        var actor = state.assistants[item.actor];
        append(wrap, h('li', { 'class': 'feed__item' }, [
          h('span', { 'class': 'feed__dot', dataset: { who: item.actor || 'sudaeng', kind: item.kind || 'status' }, 'aria-hidden': 'true' }),
          h('div', { 'class': 'feed__body' }, [
            h('p', { 'class': 'feed__text' }, item.text || ''),
            h('p', { 'class': 'feed__meta' }, [
              h('span', null, (actor && actor.name) || item.actor || '비서실'),
              h('span', null, kindLabel(item.kind)),
              h('span', null, clockTime(item.at) + ' · ' + ago(item.at))
            ])
          ])
        ]));
      });
    }
    var count = $('logCount');
    if (count) count.textContent = list.length ? list.length + '줄' : '';
  }

  function kindLabel(kind) {
    if (kind === 'task') return '작업';
    if (kind === 'meeting') return '회의';
    if (kind === 'note') return '쪽지';
    return '상태';
  }

  /* ── 화면: 연결 패널 ───────────────────── */

  function renderConn() {
    paintLive();
  }

  /* ── 시트 ──────────────────────────────── */

  function closeSheet() {
    var root = $('sheetRoot');
    if (root) clear(root);
    sheetCtx = null;
    document.documentElement.style.removeProperty('overflow');
    if (lastTrigger && typeof lastTrigger.focus === 'function') lastTrigger.focus();
    lastTrigger = null;
  }

  function openSheet(build, trigger) {
    var root = $('sheetRoot');
    if (!root) return;
    clear(root);
    lastTrigger = trigger || null;
    document.documentElement.style.overflow = 'hidden';
    var backdrop = h('button', {
      type: 'button',
      'class': 'sheet-backdrop',
      'aria-label': '창 닫기',
      tabindex: '-1',
      on: { click: closeSheet }
    });
    var panel = h('section', {
      'class': 'sheet',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': '상세'
    });
    append(panel, build());
    append(root, [backdrop, panel]);
    var focusable = panel.querySelector('button, input, textarea, select');
    if (focusable) focusable.focus();
  }

  function sheetHead(title, sub, extra) {
    return h('div', { 'class': 'sheet__head' }, [
      extra || null,
      h('div', { 'class': 'sheet__titleWrap' }, [
        h('p', { 'class': 'sheet__title' }, title),
        sub ? h('p', { 'class': 'sheet__sub' }, sub) : null
      ]),
      h('button', {
        type: 'button', 'class': 'icon-btn', 'aria-label': '닫기',
        on: { click: closeSheet }
      }, iconNode('tpl-close'))
    ]);
  }

  function openPerson(id, trigger) {
    var a = state.assistants[id];
    if (!a) return;
    openSheet(function () {
      sheetCtx = { type: 'person', id: id };
      var body = h('div', { 'class': 'sheet__body' });
      append(body, [
        sheetHead(a.name, (a.role || '') + (a.owner ? ' · ' + a.owner + ' 님' : ''), critterNode(a, 56)),
        h('div', { 'class': 'sheet__block' }, [
          h('p', { 'class': 'sheet__label' }, '지금 상태'),
          h('div', { 'class': 'seg', id: 'sheetStatus' }, statusButtons(id))
        ]),
        h('div', { 'class': 'sheet__block' }, [
          h('p', { 'class': 'sheet__label' }, '지금 하는 일'),
          h('input', {
            'class': 'field__input', id: 'sheetTask', type: 'text', maxlength: '80',
            value: a.task || '', placeholder: '한 줄로 적어 두세요'
          }),
          h('button', {
            type: 'button', 'class': 'btn btn--ghost', id: 'sheetTaskSave',
            on: { click: saveSheetTask }
          }, '상태에 적어 두기')
        ]),
        h('div', { 'class': 'sheet__block' }, [
          h('p', { 'class': 'sheet__label' }, '쪽지 보내기'),
          h('p', { 'class': 'sheet__note', id: 'sheetNoteWho' }, noteSenderLine(id)),
          h('textarea', {
            'class': 'field__input field__input--area', id: 'sheetNote', rows: '2', maxlength: '200',
            placeholder: '짧게 남겨 주세요'
          }),
          h('button', {
            type: 'button', 'class': 'btn btn--primary', id: 'sheetNoteSend',
            on: { click: function () { sendNote(id); } }
          }, '쪽지함에 넣기')
        ]),
        h('div', { 'class': 'sheet__block' }, [
          h('p', { 'class': 'sheet__label' }, '최근 기록'),
          h('div', { 'class': 'sheet__list', id: 'sheetRecent' }, recentFor(id))
        ])
      ]);
      return body;
    }, trigger);
  }

  function statusButtons(id) {
    var a = state.assistants[id] || {};
    return Object.keys(STATUS_META).map(function (key) {
      return h('button', {
        type: 'button', 'class': 'seg__item', 'aria-pressed': a.status === key ? 'true' : 'false',
        on: { click: function () { changeStatus(id, key); } }
      }, STATUS_META[key].label);
    });
  }

  function recentFor(id) {
    var list = values(state.log).filter(function (l) { return l.actor === id; });
    list.sort(function (a, b) { return (Number(b.at) || 0) - (Number(a.at) || 0); });
    if (!list.length) return [h('p', { 'class': 'board__empty' }, '아직 남긴 기록이 없어요.')];
    return list.slice(0, 3).map(function (l) {
      return h('p', { 'class': 'noteItem' }, [
        oneLine(l.text, 90),
        h('span', { 'class': 'noteItem__meta' }, clockTime(l.at) + ' · ' + kindLabel(l.kind))
      ]);
    });
  }

  function noteSenderLine(toId) {
    var other = Object.keys(state.assistants).filter(function (k) { return k !== toId; })[0];
    var from = (state.assistants[other] || {}).name || '다른 비서';
    var to = (state.assistants[toId] || {}).name || '비서';
    return from + ' → ' + to;
  }

  function refreshSheetStatus() {
    if (!sheetCtx) return;
    var box = $('sheetStatus');
    if (box && sheetCtx.type === 'person') {
      clear(box);
      statusButtons(sheetCtx.id).forEach(function (b) { append(box, b); });
    }
    var recent = $('sheetRecent');
    if (recent && sheetCtx.type === 'person') {
      clear(recent);
      recentFor(sheetCtx.id).forEach(function (n) { append(recent, n); });
    }
  }

  function changeStatus(id, key) {
    var a = state.assistants[id] || {};
    var dest = key === 'meeting' ? 'meeting' : (a.homeRoom || a.room || 'work-a');
    setAssistant(id, { status: key, room: dest }, (a.name || '비서') + ' 상태: ' + STATUS_META[key].label);
    refreshSheetStatus();
  }

  function saveSheetTask() {
    if (!sheetCtx) return;
    var input = $('sheetTask');
    if (!input) return;
    var text = oneLine(input.value, 80);
    var a = state.assistants[sheetCtx.id] || {};
    setAssistant(sheetCtx.id, { task: text }, text ? (a.name || '비서') + '가 맡은 일: ' + text : (a.name || '비서') + '가 맡은 일을 비웠어요');
  }

  function sendNote(toId) {
    var box = $('sheetNote');
    if (!box) return;
    var text = oneLine(box.value, 200);
    if (!text) {
      box.focus();
      return;
    }
    var from = Object.keys(state.assistants).filter(function (k) { return k !== toId; })[0] || 'sudaeng';
    var note = { id: uid('note'), from: from, to: toId, text: text, at: Date.now() };
    write('notes/' + note.id, note);
    var fromName = (state.assistants[from] || {}).name || '비서';
    var toName = (state.assistants[toId] || {}).name || '비서';
    addLog(from, 'note', fromName + ' → ' + toName + ': ' + text);
    box.value = '';
    showNotice('쪽지함에 넣었어요.');
  }

  function openNoteComposer(id, trigger) {
    openPerson(id, trigger);
    window.setTimeout(function () {
      var box = $('sheetNote');
      if (box) box.focus();
    }, 60);
  }

  function openRoom(key, trigger) {
    var room = rooms()[key] || DEFAULT_ROOMS[key];
    if (!room) return;
    openSheet(function () {
      sheetCtx = null;
      var here = Object.keys(state.assistants).filter(function (id) {
        var a = state.assistants[id];
        return (a.room || a.homeRoom) === key;
      });
      var body = h('div', { 'class': 'sheet__body' });
      append(body, sheetHead(room.name, KIND_LABEL[room.kind] || '구역'));
      if (room.kind === 'note') {
        var notes = values(state.notes);
        notes.sort(function (a, b) { return (Number(b.at) || 0) - (Number(a.at) || 0); });
        if (!notes.length) {
          append(body, h('p', { 'class': 'empty' }, '아직 쪽지가 없어요. 구성원 카드에서 쪽지 보내기를 누르면 여기에 쌓입니다.'));
        } else {
          var list = h('div', { 'class': 'sheet__list' });
          notes.slice(0, 12).forEach(function (n) {
            var fromName = (state.assistants[n.from] || {}).name || '비서';
            var toName = (state.assistants[n.to] || {}).name || '비서';
            append(list, h('p', { 'class': 'noteItem' }, [
              n.text || '',
              h('span', { 'class': 'noteItem__meta' }, fromName + ' → ' + toName + ' · ' + clockTime(n.at) + ' · ' + ago(n.at))
            ]));
          });
          append(body, list);
        }
        return body;
      }
      var meta = [];
      if (here.length) {
        here.forEach(function (id) { meta.push(state.assistants[id].name); });
        append(body, h('p', { 'class': 'sheet__note' }, '지금 이 자리에: ' + meta.join(' · ')));
      } else {
        append(body, h('p', { 'class': 'empty' }, '지금은 비어 있어요.'));
      }
      var live = liveMeeting();
      if (room.kind === 'meeting' && live) {
        append(body, h('div', { 'class': 'panel panel--live' }, [
          h('p', { 'class': 'sheet__label' }, live.title || '회의'),
          h('p', { 'class': 'sheet__note' }, (live.agenda || []).length + '개 안건 · ' + clockTime(live.startedAt || live.at) + ' 시작'),
          h('button', {
            type: 'button', 'class': 'btn btn--ghost', style: 'margin-top:12px',
            on: { click: function () { closeSheet(); focusSection('meeting'); } }
          }, '회의실로 가기')
        ]));
      } else if (room.kind === 'work' && room.owner && state.assistants[room.owner]) {
        var a = state.assistants[room.owner];
        append(body, h('div', { 'class': 'panel' }, [
          h('p', { 'class': 'sheet__label' }, a.name + '의 자리'),
          h('p', { 'class': 'sheet__note' }, a.task || '아직 하는 일이 적혀 있지 않아요.'),
          h('button', {
            type: 'button', 'class': 'btn btn--ghost', style: 'margin-top:12px',
            on: { click: function () { openPerson(a.id, null); } }
          }, a.name + ' 상태 보기')
        ]));
      }
      return body;
    }, trigger);
  }

  /* ── 이벤트 ────────────────────────────── */

  function focusSection(id) {
    var node = $(id);
    if (node) node.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function submitTask(ev) {
    ev.preventDefault();
    var input = $('taskTitle');
    var ownerSel = $('taskOwner');
    var error = $('taskError');
    if (!input) return;
    var title = oneLine(input.value, 80);
    if (!title) {
      if (error) {
        error.textContent = '할 일을 한 줄 적어 주세요.';
        error.hidden = false;
      }
      input.focus();
      return;
    }
    if (error) error.hidden = true;
    var owner = ownerSel ? ownerSel.value : 'sudaeng';
    var now = Date.now();
    var task = { id: uid('task'), title: title, owner: owner, status: 'queued', createdAt: now, updatedAt: now };
    write('tasks/' + task.id, task);
    var ownerName = (state.assistants[owner] || {}).name || '담당';
    addLog('sudaeng', 'task', ownerName + '에게 새 작업: ' + title);
    input.value = '';
  }

  function submitMeeting(ev) {
    ev.preventDefault();
    var titleEl = $('meetInputTitle');
    var atEl = $('meetInputAt');
    var agendaEl = $('meetInputAgenda');
    var error = $('meetError');
    if (!titleEl || !atEl) return;
    var title = oneLine(titleEl.value, 60);
    var at = atEl.value ? new Date(atEl.value).getTime() : 0;
    if (!title) {
      if (error) { error.textContent = '회의 이름을 적어 주세요.'; error.hidden = false; }
      titleEl.focus();
      return;
    }
    if (!at) {
      if (error) { error.textContent = '시작 시각을 골라 주세요.'; error.hidden = false; }
      atEl.focus();
      return;
    }
    if (error) error.hidden = true;
    var guests = [];
    if ($('meetGuestSudaeng') && $('meetGuestSudaeng').checked) guests.push('sudaeng');
    if ($('meetGuestRafael') && $('meetGuestRafael').checked) guests.push('rafael');
    var agenda = (agendaEl ? agendaEl.value : '').split('\n').map(function (s) { return oneLine(s, 80); }).filter(Boolean).slice(0, 8);
    var meeting = {
      id: uid('meet'), title: title, at: at, host: guests[0] || 'sudaeng',
      guests: guests.slice(1), agenda: agenda, status: 'scheduled', createdAt: Date.now()
    };
    write('meetings/' + meeting.id, meeting);
    addLog('sudaeng', 'meeting', '회의를 잡았어요: ' + title + ' · ' + dayTime(at));
    titleEl.value = '';
    if (agendaEl) agendaEl.value = '';
    var wrap = $('meetFormWrap');
    if (wrap) wrap.open = false;
  }

  function startMeeting(m) {
    var now = Date.now();
    var next = Object.assign({}, m, { status: 'live', startedAt: now });
    var ids = [m.host].concat(m.guests || []);
    write('meetings/' + m.id, next);
    ids.forEach(function (id) {
      if (state.assistants[id]) setAssistant(id, { status: 'meeting', room: 'meeting' }, null);
    });
    addLog(m.host || 'sudaeng', 'meeting', '회의 시작: ' + (m.title || '회의'));
    focusSection('meeting');
  }

  function toggleAgenda(m, idx, value) {
    write('meetings/' + m.id + '/agendaDone/' + idx, value);
  }

  function addMinute() {
    var live = liveMeeting();
    var box = $('minuteText');
    if (!live || !box) return;
    var text = oneLine(box.value, 240);
    if (!text) {
      box.focus();
      return;
    }
    write('meetings/' + live.id + '/minutes/' + uid('min'), { text: text, at: Date.now(), by: 'sudaeng' });
    addLog('sudaeng', 'meeting', '회의록: ' + text);
    box.value = '';
  }

  function closeMeeting() {
    var live = liveMeeting();
    if (!live) return;
    var now = Date.now();
    var next = Object.assign({}, live, { status: 'closed', endedAt: now });
    write('meetings/' + live.id, next);
    Object.keys(state.assistants).forEach(function (id) {
      var a = state.assistants[id];
      if (a.status === 'meeting') setAssistant(id, { status: 'working', room: a.homeRoom || 'work-a' }, null);
    });
    addLog(live.host || 'sudaeng', 'meeting', '회의 마침: ' + (live.title || '회의'));
  }

  /* ── 렌더 ──────────────────────────────── */

  function renderAll() {
    renderHero();
    renderMap();
    renderCrew();
    renderBoard();
    renderMeeting();
    renderFeed();
    renderConn();
  }

  function onState(next) {
    state = normalize(next);
    renderAll();
    refreshSheetStatus();
  }

  function setDefaultMeetTime() {
    var el = $('meetInputAt');
    if (!el || el.value) return;
    var d = new Date(Date.now() + 60 * 60 * 1000);
    d.setMinutes(0, 0, 0);
    var pad = function (n) { return n < 10 ? '0' + n : String(n); };
    el.value = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function wire() {
    var reload = $('btnReload');
    if (reload) reload.addEventListener('click', function () { boot(true); });
    var again = $('noticeAction');
    if (again) again.addEventListener('click', function () { boot(true); });
    var reconnect = $('btnReconnect');
    if (reconnect) reconnect.addEventListener('click', function () { boot(true); });
    var taskForm = $('taskForm');
    if (taskForm) taskForm.addEventListener('submit', submitTask);
    var meetForm = $('meetForm');
    if (meetForm) meetForm.addEventListener('submit', submitMeeting);
    var minute = $('btnMinute');
    if (minute) minute.addEventListener('click', addMinute);
    var close = $('btnCloseMeet');
    if (close) close.addEventListener('click', closeMeeting);
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && sheetCtx) closeSheet();
    });
    document.querySelectorAll('.tabbar__item').forEach(function (link) {
      link.addEventListener('click', function (ev) {
        var target = link.getAttribute('href');
        if (!target || target.charAt(0) !== '#') return;
        ev.preventDefault();
        focusSection(target.slice(1));
        document.querySelectorAll('.tabbar__item').forEach(function (other) {
          other.classList.toggle('is-active', other === link);
        });
      });
    });
    var sections = ['map', 'tasks', 'meeting', 'log'];
    if (typeof IntersectionObserver === 'function') {
      var observer = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          document.querySelectorAll('.tabbar__item').forEach(function (link) {
            link.classList.toggle('is-active', link.getAttribute('href') === '#' + entry.target.id);
          });
        });
      }, { rootMargin: '-45% 0px -45% 0px' });
      sections.forEach(function (id) {
        var node = $(id);
        if (node) observer.observe(node);
      });
    }
  }

  /* ── 시작 ──────────────────────────────── */

  function loadConfig() {
    if (window.__officeConfig) return Promise.resolve(window.__officeConfig);
    return fetch(CONFIG_URL, { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) return null;
        return res.json();
      })
      .then(function (cfg) {
        if (!cfg || !cfg.databaseURL) return null;
        var url = String(cfg.databaseURL);
        if (url.indexOf('YOUR-') >= 0 || url.indexOf('example') >= 0) return null;
        return cfg;
      })
      .catch(function () { return null; });
  }

  function loadSeed() {
    if (window.__officeSeed) return Promise.resolve(window.__officeSeed);
    return fetch(SEED_URL, { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('seed ' + res.status);
        return res.json();
      })
      .catch(function () { return FALLBACK_SEED; });
  }

  function boot(force) {
    if (store && store.stop) {
      try { store.stop(); } catch (err) { /* 이미 닫힌 연결 */ }
      store = null;
    }
    status = { state: 'loading', host: '', root: '', mode: 'loading', seen: 0, detail: '' };
    paintLive();
    loadConfig().then(function (cfg) {
      if (cfg) {
        store = createFirebaseStore(cfg);
        status.mode = 'live';
        status.host = cfg.databaseURL;
        status.root = (cfg.rootPath || '/jointOffice');
        store.start(onState, function (info) {
          status.state = info.state || 'live';
          status.host = info.host || cfg.databaseURL;
          paintLive();
        });
        var box = $('notice');
        if (box) box.hidden = true;
        return null;
      }
      return loadSeed().then(function (seed) {
        store = createDemoStore(seed);
        status.mode = 'demo';
        status.host = '';
        status.root = '브라우저 저장소';
        store.start(onState, function (info) {
          status.state = info.state || 'demo';
          status.host = '';
          paintLive();
          showNotice('지금은 데모 모드입니다. 이 브라우저 안에서만 상태가 바뀌고, 같은 주소를 연 다른 탭과는 맞춰집니다. config/firebase-config.json에 DB 주소를 넣으면 두 사람이 같은 사무실을 봅니다.', false, true);
        });
        return null;
      });
    }).catch(function () {
      status.state = 'error';
      status.detail = '설정을 읽지 못했습니다';
      paintLive();
      showNotice('연결 정보를 읽지 못했어요. 새로 고치거나 잠시 뒤 다시 시도해 주세요.', true);
    });
  }

  function start() {
    wire();
    setDefaultMeetTime();
    boot(false);
    window.setInterval(function () {
      var seen = $('connSeen');
      if (seen && status.seen) seen.textContent = ago(status.seen);
    }, 30000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
