/*
 * 발밑 바닥 판정 자동 테스트. rules.js 의 순수 함수를 직접 부른다.
 * 브라우저: window.LBTests.run(LBRules) / Node: node run_tests.js
 * case = 규칙 초안 "애매한 경우 표"의 행 이름
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LBTests = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // input: {x, y, mode('lower'|'upper') 또는 z, airborne, path:[[x,y],...]}
  // expect: {floor, source, walkable, passed, oldFloor}
  const CASES = [
    { id: 'T01', case: '기본 — 풀 위', input: { x: 3.0, y: 7.2 }, expect: { floor: '풀', source: '칠한 영역' } },
    { id: 'T02', case: '기본 — 칠하지 않은 땅', input: { x: 11.5, y: 7.6 }, expect: { floor: '흙', source: '메시 재질' } },
    { id: 'T03', case: '경사·비탈 (완만)', input: { x: 3.3, y: 2.4 }, expect: { floor: '풀', source: '칠한 영역', walkable: true } },
    { id: 'T04', case: '경사·비탈 (가파름)', input: { x: 10.1, y: 2.0 }, expect: { floor: '바위', source: '메시 재질', walkable: false } },
    { id: 'T05', case: '낮은 벽·바위 위 (돌담 윗면)', input: { x: 4.006, y: 3.753 }, expect: { floor: '돌담 윗면', source: '메시 재질' } },
    { id: 'T06', case: '낮은 벽·바위 위 (바위 언덕 꼭대기, 자동 이끼는 장식)', input: { x: 9.3, y: 1.9 }, expect: { floor: '바위', source: '메시 재질', walkable: true } },
    { id: 'T07', case: '물가 경계 (칠 세기 0.5 안쪽)', input: { x: 5.9, y: 1.5 }, expect: { floor: '얕은 물', source: '칠한 영역', oldFloor: '풀' } },
    { id: 'T08', case: '물가 경계 (바깥쪽)', input: { x: 5.8, y: 1.5 }, expect: { floor: '풀', source: '칠한 영역' } },
    { id: 'T09', case: '칠한 영역 경계 정가운데 (칠 세기 정확히 0.5 → 위 레이어)', input: { x: 4.2, y: 5.7 }, expect: { floor: '진흙', source: '칠한 영역' } },
    { id: 'T10', case: '칠한 영역 경계 정가운데 (조금 밖)', input: { x: 4.2, y: 5.65 }, expect: { floor: '풀', source: '칠한 영역' } },
    { id: 'T11', case: '장판 두 개 겹침 (나중 장판)', input: { x: 9.05, y: 6.4 }, expect: { floor: '불 장판', source: '장판' } },
    { id: 'T12', case: '장판 가장자리 (정확히 반지름 위 = 포함)', input: { x: 7.6, y: 6.2 }, expect: { floor: '기름', source: '장판' } },
    { id: 'T13', case: '장판 가장자리 (반지름 밖)', input: { x: 7.58, y: 6.2 }, expect: { floor: '풀', source: '칠한 영역' } },
    { id: 'T14', case: '소품 위 (조약돌 무시 → 아래 바닥)', input: { x: 1.2, y: 4.6 }, expect: { floor: '풀', source: '칠한 영역', propIgnored: '조약돌' } },
    { id: 'T15', case: '공중 (점프·사다리)', input: { x: 3.0, y: 7.2, airborne: true }, expect: { floor: '없음', source: '공중' } },
    { id: 'T16', case: '이동 중 지나감 (불·기름 장판 통과, 풀에서 멈춤)', input: { path: [[10.6, 6.6], [9.5, 6.6], [8.6, 7.5]] }, expect: { floor: '풀', source: '칠한 영역', passed: ['불 장판', '기름'] } },
    { id: 'T17', case: '위아래 두 층 겹침 (다리 위)', input: { x: 6.6, y: 4.4, mode: 'upper' }, expect: { floor: '나무 다리', source: '메시 재질' } },
    { id: 'T18', case: '위아래 두 층 겹침 (다리 아래)', input: { x: 6.6, y: 4.4, mode: 'lower' }, expect: { floor: '얕은 물', source: '칠한 영역' } },
  ];

  function run(R) {
    const scene = R.makeScene();
    const results = [];
    for (const c of CASES) {
      const inp = c.input;
      let res, passed = null, oldR = null;
      if (inp.path) {
        const pts = inp.path.map((p) => ({ x: p[0], y: p[1] }));
        const out = R.judgePath(scene, pts, {});
        res = out.final; passed = out.passedPatches;
      } else {
        const p = { x: inp.x, y: inp.y };
        p.z = inp.z !== undefined ? inp.z : R.footZAt(scene, inp.x, inp.y, inp.mode || 'lower');
        res = R.judgeFloor(scene, p, { airborne: !!inp.airborne });
        oldR = R.judgeOld(scene, p, inp.mode || 'lower');
      }
      const actual = {
        floor: res.floorName, source: res.source,
        walkable: res.walkable, tags: res.tags.map((t) => '[' + t.name + '] ' + t.effect),
        hitFace: res.hit ? res.hit.name : null,
        hitZ: res.hit ? +res.hit.z.toFixed(3) : null,
        slopeDeg: res.hit ? +res.hit.slopeDeg.toFixed(1) : null,
        propsIgnored: res.propsIgnored,
        passed: passed, oldFloor: oldR ? oldR.floorName : null, oldCell: oldR ? oldR.cell : null,
        preview: R.previewText(res),
      };
      const e = c.expect, fails = [];
      if (e.floor !== undefined && actual.floor !== e.floor) fails.push('바닥 ' + actual.floor + ' ≠ ' + e.floor);
      if (e.source !== undefined && actual.source !== e.source) fails.push('출처 ' + actual.source + ' ≠ ' + e.source);
      if (e.walkable !== undefined && actual.walkable !== e.walkable) fails.push('설 수 있음 ' + actual.walkable + ' ≠ ' + e.walkable);
      if (e.passed !== undefined && JSON.stringify(actual.passed) !== JSON.stringify(e.passed)) fails.push('지나간 장판 ' + JSON.stringify(actual.passed));
      if (e.oldFloor !== undefined && actual.oldFloor !== e.oldFloor) fails.push('옛 방식 ' + actual.oldFloor + ' ≠ ' + e.oldFloor);
      if (e.propIgnored !== undefined && !actual.propsIgnored.includes(e.propIgnored)) fails.push('무시한 소품 없음');
      results.push({ id: c.id, case: c.case, input: inp, expect: e, actual, pass: fails.length === 0, fails });
    }
    return {
      total: results.length,
      passed: results.filter((r) => r.pass).length,
      failed: results.filter((r) => !r.pass).length,
      results,
    };
  }

  return { CASES, run };
});
