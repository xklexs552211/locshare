/* 位置共享 —— 前端逻辑（共享端 / 查看端） */
(function () {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);

  const PIN_SVG = '<svg class="pin" width="34" height="44" viewBox="0 0 34 44" fill="none" aria-hidden="true">' +
    '<path d="M17 1.5C8.5 1.5 1.7 8.2 1.7 16.6 1.7 27.7 17 42.5 17 42.5S32.3 27.7 32.3 16.6C32.3 8.2 25.5 1.5 17 1.5Z" fill="#2563eb" stroke="#ffffff" stroke-width="3"/>' +
    '<circle cx="17" cy="16.8" r="5.4" fill="#ffffff"/></svg>';

  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} },
  };

  // ---------------------------------------------------------------- helpers
  let toastTimer = null;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2400);
  }

  function normalizeRoom(v) {
    return String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  }
  function randomRoom() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let s = '';
    for (let i = 0; i < 6; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
  }
  function haversine(a, b) {
    const R = 6371000, toRad = d => d * Math.PI / 180;
    const dLat = toRad(b[0] - a[0]), dLng = toRad(b[1] - a[1]);
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  }
  function fmtAge(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 5) return '刚刚';
    if (s < 60) return s + ' 秒前';
    const m = Math.floor(s / 60);
    if (m < 60) return m + ' 分钟前';
    const h = Math.floor(m / 60);
    return h + ' 小时前';
  }
  function viewLink(room) {
    return `${location.origin}${location.pathname}#/view?room=${encodeURIComponent(room)}`;
  }
  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {}
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (_) { return false; }
  }

  // ---------------------------------------------------------------- state
  const share = {
    active: false, room: '', name: '',
    watchId: null, hbTimer: null, map: null, marker: null,
    points: [], lastPos: null, lastSentAt: 0, sentCount: 0, failCount: 0,
    geoError: '', geoWarning: '', startedAt: 0,
  };
  const view = {
    active: false, room: '', timer: null, tick: null,
    map: null, marker: null, points: [], follow: true, firstLoad: true,
    lastAge: null, fetchedAt: 0, onlineThreshold: 30000, online: false, netError: false,
    source: store.get('ls_source', 'amap'), endedMsg: '',
  };

  // ---------------------------------------------------------------- routing
  let currentPath = null;

  function parseRoute() {
    const raw = location.hash.replace(/^#/, '') || '/';
    const [p, qs] = raw.split('?');
    const path = p.replace(/^\/+/, '').replace(/\/+$/, '') || 'home';
    return { path, params: new URLSearchParams(qs || '') };
  }

  function go(path, params) {
    let h = '#/' + path;
    if (params) {
      const q = new URLSearchParams(params).toString();
      if (q) h += '?' + q;
    }
    if (location.hash === h) route();
    else location.hash = h;
  }

  function route() {
    const { path, params } = parseRoute();
    const prev = currentPath;
    currentPath = path;

    if (prev && prev !== path) {
      if (prev === 'share' && share.active) stopShare({ silent: true });
      if (prev === 'view') stopView();
    }

    const screens = { home: $('#screen-home'), share: $('#screen-share'), view: $('#screen-view') };
    const target = screens[path] ? path : 'home';
    Object.entries(screens).forEach(([k, el]) => { el.hidden = k !== target; });

    if (target === 'share') {
      if (!share.active) {
        $('#share-form').hidden = false;
        $('#share-live').hidden = true;
        const input = $('#share-room');
        if (!input.value) input.value = store.get('ls_room', '') || randomRoom();
        const nameInput = $('#share-name');
        if (!nameInput.value) nameInput.value = store.get('ls_name', '');
        $('#share-start').disabled = false;
      }
    }

    if (target === 'view') {
      if (!view.active) {
        $('#view-form').hidden = false;
        $('#view-live').hidden = true;
        const input = $('#view-room');
        if (!input.value) input.value = store.get('ls_view_room', '');
        const room = normalizeRoom(params.get('room') || '');
        if (room) {
          input.value = room;
          startView();
        }
      }
    }
    window.scrollTo(0, 0);
  }

  // ---------------------------------------------------------------- sharing
  function setShareMessage() {
    const stat = $('#share-stat');
    stat.classList.remove('error');
    if (share.geoError) {
      stat.textContent = share.geoError;
      stat.classList.add('error');
      return;
    }
    if (share.failCount > 0) {
      stat.textContent = '上报失败，请检查网络或服务是否运行';
      stat.classList.add('error');
      return;
    }
    if (!share.lastPos) {
      stat.textContent = '正在获取定位…';
      return;
    }
    const acc = Math.round(share.lastPos.acc || 0);
    let text = `定位正常 · 精度 ±${acc} 米 · 已上报 ${share.sentCount} 次`;
    if (share.geoWarning) text = share.geoWarning + ' · ' + text;
    stat.textContent = text;
    $('#share-coord').textContent = `纬度 ${share.lastPos.lat.toFixed(5)}，经度 ${share.lastPos.lng.toFixed(5)}`;
  }

  function initShareMap() {
    if (share.map) return;
    share.map = new TinyMap($('#share-map'), { center: [35.8617, 104.1954], zoom: 4, source: 'amap' });
  }

  function updateShareMap() {
    if (!share.map || !share.lastPos) return;
    const { lat, lng, acc } = share.lastPos;
    if (!share.marker) {
      share.marker = share.map.addMarker(lat, lng, { html: PIN_SVG, accuracy: acc });
      share.map.setView(lat, lng, 16);
      share.map.invalidate();
    } else {
      share.marker.setLatLng(lat, lng);
      share.marker.setAccuracy(acc);
      share.map.setCenter(lat, lng);
    }
    share.map.setTrack(share.points);
  }

  async function sendLocation(pos) {
    if (!share.active) return;
    try {
      const res = await fetch('api/share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ room: share.room, name: share.name, lat: pos.lat, lng: pos.lng, acc: pos.acc }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || 'bad_response');
      share.lastSentAt = Date.now();
      share.sentCount += 1;
      share.failCount = 0;
      setShareMessage();
    } catch (e) {
      share.failCount += 1;
      setShareMessage();
    }
  }

  function onPosition(pos) {
    if (!share.active) return;
    const c = pos.coords;
    const now = Date.now();
    share.lastPos = { lat: c.latitude, lng: c.longitude, acc: c.accuracy };
    share.geoWarning = '';
    share.geoError = '';

    // 小地图轨迹（本地节流）
    if (!share.points.length || haversine(share.points[share.points.length - 1], [c.latitude, c.longitude]) > 3) {
      share.points.push([c.latitude, c.longitude]);
      if (share.points.length > 800) share.points = share.points.slice(-800);
    }
    updateShareMap();
    setShareMessage();

    // 上报：首次立即、移动超过 5 米或距上次超过 4 秒
    if (!share.lastSentAt || now - share.lastSentAt > 4000) {
      sendLocation(share.lastPos);
    }
  }

  function onGeoError(err) {
    if (!share.active) return;
    if (err.code === 1) { // 用户拒绝
      stopShare({ silent: true });
      const hint = $('#share-hint');
      hint.textContent = '定位权限被拒绝：请在手机浏览器设置中允许此网站获取位置，然后再点击“开始共享位置”。';
      hint.classList.add('error');
      toast('定位权限被拒绝');
    } else if (err.code === 2) {
      share.geoWarning = '暂时无法获取定位信号';
      setShareMessage();
    } else if (err.code === 3) {
      share.geoWarning = '定位超时，正在重试';
      setShareMessage();
    }
  }

  function startShare() {
    const room = normalizeRoom($('#share-room').value);
    const name = $('#share-name').value.trim().slice(0, 16);
    if (room.length < 4) { toast('房间码需为 4-12 位字母或数字'); return; }
    if (!('geolocation' in navigator)) {
      toast('当前浏览器不支持定位');
      return;
    }
    if (!window.isSecureContext) {
      const hint = $('#share-hint');
      hint.textContent = '当前页面不是 HTTPS，浏览器不允许获取定位。请使用 https:// 地址访问本应用（本机 localhost 调试除外）。';
      hint.classList.add('error');
      return;
    }
    store.set('ls_room', room);
    store.set('ls_name', name);

    share.room = room;
    share.name = name;
    share.points = [];
    share.lastPos = null;
    share.lastSentAt = 0;
    share.sentCount = 0;
    share.failCount = 0;
    share.geoError = '';
    share.geoWarning = '';
    share.active = true;
    share.startedAt = Date.now();

    $('#share-form').hidden = true;
    $('#share-live').hidden = false;
    $('#live-room').textContent = room;
    $('#live-link').value = viewLink(room);
    $('#share-coord').textContent = '';
    $('#share-hint').classList.remove('error');
    setShareMessage();

    initShareMap();
    requestAnimationFrame(() => share.map && share.map.invalidate());

    share.watchId = navigator.geolocation.watchPosition(onPosition, onGeoError, {
      enableHighAccuracy: true, maximumAge: 2000, timeout: 20000,
    });

    clearInterval(share.hbTimer);
    share.hbTimer = setInterval(() => {
      if (!share.active || !share.lastPos) return;
      if (Date.now() - share.lastSentAt >= 4500) sendLocation(share.lastPos);
    }, 2500);
  }

  function stopShare(opts = {}) {
    const room = share.room;
    if (share.watchId != null) {
      try { navigator.geolocation.clearWatch(share.watchId); } catch (_) {}
      share.watchId = null;
    }
    clearInterval(share.hbTimer);
    share.hbTimer = null;
    share.active = false;
    share.lastPos = null;
    if (room) {
      fetch('api/stop', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ room }),
      }).catch(() => {});
    }
    share.room = '';
    if (share.marker) { share.marker.remove(); share.marker = null; }
    if (share.map) share.map.setTrack([]);
    $('#share-live').hidden = true;
    $('#share-form').hidden = false;
    $('#share-start').disabled = false;
    if (!opts.silent) toast('已结束共享，位置数据已删除');
  }

  // ---------------------------------------------------------------- viewing
  function initViewMap() {
    if (view.map) return;
    view.map = new TinyMap($('#view-map'), {
      center: [35.8617, 104.1954], zoom: 5, source: view.source,
      onUserMove: () => { view.follow = false; },
    });
    $('#map-source-btn').textContent = view.source === 'osm' ? 'OSM' : '高德';
  }

  function setViewDot(state) {
    const dot = $('#view-dot');
    dot.className = 'dot' + (state ? ' ' + state : '');
  }

  function setOnlineChip(online, ended) {
    const chip = $('#view-online');
    if (ended) { chip.textContent = '已结束'; chip.className = 'online-chip is-offline'; return; }
    if (online) { chip.textContent = '在线'; chip.className = 'online-chip is-online'; }
    else { chip.textContent = '离线'; chip.className = 'online-chip is-offline'; }
  }

  function updateAges() {
    if (!view.active || view.lastAge == null || view.netError) return;
    const age = view.lastAge + (Date.now() - view.fetchedAt);
    const online = view.onlineThreshold ? age < view.onlineThreshold : true;
    view.online = online;
    $('#view-updated').textContent = '最后更新：' + fmtAge(age);
    $('#view-status-text').textContent = (online ? '在线' : '离线') + ' · ' + fmtAge(age);
    if (online) { setViewDot('online'); setOnlineChip(true); }
    else { setViewDot('offline'); setOnlineChip(false); }
  }

  function handleViewEnded(message) {
    view.active = false;
    clearInterval(view.timer); view.timer = null;
    clearInterval(view.tick); view.tick = null;
    view.lastAge = null;
    if (view.marker) { view.marker.remove(); view.marker = null; }
    if (view.map) view.map.setTrack([]);
    $('#view-status-text').textContent = message;
    $('#view-updated').textContent = message;
    setViewDot('offline');
    setOnlineChip(false, true);
    $('#stat-points').textContent = '0';
    $('#stat-acc').textContent = '--';
  }

  async function poll() {
    if (!view.active) return;
    try {
      const res = await fetch(`api/track?room=${encodeURIComponent(view.room)}`, { cache: 'no-store' });
      if (res.status === 404) { handleViewEnded('对方已结束共享，或房间码不存在'); return; }
      if (!res.ok) throw new Error('http_' + res.status);
      const data = await res.json();
      if (!view.active) return;

      view.fetchedAt = Date.now();
      view.netError = false;
      view.lastAge = Math.max(0, (data.serverTime || Date.now()) - (data.last || 0));
      view.onlineThreshold = data.offlineMs || 30000;
      const pts = Array.isArray(data.points) ? data.points : [];
      view.points = pts;
      $('#view-name').textContent = data.name || '共享者';
      $('#stat-points').textContent = String(pts.length);

      if (pts.length) {
        const last = pts[pts.length - 1];
        if (!view.marker) {
          view.marker = view.map.addMarker(last.lat, last.lng, { html: PIN_SVG, accuracy: last.acc || 0 });
        } else {
          view.marker.setLatLng(last.lat, last.lng);
          view.marker.setAccuracy(last.acc || 0);
        }
        view.map.setTrack(pts.map(p => [p.lat, p.lng]));
        $('#stat-acc').textContent = '±' + Math.round(last.acc || 0) + ' 米';

        if (view.firstLoad) {
          view.firstLoad = false;
          if (pts.length > 1) view.map.fit(pts.map(p => [p.lat, p.lng]));
          else view.map.setView(last.lat, last.lng, 16);
          view.map.invalidate();
        } else if (view.follow) {
          view.map.setCenter(last.lat, last.lng);
        }
      }
      updateAges();
    } catch (e) {
      if (!view.active) return;
      view.netError = true;
      $('#view-status-text').textContent = '网络异常，正在重试…';
      setViewDot('waiting');
    }
  }

  function startView() {
    const room = normalizeRoom($('#view-room').value);
    if (room.length < 4) { toast('请输入 4-12 位房间码'); return; }
    store.set('ls_view_room', room);

    view.room = room;
    view.points = [];
    view.follow = true;
    view.firstLoad = true;
    view.lastAge = null;
    view.fetchedAt = 0;
    view.online = false;
    view.active = true;

    $('#view-form').hidden = true;
    $('#view-live').hidden = false;
    $('#stat-room').textContent = room;
    $('#view-name').textContent = '共享者';
    $('#view-status-text').textContent = '连接中…';
    $('#view-updated').textContent = '尚未收到位置';
    $('#stat-points').textContent = '0';
    $('#stat-acc').textContent = '--';
    $('#view-online').textContent = '连接中';
    $('#view-online').className = 'online-chip';
    setViewDot('waiting');

    initViewMap();
    if (view.marker) { view.marker.remove(); view.marker = null; }
    view.map.setTrack([]);
    view.map.setSource(view.source);
    view.map.setView(35.8617, 104.1954, 5);
    requestAnimationFrame(() => view.map && view.map.invalidate());

    clearInterval(view.timer);
    clearInterval(view.tick);
    poll();
    view.timer = setInterval(poll, 3000);
    view.tick = setInterval(updateAges, 1000);
  }

  function stopView() {
    view.active = false;
    clearInterval(view.timer); view.timer = null;
    clearInterval(view.tick); view.tick = null;
    if (view.marker) { view.marker.remove(); view.marker = null; }
    if (view.map) view.map.setTrack([]);
    view.lastAge = null;
    $('#view-live').hidden = true;
    $('#view-form').hidden = false;
  }

  // ---------------------------------------------------------------- events
  function bind() {
    $('#go-share').addEventListener('click', () => go('share'));
    $('#go-view').addEventListener('click', () => go('view'));

    document.querySelectorAll('[data-back]').forEach(btn => btn.addEventListener('click', () => {
      if (currentPath === 'share' && share.active) {
        if (!confirm('正在共享位置，返回将结束共享并删除位置数据，确定吗？')) return;
        stopShare({ silent: true });
      }
      go('home');
    }));

    $('#share-new-room').addEventListener('click', () => {
      $('#share-room').value = randomRoom();
    });
    $('#share-start').addEventListener('click', startShare);
    $('#share-stop').addEventListener('click', () => { stopShare(); go('home'); });
    $('#live-copy').addEventListener('click', async () => {
      const link = $('#live-link').value;
      const ok = await copyText(link);
      toast(ok ? '查看链接已复制，发给对方即可' : '复制失败，请长按链接手动复制');
    });
    $('#live-link').addEventListener('focus', (e) => e.target.select());

    $('#share-room').addEventListener('input', (e) => {
      const pos = e.target.selectionStart;
      e.target.value = normalizeRoom(e.target.value);
      try { e.target.setSelectionRange(pos, pos); } catch (_) {}
    });
    $('#view-room').addEventListener('input', (e) => {
      const pos = e.target.selectionStart;
      e.target.value = normalizeRoom(e.target.value);
      try { e.target.setSelectionRange(pos, pos); } catch (_) {}
    });
    $('#view-room').addEventListener('keydown', (e) => { if (e.key === 'Enter') startView(); });

    $('#view-start').addEventListener('click', startView);
    $('#view-stop').addEventListener('click', () => { stopView(); go('home'); });

    $('#map-zoom-in').addEventListener('click', () => view.map && view.map.zoomIn());
    $('#map-zoom-out').addEventListener('click', () => view.map && view.map.zoomOut());
    $('#map-locate').addEventListener('click', () => {
      view.follow = true;
      const pts = view.points;
      if (pts.length && view.map) {
        const last = pts[pts.length - 1];
        view.map.setCenter(last.lat, last.lng);
        if (view.map.zoom < 15) view.map.setZoom(16);
      }
    });
    $('#map-source-btn').addEventListener('click', () => {
      if (!view.map) return;
      view.source = view.source === 'amap' ? 'osm' : 'amap';
      store.set('ls_source', view.source);
      view.map.setSource(view.source);
      $('#map-source-btn').textContent = view.source === 'osm' ? 'OSM' : '高德';
      updateAges();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        if (view.active) poll();
        if (share.active && share.lastPos && Date.now() - share.lastSentAt > 4500) sendLocation(share.lastPos);
      }
    });
  }

  // ---------------------------------------------------------------- boot
  function boot() {
    bind();
    window.addEventListener('hashchange', route);
    route();
    if ('serviceWorker' in navigator &&
        (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js').catch(() => {});
      });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
