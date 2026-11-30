/*
 * LB 자유형 지형 — 발밑 바닥 판정 규칙 (순수 함수, 화면 코드 없음)
 * 브라우저: window.LBRules / Node: require('./rules.js')
 *
 * 판정 순서: 중심점 → 아래로 쏜 선 → 처음 닿은 바닥 면 → 우선순위(장판 > 칠한 영역 > 메시 재질) → 태그
 * 상태: 사용자 결정(2026-11-30) = 중심점 아래 바닥 면, 칠한 영역 + 메시 재질, 장판 = 원형 영역, 소품 무시, 칸 = 자석.
 *       그 밖의 수치(선 시작 높이, 칠 세기 0.5, 경사 한계 40° 등)는 AI 제안·프로토타입 수치.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LBRules = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------- 규칙 상수 (AI 제안·프로토타입) ----------
  const RULE = {
    RAY_START: 0.3,       // 발 위 0.3m에서 아래로 쏜다. 위층 바닥(다리)은 이 높이보다 위라서 무시된다
    RAY_LENGTH: 3.0,      // 아래로 3m까지만 찾는다. 못 찾으면 바닥 없음
    PAINT_THRESHOLD: 0.5, // 칠 세기 0.5 이상이면 그 영역. 여러 개면 위 레이어
    MAX_SLOPE_DEG: 40,    // 이보다 가파른 면에는 설 수 없다 (이동 규칙이 막는다)
    PATCH_HALF_HEIGHT: 0.5, // 장판 원기둥의 위아래 두께(±). 다른 층의 바닥에는 닿지 않는다
    EPS: 1e-6,
  };

  // ---------- 태그와 바닥 종류 ----------
  const TAGS = {
    mud: { name: '진흙', effect: '민첩 −1 · 이동 −1m', status: '게임 시험값 (tags.json)' },
    shallow_water: { name: '얕은 물', effect: '민첩 −1 · 사격 명중 −1', status: '프로토타입 (field-effects 후보 표)' },
    oil: { name: '기름', effect: '근접 명중 −1', status: '프로토타입 (field-effects 후보 표)' },
    fire_floor: { name: '불 장판', effect: '차례 시작 피해 1', status: '게임 시험값 (tags.json)' },
  };

  // 바닥 종류 = 발소리 표면 + 부여 태그. 칠한 영역·메시 재질·장판이 모두 이 표를 가리킨다
  const FLOORS = {
    dirt: { name: '흙', surface: 'dirt', tags: [] },
    rock: { name: '바위', surface: 'rock', tags: [] },
    stone_wall: { name: '돌담 윗면', surface: 'stone', tags: [] },
    wood: { name: '나무 다리', surface: 'wood', tags: [] },
    grass: { name: '풀', surface: 'grass', tags: [] },
    gravel: { name: '자갈길', surface: 'gravel', tags: [] },
    mud: { name: '진흙', surface: 'mud', tags: ['mud'] },
    water: { name: '얕은 물', surface: 'water', tags: ['shallow_water'] },
    oil: { name: '기름', surface: 'oil', tags: ['oil'] },
    fire: { name: '불 장판', surface: 'fire', tags: ['fire_floor'] },
  };

  // ---------- 기하 ----------
  function distSeg(px, py, ax, ay, bx, by) {
    const vx = bx - ax, vy = by - ay;
    const l2 = vx * vx + vy * vy;
    let t = l2 > 0 ? ((px - ax) * vx + (py - ay) * vy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    const dx = px - (ax + t * vx), dy = py - (ay + t * vy);
    return Math.sqrt(dx * dx + dy * dy);
  }
  function distPolyline(px, py, pts) {
    if (pts.length === 1) return Math.hypot(px - pts[0][0], py - pts[0][1]);
    let d = Infinity;
    for (let i = 0; i < pts.length - 1; i++) d = Math.min(d, distSeg(px, py, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]));
    return d;
  }
  function pointInPoly(px, py, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
      if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  // 다각형 안이면 +, 밖이면 − 인 경계까지 거리
  function signedDistPoly(px, py, poly) {
    let d = Infinity;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) d = Math.min(d, distSeg(px, py, poly[j][0], poly[j][1], poly[i][0], poly[i][1]));
    return pointInPoly(px, py, poly) ? d : -d;
  }
  // 자유 곡선 덩어리(다각형). wob = [[주파수, 크기, 위상], ...]
  function blob(cx, cy, rx, ry, wob, n) {
    n = n || 72;
    const pts = [];
    for (let i = 0; i < n; i++) {
      const t = (i / n) * Math.PI * 2;
      let k = 1;
      for (const w of wob || []) k += w[1] * Math.sin(w[0] * t + w[2]);
      pts.push([cx + Math.cos(t) * rx * k, cy + Math.sin(t) * ry * k]);
    }
    return pts;
  }
  function bboxOf(pts, pad) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    return [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
  }
  function arc(cx, cy, r, t0, t1, n) {
    const pts = [];
    for (let i = 0; i <= n; i++) { const t = t0 + ((t1 - t0) * i) / n; pts.push([cx + Math.cos(t) * r, cy + Math.sin(t) * r]); }
    return pts;
  }

  // ---------- 장면 (작은 정원 12m × 8m) ----------
  function makeScene() {
    const scene = {
      name: '작은 정원',
      size: { w: 12, h: 8 },
      // 지형 높낮이 (가우스 언덕). 지형 메시 재질 = 흙
      terrain: { floor: 'dirt', hills: [{ id: 'mound', name: '풀 언덕', x: 2.4, y: 2.4, h: 0.6, s: 1.3 }] },
      // 바닥으로 표시된 메시 (지형 위에 놓인 배치물)
      meshes: [
        { id: 'rockhill', name: '바위 언덕', kind: 'heightmesh', floor: 'rock', x: 9.4, y: 2.0, h: 1.3, s: 0.7, minZ: 0.25 },
        { id: 'wall', name: '곡선 낮은 돌담', kind: 'wall', floor: 'stone_wall', path: arc(2.4, 2.4, 2.1, -0.35, 1.75, 24), half: 0.18, height: 0.5 },
        { id: 'bridge', name: '나무 다리', kind: 'deck', floor: 'wood', poly: [[5.3, 3.95], [7.9, 3.95], [7.9, 4.85], [5.3, 4.85]], z: 0.9, overhead: true },
      ],
      // 지형 위에 붓으로 칠한 영역. 배열 순서 = 레이어 순서(아래 → 위)
      paint: [
        { id: 'grass', floor: 'grass', feather: 0.5, shapes: [{ type: 'poly', pts: blob(6.0, 4.0, 6.1, 4.1, [[3, 0.05, 0.4], [5, 0.04, 1.3], [7, 0.03, 2.1]]) }] },
        { id: 'gravel', floor: 'gravel', feather: 0.2, shapes: [
          { type: 'stroke', r: 0.42, pts: [[-0.3, 6.7], [1.6, 6.3], [3.2, 5.4], [4.5, 4.6], [5.3, 4.4]] },
          { type: 'stroke', r: 0.42, pts: [[7.9, 4.4], [9.2, 4.8], [10.6, 5.0], [12.3, 4.6]] },
        ] },
        { id: 'mud', floor: 'mud', feather: 0.3, shapes: [{ type: 'stroke', r: 0.8, pts: [[4.2, 6.5], [5.2, 6.9]] }] },
        { id: 'water', floor: 'water', feather: 0.25, shapes: [{ type: 'stroke', r: 0.55, pts: [[6.8, -0.3], [6.4, 1.5], [6.9, 3.2], [6.3, 5.0], [6.7, 6.8], [6.2, 8.3]] }] },
      ],
      // 장판 = 원형 영역. order 가 클수록 나중에 깔림
      patches: [
        { id: 'oil', floor: 'oil', x: 8.6, y: 6.2, z: 0, r: 1.0, order: 1 },
        { id: 'fire', floor: 'fire', x: 9.5, y: 6.6, z: 0, r: 0.9, order: 2 },
      ],
      // 장식 소품: 판정하지 않는다
      props: [
        { kind: '조약돌', x: 1.2, y: 4.6, r: 0.15 }, { kind: '조약돌', x: 1.45, y: 4.75, r: 0.1 },
        { kind: '조약돌', x: 7.9, y: 7.1, r: 0.13 }, { kind: '조약돌', x: 10.9, y: 3.3, r: 0.12 },
        { kind: '조약돌', x: 3.9, y: 7.3, r: 0.11 }, { kind: '조약돌', x: 5.75, y: 2.4, r: 0.12 },
        { kind: '꽃', x: 0.9, y: 3.4, r: 0.22 }, { kind: '꽃', x: 5.0, y: 1.0, r: 0.25 },
        { kind: '꽃', x: 10.7, y: 4.0, r: 0.22 }, { kind: '꽃', x: 8.0, y: 1.0, r: 0.2 },
        { kind: '꽃', x: 2.6, y: 7.2, r: 0.22 }, { kind: '꽃', x: 11.0, y: 1.0, r: 0.2 },
        { kind: '이끼(자동)', x: 9.25, y: 1.85, r: 0.3 }, { kind: '이끼(자동)', x: 9.7, y: 2.3, r: 0.22 },
      ],
    };
    for (const L of scene.paint) for (const s of L.shapes) s.bbox = bboxOf(s.pts, (s.r || 0) + L.feather);
    return scene;
  }

  // ---------- 높이 ----------
  function terrainZ(scene, x, y) {
    let z = 0;
    for (const h of scene.terrain.hills) z += h.h * Math.exp(-((x - h.x) ** 2 + (y - h.y) ** 2) / (2 * h.s * h.s));
    return z;
  }
  function terrainGrad(scene, x, y) {
    let gx = 0, gy = 0;
    for (const h of scene.terrain.hills) {
      const e = h.h * Math.exp(-((x - h.x) ** 2 + (y - h.y) ** 2) / (2 * h.s * h.s));
      gx += (-(x - h.x) / (h.s * h.s)) * e; gy += (-(y - h.y) / (h.s * h.s)) * e;
    }
    return [gx, gy];
  }
  const slopeDeg = (g) => (Math.atan(Math.hypot(g[0], g[1])) * 180) / Math.PI;

  // 한 점(x,y) 위아래로 겹친 모든 바닥 면
  function surfacesAt(scene, x, y) {
    const out = [{ face: 'terrain', id: 'terrain', name: '지형', floor: scene.terrain.floor, z: terrainZ(scene, x, y), slope: slopeDeg(terrainGrad(scene, x, y)) }];
    for (const m of scene.meshes) {
      if (m.kind === 'heightmesh') {
        const e = m.h * Math.exp(-((x - m.x) ** 2 + (y - m.y) ** 2) / (2 * m.s * m.s));
        if (e >= m.minZ) {
          const g = [(-(x - m.x) / (m.s * m.s)) * e, (-(y - m.y) / (m.s * m.s)) * e];
          out.push({ face: 'mesh', id: m.id, name: m.name, floor: m.floor, z: e, slope: slopeDeg(g) });
        }
      } else if (m.kind === 'wall') {
        if (distPolyline(x, y, m.path) <= m.half) out.push({ face: 'mesh', id: m.id, name: m.name, floor: m.floor, z: terrainZ(scene, x, y) + m.height, slope: 0 });
      } else if (m.kind === 'deck') {
        if (pointInPoly(x, y, m.poly)) out.push({ face: 'mesh', id: m.id, name: m.name, floor: m.floor, z: m.z, slope: 0, overhead: !!m.overhead });
      }
    }
    return out;
  }

  // 화면 편의: 말을 그 자리에 놓았을 때의 발 높이. mode 'lower' = 다리 같은 위층 바닥은 건너뜀, 'upper' = 가장 높은 바닥
  function footZAt(scene, x, y, mode) {
    const s = surfacesAt(scene, x, y);
    const pool = mode === 'upper' ? s : s.filter((f) => !f.overhead);
    let best = pool[0];
    for (const f of pool) if (f.z > best.z) best = f;
    return best.z;
  }

  // ---------- 칠한 영역 ----------
  function shapeMask(shape, feather, x, y) {
    const b = shape.bbox;
    if (b && (x < b[0] || y < b[1] || x > b[2] || y > b[3])) return 0;
    const sd = shape.type === 'stroke' ? shape.r - distPolyline(x, y, shape.pts) : signedDistPoly(x, y, shape.pts);
    return Math.max(0, Math.min(1, 0.5 + sd / feather));
  }
  // 칠 세기 0~1. 정확히 경계(칠한 선의 반지름 위)는 0.5
  function paintMask(layer, x, y) {
    let m = 0;
    for (const s of layer.shapes) m = Math.max(m, shapeMask(s, layer.feather, x, y));
    return m;
  }
  function paintAt(scene, x, y) {
    const masks = {};
    let winner = null;
    for (const L of scene.paint) {
      const m = paintMask(L, x, y);
      masks[L.id] = m;
      if (m >= RULE.PAINT_THRESHOLD - RULE.EPS) winner = L; // 뒤(위) 레이어가 덮는다
    }
    return { winner, masks };
  }

  // ---------- 판정 ----------
  function tagList(floorId) {
    return FLOORS[floorId].tags.map((id) => Object.assign({ id }, TAGS[id]));
  }

  /**
   * 발밑 바닥 판정.
   * p = {x, y, z}: 캐릭터 중심점(바닥 기준 발 높이 z). opts.airborne: 공중(점프·사다리·낙하·비행)
   */
  function judgeFloor(scene, p, opts) {
    opts = opts || {};
    const x = p.x, y = p.y;
    const z = p.z !== undefined ? p.z : footZAt(scene, x, y, 'lower');
    const propsIgnored = scene.props.filter((pr) => Math.hypot(x - pr.x, y - pr.y) <= pr.r).map((pr) => pr.kind);
    if (opts.airborne) {
      return { onFloor: false, airborne: true, floorId: null, floorName: '없음', source: '공중', tags: [], hit: null, propsIgnored, key: 'air' };
    }
    // ① 아래로 쏜 선: 발 위 RAY_START에서 시작해 처음 닿는 바닥 면
    const start = z + RULE.RAY_START;
    const all = surfacesAt(scene, x, y);
    let hit = null;
    for (const f of all) {
      if (f.z > start + RULE.EPS || f.z < start - RULE.RAY_LENGTH) continue;
      if (!hit || f.z > hit.z) hit = f;
    }
    const above = all.filter((f) => f.z > start + RULE.EPS).map((f) => f.name);
    if (!hit) return { onFloor: false, airborne: false, floorId: null, floorName: '없음', source: '바닥 없음', tags: [], hit: null, propsIgnored, above, key: 'none' };
    const walkable = hit.slope <= RULE.MAX_SLOPE_DEG + RULE.EPS;

    // ② 장판: 닿은 점이 원기둥 안이면 (가장자리 포함). 겹치면 나중 장판
    const covering = scene.patches
      .filter((pt) => Math.hypot(x - pt.x, y - pt.y) <= pt.r + RULE.EPS && Math.abs(hit.z - pt.z) <= RULE.PATCH_HALF_HEIGHT)
      .sort((a, b) => b.order - a.order);
    // ③ 칠한 영역: 지형 면에 닿았을 때만
    const paint = hit.face === 'terrain' ? paintAt(scene, x, y) : { winner: null, masks: {} };

    let floorId, source, sourceId;
    if (covering.length) { floorId = covering[0].floor; source = '장판'; sourceId = covering[0].id; }
    else if (paint.winner) { floorId = paint.winner.floor; source = '칠한 영역'; sourceId = paint.winner.id; }
    else { floorId = hit.floor; source = '메시 재질'; sourceId = hit.id; }

    return {
      onFloor: true, airborne: false, walkable,
      floorId, floorName: FLOORS[floorId].name, surface: FLOORS[floorId].surface, source, sourceId,
      tags: tagList(floorId),
      hit: { face: hit.face, id: hit.id, name: hit.name, z: hit.z, slopeDeg: hit.slope, meshFloor: FLOORS[hit.floor].name },
      rayStart: start, above,
      patchesCovering: covering.map((c) => FLOORS[c.floor].name),
      paintMasks: paint.masks,
      propsIgnored,
      key: source + ':' + sourceId,
    };
  }

  /** 이동 경로: 점유는 멈춘 자리(마지막 점)만. 지나간 장판은 통과 효과용으로 따로 모은다 */
  function judgePath(scene, pts, opts) {
    opts = opts || {};
    const passed = [];
    const step = 0.1;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
      for (let k = 0; k < n; k++) {
        const t = k / n, x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
        for (const pt of scene.patches) {
          const name = FLOORS[pt.floor].name;
          if (Math.hypot(x - pt.x, y - pt.y) <= pt.r && !passed.includes(name)) passed.push(name);
        }
      }
    }
    const last = pts[pts.length - 1];
    const final = judgeFloor(scene, last, opts);
    return { final, passedPatches: passed };
  }

  /** 옛 방식: 1m 칸 조회. 같은 장면을 1m 칸으로 찍었다면 칸마다 칸 중심의 바닥 하나를 가진다 */
  function judgeOld(scene, p, mode) {
    const cx = Math.floor(p.x), cy = Math.floor(p.y);
    const c = { x: cx + 0.5, y: cy + 0.5 };
    const s = surfacesAt(scene, c.x, c.y);
    const useUpper = mode === 'upper' && s.some((f) => f.overhead);
    c.z = footZAt(scene, c.x, c.y, useUpper ? 'upper' : 'lower');
    const r = judgeFloor(scene, c, {});
    r.cell = [cx, cy];
    return r;
  }

  /** 이동 미리보기 한 줄 (게임의 "도착 발밑 [진흙] 민첩 −1 · 이동 −1m" 형식) */
  function previewText(r) {
    if (!r.onFloor) return r.airborne ? '공중 — 바닥 효과 없음 (받던 바닥 태그 해제)' : '바닥 없음';
    if (r.walkable === false) return '설 수 없는 경사 (' + r.hit.slopeDeg.toFixed(0) + '°) — 여기에 멈출 수 없음';
    if (!r.tags.length) return '도착 발밑 ' + r.floorName + ' — 태그 없음';
    return '도착 발밑 ' + r.tags.map((t) => '[' + t.name + '] ' + t.effect).join(' · ');
  }

  return { RULE, TAGS, FLOORS, makeScene, terrainZ, surfacesAt, footZAt, paintMask, paintAt, judgeFloor, judgePath, judgeOld, previewText, distPolyline };
});
