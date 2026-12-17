// =========================================================
// 공통 유틸리티, 전국 시청·구청·군청 정밀 좌표 데이터, 유닛/포탑 스펙, 상성 및 로컬 저장
// =========================================================

function flashBtn(el, cls) {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
  setTimeout(() => el.classList.remove(cls), 320);
}

function getDist(lat1, lng1, lat2, lng2) {
  const dLat = lat2 - lat1;
  const dLng = (lng2 - lng1) * 0.82;
  return Math.hypot(dLat, dLng);
}

const provinces = [
  {
    id: 'seoul', shortName: '서울', name: '서울특별시',
    lat: 37.68, lng: 126.78,
    bounds: [[126.82, 37.45], [127.16, 37.65]],
    subRegions: [
      { id: 'seoul_gangnam',    shortName: '강남구',   name: '서울 강남구 (강남구청)',     lat: 37.5172, lng: 127.0473, status: 'online',  owner: '강남불패(군단장)' },
      { id: 'seoul_seocho',     shortName: '서초구',   name: '서울 서초구 (서초구청)',     lat: 37.4836, lng: 127.0327, status: 'empty',   owner: null },
      { id: 'seoul_songpa',     shortName: '송파구',   name: '서울 송파구 (송파구청)',     lat: 37.5145, lng: 127.1059, status: 'waiting', owner: '방장: 잠실타워' },
      { id: 'seoul_mapo',       shortName: '마포구',   name: '서울 마포구 (마포구청)',     lat: 37.5663, lng: 126.9016, status: 'empty',   owner: null },
      { id: 'seoul_jongno',     shortName: '종로구',   name: '서울 종로구 (종로구청)',     lat: 37.5735, lng: 126.9790, status: 'offline', owner: '한양지휘관' },
      { id: 'seoul_yeongdeung', shortName: '영등포구', name: '서울 영등포구 (영등포구청)', lat: 37.5264, lng: 126.8963, status: 'online',  owner: '여의도드론' }
    ]
  },
  {
    id: 'gyeonggi', shortName: '경기도', name: '경기도',
    lat: 37.16, lng: 127.48,
    bounds: [[126.65, 37.12], [127.35, 37.75]],
    subRegions: [
      { id: 'gg_suwon',    shortName: '수원시', name: '경기 수원시 (수원시청)', lat: 37.2636, lng: 127.0286, status: 'empty',   owner: null },
      { id: 'gg_seongnam', shortName: '성남시', name: '경기 성남시 (성남시청)', lat: 37.4200, lng: 127.1267, status: 'online',  owner: '판교개발자' },
      { id: 'gg_yongin',   shortName: '용인시', name: '경기 용인시 (용인시청)', lat: 37.2411, lng: 127.1776, status: 'waiting', owner: '방장: 용인전차' },
      { id: 'gg_goyang',   shortName: '고양시', name: '경기 고양시 (고양시청)', lat: 37.6584, lng: 126.8320, status: 'empty',   owner: null },
      { id: 'gg_hwaseong', shortName: '화성시', name: '경기 화성시 (화성시청)', lat: 37.1995, lng: 126.8312, status: 'offline', owner: '동탄사령관' }
    ]
  },
  {
    id: 'daejeon', shortName: '대전', name: '대전광역시',
    lat: 36.3504, lng: 127.3845,
    bounds: [[127.28, 36.26], [127.48, 36.44]],
    subRegions: [
      { id: 'dj_seo',     shortName: '서구',   name: '대전 서구 (서구청)',     lat: 36.3554, lng: 127.3838, status: 'online',  owner: '과학도시(지역 사령관)' },
      { id: 'dj_yuseong', shortName: '유성구', name: '대전 유성구 (유성구청)', lat: 36.3622, lng: 127.3561, status: 'empty',   owner: null },
      { id: 'dj_jung',    shortName: '중구',   name: '대전 중구 (중구청)',     lat: 36.3256, lng: 127.4214, status: 'waiting', owner: '방장: 성심당' },
      { id: 'dj_dong',    shortName: '동구',   name: '대전 동구 (동구청)',     lat: 36.3120, lng: 127.4549, status: 'empty',   owner: null },
      { id: 'dj_daedeok', shortName: '대덕구', name: '대전 대덕구 (대덕구청)', lat: 36.3466, lng: 127.4157, status: 'offline', owner: '대덕지휘관' }
    ]
  },
  {
    id: 'daegu', shortName: '대구', name: '대구광역시',
    lat: 35.8714, lng: 128.6014,
    bounds: [[128.48, 35.78], [128.72, 35.96]],
    subRegions: [
      { id: 'dg_jung',    shortName: '중구',   name: '대구 중구 (중구청)',     lat: 35.8693, lng: 128.6062, status: 'offline', owner: '달구벌제왕(광역 총독)' },
      { id: 'dg_suseong', shortName: '수성구', name: '대구 수성구 (수성구청)', lat: 35.8582, lng: 128.6306, status: 'online',  owner: '수성못전차' },
      { id: 'dg_dalseo',  shortName: '달서구', name: '대구 달서구 (달서구청)', lat: 35.8299, lng: 128.5326, status: 'empty',   owner: null },
      { id: 'dg_dong',    shortName: '동구',   name: '대구 동구 (동구청)',     lat: 35.8868, lng: 128.6355, status: 'waiting', owner: '방장: 동대구역' },
      { id: 'dg_buk',     shortName: '북구',   name: '대구 북구 (북구청)',     lat: 35.8858, lng: 128.5829, status: 'empty',   owner: null }
    ]
  },
  {
    id: 'gwangju', shortName: '광주', name: '광주광역시',
    lat: 35.1595, lng: 126.8526,
    bounds: [[126.75, 35.08], [126.96, 35.24]],
    subRegions: [
      { id: 'gj_seo',      shortName: '서구',   name: '광주 서구 (서구청)',     lat: 35.1519, lng: 126.8895, status: 'empty',   owner: null },
      { id: 'gj_buk',      shortName: '북구',   name: '광주 북구 (북구청)',     lat: 35.1742, lng: 126.9120, status: 'waiting', owner: '방장: 무등산' },
      { id: 'gj_gwangsan', shortName: '광산구', name: '광주 광산구 (광산구청)', lat: 35.1396, lng: 126.7936, status: 'online',  owner: '첨단드론' },
      { id: 'gj_dong',     shortName: '동구',   name: '광주 동구 (동구청)',     lat: 35.1461, lng: 126.9231, status: 'empty',   owner: null },
      { id: 'gj_nam',      shortName: '남구',   name: '광주 남구 (남구청)',     lat: 35.1329, lng: 126.9025, status: 'offline', owner: '빛고을지휘관' }
    ]
  },
  {
    id: 'gyeongnam', shortName: '경상남도', name: '경상남도',
    lat: 35.34, lng: 128.00,
    bounds: [[127.72, 34.72], [128.98, 35.42]],
    subRegions: [
      { id: 'gn_namhae',    shortName: '남해군', name: '경남 남해군 (남해군청)', lat: 34.8377, lng: 127.8924, status: 'empty',   owner: null },
      { id: 'gn_changwon',  shortName: '창원시', name: '경남 창원시 (창원시청)', lat: 35.2280, lng: 128.6818, status: 'online',  owner: '창원기갑단' },
      { id: 'gn_jinju',     shortName: '진주시', name: '경남 진주시 (진주시청)', lat: 35.1802, lng: 128.1077, status: 'waiting', owner: '방장: 남강수호자' },
      { id: 'gn_geoje',     shortName: '거제시', name: '경남 거제시 (거제시청)', lat: 34.8806, lng: 128.6211, status: 'empty',   owner: null },
      { id: 'gn_tongyeong', shortName: '통영시', name: '경남 통영시 (통영시청)', lat: 34.8544, lng: 128.4332, status: 'empty',   owner: null },
      { id: 'gn_gimhae',    shortName: '김해시', name: '경남 김해시 (김해시청)', lat: 35.2285, lng: 128.8894, status: 'offline', owner: '가야사령관' }
    ]
  },
  {
    id: 'busan', shortName: '부산', name: '부산광역시',
    lat: 35.02, lng: 129.22,
    bounds: [[128.93, 35.06], [129.22, 35.26]],
    subRegions: [
      { id: 'bs_haeundae', shortName: '해운대구', name: '부산 해운대구 (해운대구청)', lat: 35.1631, lng: 129.1636, status: 'waiting', owner: '방장: 바다사나이' },
      { id: 'bs_suyeong',  shortName: '수영구',   name: '부산 수영구 (수영구청)',     lat: 35.1456, lng: 129.1131, status: 'empty',   owner: null },
      { id: 'bs_busanjin', shortName: '부산진구', name: '부산 부산진구 (부산진구청)', lat: 35.1628, lng: 129.0532, status: 'online',  owner: '서면전차대' },
      { id: 'bs_dongnae',  shortName: '동래구',   name: '부산 동래구 (동래구청)',     lat: 35.2048, lng: 129.0837, status: 'empty',   owner: null },
      { id: 'bs_jung',     shortName: '중구',     name: '부산 중구 (중구청)',         lat: 35.1060, lng: 129.0323, status: 'offline', owner: '자갈치총독' },
      { id: 'bs_saha',     shortName: '사하구',   name: '부산 사하구 (사하구청)',     lat: 35.1045, lng: 128.9748, status: 'empty',   owner: null }
    ]
  },
  {
    id: 'jeju', shortName: '제주', name: '제주특별자치도',
    lat: 33.38, lng: 126.55,
    bounds: [[126.15, 33.18], [126.95, 33.58]],
    subRegions: [
      { id: 'jj_jeju',     shortName: '제주시',   name: '제주 제주시 (제주시청)',     lat: 33.4996, lng: 126.5312, status: 'waiting', owner: '방장: 한라산드론' },
      { id: 'jj_seogwipo', shortName: '서귀포시', name: '제주 서귀포시 (서귀포시청)', lat: 33.2541, lng: 126.5601, status: 'empty',   owner: null }
    ]
  }
];

