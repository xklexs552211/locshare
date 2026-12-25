/* 轻量地图组件：瓦片地图 + 拖拽 / 双指缩放 / 标记 / 轨迹
 * 不依赖任何第三方库，支持高德瓦片（GCJ-02 自动纠偏）与 OSM 瓦片（WGS-84）。
 */
(function (global) {
  'use strict';

  const TILE = 256;
  const NS = 'http://www.w3.org/2000/svg';

  // ------------------------------------------------ WGS-84 <-> GCJ-02
  const PI = Math.PI;
  const A = 6378245.0;
  const EE = 0.00669342162296594323;

  function outOfChina(lat, lng) {
    return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271;
  }
  function transformLat(x, y) {
    let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
    ret += (20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0 / 3.0;
    ret += (20.0 * Math.sin(y * PI) + 40.0 * Math.sin(y / 3.0 * PI)) * 2.0 / 3.0;
    ret += (160.0 * Math.sin(y / 12.0 * PI) + 320 * Math.sin(y * PI / 30.0)) * 2.0 / 3.0;
    return ret;
  }
  function transformLng(x, y) {
    let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
    ret += (20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0 / 3.0;
    ret += (20.0 * Math.sin(x * PI) + 40.0 * Math.sin(x / 3.0 * PI)) * 2.0 / 3.0;
    ret += (150.0 * Math.sin(x / 12.0 * PI) + 300.0 * Math.sin(x / 30.0 * PI)) * 2.0 / 3.0;
    return ret;
  }
  function wgs2gcj(lat, lng) {
    if (outOfChina(lat, lng)) return [lat, lng];
    let dLat = transformLat(lng - 105.0, lat - 35.0);
    let dLng = transformLng(lng - 105.0, lat - 35.0);
    const radLat = lat / 180.0 * PI;
    let magic = Math.sin(radLat);
    magic = 1 - EE * magic * magic;
    const sqrtMagic = Math.sqrt(magic);
    dLat = (dLat * 180.0) / ((A * (1 - EE)) / (magic * sqrtMagic) * PI);
    dLng = (dLng * 180.0) / (A / sqrtMagic * Math.cos(radLat) * PI);
    return [lat + dLat, lng + dLng];
  }
  function gcj2wgs(lat, lng) {
    if (outOfChina(lat, lng)) return [lat, lng];
    let wLat = lat, wLng = lng;
    for (let i = 0; i < 3; i++) {
      const g = wgs2gcj(wLat, wLng);
      wLat += lat - g[0];
      wLng += lng - g[1];
    }
    return [wLat, wLng];
  }

  // ------------------------------------------------ map
  class TinyMap {
    constructor(el, opts = {}) {
      this.el = el;
      el.classList.add('tmap');
      el.innerHTML = '';

      this.tileLayer = document.createElement('div');
      this.tileLayer.className = 'tmap-tiles';
      this.svg = document.createElementNS(NS, 'svg');
      this.svg.setAttribute('class', 'tmap-track');
      this.trackPath = document.createElementNS(NS, 'path');
      this.svg.appendChild(this.trackPath);
      this.markerLayer = document.createElement('div');
      this.markerLayer.className = 'tmap-markers';
      el.appendChild(this.tileLayer);
      el.appendChild(this.svg);
      el.appendChild(this.markerLayer);

      this.center = opts.center || [35.8617, 104.1954];
      this.zoom = opts.zoom || 5;
      this.minZoom = 3;
      this.maxZoom = 19;
      this.source = opts.source || 'amap';
      this.tiles = new Map();
      this.markers = [];
      this.track = [];
      this.size = { w: 0, h: 0 };
      this.onUserMove = opts.onUserMove || null;

      this._pointers = new Map();
      this._drag = null;
      this._pinch = null;

      this._bindEvents();
      this._measure();
      if (global.ResizeObserver) {
        this._ro = new ResizeObserver(() => { this._measure(); this.render(); });
        this._ro.observe(el);
      }
      this.render();
    }

    // ---------- coordinate helpers
    _measure() {
      this.size = { w: this.el.clientWidth, h: this.el.clientHeight };
      if (this.svg) {
        this.svg.setAttribute('viewBox', `0 0 ${this.size.w} ${this.size.h}`);
      }
    }
    _conv(lat, lng) {
      return this.source === 'amap' ? wgs2gcj(lat, lng) : [lat, lng];
    }
    _world(lat, lng, z) {
      const s = TILE * Math.pow(2, z);
      const x = (lng + 180) / 360 * s;
      const sin = Math.sin(lat * PI / 180);
      const y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * PI)) * s;
      return { x, y };
    }
    _latLngFromWorld(p, z) {
      const s = TILE * Math.pow(2, z);
      const lng = p.x / s * 360 - 180;
      const n = PI - 2 * PI * p.y / s;
      const lat = 180 / PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
      return [lat, lng];
    }
    projectAt(lat, lng, z) {
      return this._world(this._conv(lat, lng)[0], this._conv(lat, lng)[1], z);
    }
    unprojectAt(p, z) {
      const ll = this._latLngFromWorld(p, z);
      return this.source === 'amap' ? gcj2wgs(ll[0], ll[1]) : ll;
    }
    project(lat, lng) { return this.projectAt(lat, lng, this.zoom); }
    unproject(p) { return this.unprojectAt(p, this.zoom); }
    /** 屏幕像素 → 经纬度 */
    containerPointToLatLng(x, y) {
      const c = this.project(this.center[0], this.center[1]);
      return this.unproject({ x: c.x + x - this.size.w / 2, y: c.y + y - this.size.h / 2 });
    }

    // ---------- view
    setView(lat, lng, zoom) {
      this.center = [lat, lng];
      if (zoom != null) this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, zoom));
      this.render();
    }
    setCenter(lat, lng) { this.center = [lat, lng]; this.render(); }
    setZoom(z) {
      const nz = Math.max(this.minZoom, Math.min(this.maxZoom, z));
      if (nz === this.zoom) return;
      const c = this.project(this.center[0], this.center[1]);
      const cp = { x: c.x * Math.pow(2, nz - this.zoom), y: c.y * Math.pow(2, nz - this.zoom) };
      this.zoom = nz;
      this.center = this.unproject(cp);
      this.render();
    }
    zoomIn() { this.setZoom(this.zoom + 1); }
    zoomOut() { this.setZoom(this.zoom - 1); }
    setSource(source) {
      if (source !== 'amap' && source !== 'osm') return;
      if (source === this.source) return;
      this.source = source;
      for (const t of this.tiles.values()) t.remove();
      this.tiles.clear();
      this.render();
    }
    fit(latLngs, padding = 48) {
      if (!latLngs || !latLngs.length) return;
      const { w, h } = this.size;
      if (!w || !h) return;
      for (let z = this.maxZoom; z >= this.minZoom; z--) {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const ll of latLngs) {
          const p = this.projectAt(ll[0], ll[1], z);
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.y > maxY) maxY = p.y;
        }
        if (maxX - minX <= w - padding * 2 && maxY - minY <= h - padding * 2) {
          const mid = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
          this.zoom = z;
          this.center = this.unprojectAt(mid, z);
          this.render();
          return;
        }
      }
    }
    invalidate() { this._measure(); this.render(); }

    // ---------- markers / track
    addMarker(lat, lng, opts = {}) {
      const el = document.createElement('div');
      el.className = 'tmap-marker' + (opts.className ? ' ' + opts.className : '');
      const acc = document.createElement('div');
      acc.className = 'tmap-acc';
      const inner = document.createElement('div');
      inner.className = 'tmap-inner';
      inner.innerHTML = opts.html || '';
      el.appendChild(acc);
      el.appendChild(inner);
      this.markerLayer.appendChild(el);
      const m = { el, acc, lat, lng, accuracy: opts.accuracy || 0, shown: true };
      this.markers.push(m);
      this._placeMarker(m);
      return {
        setLatLng: (la, ln) => { m.lat = la; m.lng = ln; this._placeMarker(m); },
        setAccuracy: (r) => { m.accuracy = r || 0; this._placeMarker(m); },
        remove: () => {
          m.el.remove();
          const i = this.markers.indexOf(m);
          if (i >= 0) this.markers.splice(i, 1);
        },
      };
    }
    setTrack(points) {
      this.track = points || [];
      this.render();
    }
    _placeMarker(m) {
      const c = this.project(this.center[0], this.center[1]);
      const p = this.project(m.lat, m.lng);
      const x = p.x - c.x + this.size.w / 2;
      const y = p.y - c.y + this.size.h / 2;
      m.el.style.transform = `translate(${x}px, ${y}px)`;
      const mpp = 156543.03392 * Math.cos(m.lat * PI / 180) / Math.pow(2, this.zoom);
      const r = m.accuracy && mpp ? m.accuracy / mpp : 0;
      m.acc.style.display = r > 2 ? 'block' : 'none';
      if (r > 2) {
        m.acc.style.width = r * 2 + 'px';
        m.acc.style.height = r * 2 + 'px';
      }
    }

    // ---------- render
    render() {
      const { w, h } = this.size;
      if (!w || !h) return;
      const c = this.project(this.center[0], this.center[1]);

      // tiles
      const n = Math.pow(2, this.zoom);
      const x0 = Math.floor((c.x - w / 2) / TILE);
      const x1 = Math.floor((c.x + w / 2) / TILE);
      const y0 = Math.max(0, Math.floor((c.y - h / 2) / TILE));
      const y1 = Math.min(n - 1, Math.floor((c.y + h / 2) / TILE));
      const wanted = new Set();
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) {
          const tx = ((x % n) + n) % n;
          const key = `${this.source}:${this.zoom}:${tx}:${y}`;
          wanted.add(key);
          let tile = this.tiles.get(key);
          if (!tile) {
            tile = document.createElement('img');
            tile.className = 'tmap-tile';
            tile.alt = '';
            tile.draggable = false;
            tile.decoding = 'async';
            tile.onerror = () => { tile.style.opacity = '0'; };
            tile.src = this._tileUrl(tx, y, this.zoom);
            this.tiles.set(key, tile);
            this.tileLayer.appendChild(tile);
          }
          tile.style.transform = `translate(${x * TILE - c.x + w / 2}px, ${y * TILE - c.y + h / 2}px)`;
        }
      }
      for (const [key, tile] of this.tiles) {
        if (!wanted.has(key)) { tile.remove(); this.tiles.delete(key); }
      }

      // track
      const pts = this.track;
      if (pts.length > 1) {
        const step = pts.length > 900 ? Math.ceil(pts.length / 900) : 1;
        let d = '';
        let lastX = 0, lastY = 0, started = false;
        for (let i = 0; i < pts.length; i += step) {
          const p = this.project(pts[i][0], pts[i][1]);
          const x = p.x - c.x + w / 2;
          const y = p.y - c.y + h / 2;
          if (!started) { d += `M${x.toFixed(1)} ${y.toFixed(1)}`; started = true; }
          else if (Math.abs(x - lastX) + Math.abs(y - lastY) > 1) { d += `L${x.toFixed(1)} ${y.toFixed(1)}`; }
          lastX = x; lastY = y;
        }
        const lastP = this.project(pts[pts.length - 1][0], pts[pts.length - 1][1]);
        d += `L${(lastP.x - c.x + w / 2).toFixed(1)} ${(lastP.y - c.y + h / 2).toFixed(1)}`;
        this.trackPath.setAttribute('d', d);
      } else {
        this.trackPath.setAttribute('d', '');
      }

      // markers
      for (const m of this.markers) this._placeMarker(m);
    }

    _tileUrl(x, y, z) {
      if (this.source === 'osm') return `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
      const s = ((x + y) % 4) + 1;
      return `https://webrd0${s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x=${x}&y=${y}&z=${z}`;
    }

    // ---------- interaction
    _local(clientX, clientY) {
      const r = this.el.getBoundingClientRect();
      return { x: clientX - r.left, y: clientY - r.top };
    }
    _bindEvents() {
      const el = this.el;
      el.addEventListener('pointerdown', (e) => {
        if (e.button != null && e.button !== 0) return;
        el.setPointerCapture && el.setPointerCapture(e.pointerId);
        this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        this._startGesture();
        e.preventDefault();
      });
      el.addEventListener('pointermove', (e) => {
        if (!this._pointers.has(e.pointerId)) return;
        this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        this._moveGesture();
        e.preventDefault();
      });
      const end = (e) => {
        if (!this._pointers.has(e.pointerId)) return;
        this._pointers.delete(e.pointerId);
        this._startGesture();
      };
      el.addEventListener('pointerup', end);
      el.addEventListener('pointercancel', end);
      el.addEventListener('wheel', (e) => {
        e.preventDefault();
        const pt = this._local(e.clientX, e.clientY);
        this._zoomAt(this.zoom + (e.deltaY > 0 ? -1 : 1), pt, true);
      }, { passive: false });
      el.addEventListener('dblclick', (e) => {
        const pt = this._local(e.clientX, e.clientY);
        this._zoomAt(this.zoom + 1, pt, true);
      });
    }
    _startGesture() {
      const pts = [...this._pointers.entries()];
      this._drag = null;
      this._pinch = null;
      if (pts.length === 1) {
        const e = pts[0][1];
        const c = this.project(this.center[0], this.center[1]);
        this._drag = { id: pts[0][0], sx: e.x, sy: e.y, cx: c.x, cy: c.y };
      } else if (pts.length === 2) {
        const [a, b] = pts.map(p => p[1]);
        const mid = this._local((a.x + b.x) / 2, (a.y + b.y) / 2);
        const c = this.project(this.center[0], this.center[1]);
        this._pinch = {
          z0: this.zoom,
          d0: Math.hypot(a.x - b.x, a.y - b.y) || 1,
          mid,
          world: { x: c.x + mid.x - this.size.w / 2, y: c.y + mid.y - this.size.h / 2 },
        };
      }
    }
    _moveGesture() {
      if (this._drag && this._pointers.size === 1) {
        const e = this._pointers.get(this._drag.id);
        if (!e) return;
        const d = this._drag;
        const next = { x: d.cx - (e.x - d.sx), y: d.cy - (e.y - d.sy) };
        this.center = this.unproject(next);
        this.render();
        if (this.onUserMove) this.onUserMove();
      } else if (this._pinch && this._pointers.size === 2) {
        const [a, b] = [...this._pointers.values()];
        const mid = this._local((a.x + b.x) / 2, (a.y + b.y) / 2);
        const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        const p = this._pinch;
        let z = Math.round(p.z0 + Math.log2(dist / p.d0));
        z = Math.max(this.minZoom, Math.min(this.maxZoom, z));
        const scale = Math.pow(2, z - p.z0);
        const cp = { x: p.world.x * scale - (mid.x - this.size.w / 2), y: p.world.y * scale - (mid.y - this.size.h / 2) };
        this.zoom = z;
        this.center = this.unprojectAt(cp, z);
        this.render();
        if (this.onUserMove) this.onUserMove();
      }
    }
    _zoomAt(target, pt, user) {
      const z = Math.max(this.minZoom, Math.min(this.maxZoom, target));
      if (z === this.zoom) return;
      const c = this.project(this.center[0], this.center[1]);
      const world = { x: c.x + pt.x - this.size.w / 2, y: c.y + pt.y - this.size.h / 2 };
      const scale = Math.pow(2, z - this.zoom);
      const cp = { x: world.x * scale - (pt.x - this.size.w / 2), y: world.y * scale - (pt.y - this.size.h / 2) };
      this.zoom = z;
      this.center = this.unprojectAt(cp, z);
      this.render();
      if (user && this.onUserMove) this.onUserMove();
    }
  }

  global.TinyMap = TinyMap;
  global.LatLngConv = { wgs2gcj, gcj2wgs };
})(window);