const regions = provinces.flatMap(p => p.subRegions);

const SAVE_KEY = 'dongne_craft_conquered_v1';

function saveConqueredData() {
  try {
    const mineIds = regions.filter(r => r.status === 'mine').map(r => r.id);
    localStorage.setItem(SAVE_KEY, JSON.stringify(mineIds));
  } catch (e) {}
}

function loadConqueredData() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return;
    const mineIds = JSON.parse(raw);
    if (!Array.isArray(mineIds)) return;
    const idSet = new Set(mineIds);
    regions.forEach(r => {
      if (idSet.has(r.id)) {
        r.status = 'mine';
        r.owner = '나';
      }
    });
  } catch (e) {}
}

function getCommanderBonus() {
  const count = regions.filter(r => r.status === 'mine').length;
  return {
    count,
    energy: Math.min(250, count * 25),
    hpPct: Math.min(50, count * 5)
  };
}

loadConqueredData();

const statusColors = {
  mine: '#0284c7',
  empty: '#64748b',
  waiting: '#d97706',
  online: '#059669',
  offline: '#475569'
};

const UNIT_SPECS = {
  marine:  { name: '보병',   cost: 50,  hp: 80,  maxHp: 80,  dmg: 9,  range: 0.00044, speed: 0.0000034, type: 'ground', radius: 9,  cd: 42 },
  tank:    { name: '전차',   cost: 100, hp: 190, maxHp: 190, dmg: 26, range: 0.00062, speed: 0.0000056, type: 'ground', radius: 13, cd: 82 },
  fighter: { name: '전투기', cost: 120, hp: 115, maxHp: 115, dmg: 16, range: 0.00052, speed: 0.0000090, type: 'air',    radius: 12, cd: 48 }
};

const TURRET_SPEC = {
  cost: 90,
  maxCount: 5,
  hp: 260,
  maxHp: 260,
  dmg: 14,
  range: 0.00072,
  cd: 34,
  radius: 14
};

function getCounterMultiplier(attackerKind, targetKind) {
  if (attackerKind === 'tank' && targetKind === 'marine') return 1.5;
  if (attackerKind === 'fighter' && targetKind === 'tank') return 1.5;
  if (attackerKind === 'marine' && targetKind === 'fighter') return 1.4;
  return 1.0;
}