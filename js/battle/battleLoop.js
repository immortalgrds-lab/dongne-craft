// =========================================================
// PvP 호스트/게스트 전투 동기화(투사체·폭발·사망 효과음·이동 보간 포함), 교전 중 강제 이동, 메인 battleLoop()
// =========================================================

function handleGuestCommandOnHost(cmd) {
  if (!battleState || battleState.ended) return;
  const st = battleState;

  if (cmd.type === 'SPAWN') {
    const spec = UNIT_SPECS[cmd.kind];
    const ePop = st.units.filter(u => u.team === 'enemy').length;
    if (!spec || ePop >= 30 || st.enemyEnergy < spec.cost) return;
    st.enemyEnergy -= spec.cost;
    const lat = st.eBase.lat + (Math.random() - 0.5) * 0.00008;
    const lng = st.eBase.lng + (Math.random() - 0.5) * 0.00009;
    const u = createUnit('enemy', cmd.kind, lat, lng, st.eBase.nodeId);
    if (st.enemyRallyPoint) setUnitRoadTarget(u, st.enemyRallyPoint.lat, st.enemyRallyPoint.lng);
  } else if (cmd.type === 'MOVE' && Array.isArray(cmd.unitIds)) {
    const units = st.units.filter(u => u.team === 'enemy' && cmd.unitIds.includes(u.id));
    if (units.length === 0) return;
    const forceUntil = cmd.force ? (st.frame + (typeof FORCE_MOVE_DURATION_FRAMES === 'number' ? FORCE_MOVE_DURATION_FRAMES : 75)) : 0;
    units.forEach(u => {
      u.attackTargetId = null;
      u.lastChaseNodeId = null;
      u.forceMove = !!cmd.force;
      u.forceMoveUntil = forceUntil;
    });
    assignGroupRoadTarget(units, cmd.lat, cmd.lng);
  } else if (cmd.type === 'ATTACK' && Array.isArray(cmd.unitIds)) {
    const units = st.units.filter(u => u.team === 'enemy' && cmd.unitIds.includes(u.id));
    if (units.length === 0) return;
    const realTargetId = (cmd.targetId === 'enemyBase') ? 'playerBase' : cmd.targetId;
    const resolved = resolveAttackTarget(st, realTargetId);
    if (!resolved) return;
    units.forEach(u => {
      u.forceMove = false;
      u.forceMoveUntil = 0;
      u.attackTargetId = realTargetId;
      u.lastChaseNodeId = null;
    });
    assignGroupRoadTarget(units, resolved.obj.lat, resolved.obj.lng);
  } else if (cmd.type === 'RALLY') {
    st.enemyRallyPoint = { lat: cmd.lat, lng: cmd.lng };
  } else if (cmd.type === 'TURRET') {
    const eTurrets = st.turrets.filter(t => t.team === 'enemy').length;
    if (eTurrets >= TURRET_SPEC.maxCount || st.enemyEnergy < TURRET_SPEC.cost) return;
    st.enemyEnergy -= TURRET_SPEC.cost;
    st.turrets.push({
      id: nextUnitId++, team: 'enemy', lat: cmd.lat, lng: cmd.lng,
      hp: TURRET_SPEC.hp, maxHp: TURRET_SPEC.maxHp,
      dmg: TURRET_SPEC.dmg, range: TURRET_SPEC.range,
      cd: 0, maxCd: TURRET_SPEC.cd,
      angle: Math.atan2(-(st.landmark.lat - cmd.lat), (st.landmark.lng - cmd.lng) * 0.82),
      fireFlash: 0
    });
  } else if (cmd.type === 'AIRSTRIKE') {
    if (st.enemyAirstrikeCd > 0 || st.enemyEnergy < 80) return;
    st.enemyEnergy -= 80;
    st.enemyAirstrikeCd = AIRSTRIKE_MAX_CD;
    spawnExplosion(cmd.lat, cmd.lng, 1.8);
    if (isPointInVision(cmd.lat, cmd.lng)) playSfx('explosion');
    st.units.forEach(u => {
      if (u.team === 'player' && getDist(u.lat, u.lng, cmd.lat, cmd.lng) < 0.00060) u.hp -= 95;
    });
    st.turrets.forEach(t => {
      if (t.team === 'player' && getDist(t.lat, t.lng, cmd.lat, cmd.lng) < 0.00060) t.hp -= 95;
    });
    if (getDist(st.pBase.lat, st.pBase.lng, cmd.lat, cmd.lng) < 0.00060) st.pBase.hp -= 95;
  } else if (cmd.type === 'UPGRADE') {
    const upg = st.enemyUpgrades;
    const type = cmd.target;
    const lv = upg[type];
    const isRun = (type === 'atk' ? upg.atkMax > 0 : upg.defMax > 0);
    if (lv >= 3 || isRun) return;
    const cost = UPGRADE_COSTS[lv];
    if (st.enemyEnergy < cost) return;
    st.enemyEnergy -= cost;
    if (type === 'atk') { upg.atkProg = 1; upg.atkMax = UPGRADE_TIMES[lv]; }
    else { upg.defProg = 1; upg.defMax = UPGRADE_TIMES[lv]; }
  }
}

// 게스트 화면에서 발사 각도와 사거리를 기준으로 실제 교전 대상을 추정
function findGuestShotTarget(st, shooter, isTurret) {
  const range = isTurret ? TURRET_SPEC.range : (UNIT_SPECS[shooter.kind]?.range || 0.00052);
  let best = null;
  let bestScore = Infinity;

  const evaluate = (obj, extraR, isUnit) => {
    if (!obj || obj.hp <= 0) return;
    const d = getDist(shooter.lat, shooter.lng, obj.lat, obj.lng);
    const maxR = range + extraR;
    if (d > maxR) return;

    const aimAng = Math.atan2(-(obj.lat - shooter.lat), (obj.lng - shooter.lng) * 0.82);
    const diff = Math.abs(Math.atan2(Math.sin(aimAng - shooter.angle), Math.cos(aimAng - shooter.angle)));
    if (diff > 0.85) return;

    const score = diff * 2.5 + (d / maxR) * 0.6;
    if (score < bestScore) {
      bestScore = score;
      best = {
        lat: obj.lat,
        lng: obj.lng,
        id: isUnit ? obj.id : null,
        kind: isUnit ? obj.kind : null
      };
    }
  };

  for (const other of st.units) {
    if (other.team !== shooter.team) evaluate(other, 0.00014, true);
  }
  if (!isTurret) {
    for (const t of st.turrets) {
      if (t.team !== shooter.team) evaluate(t, 0.00016, false);
    }
    const oppBase = (shooter.team === 'player') ? st.eBase : st.pBase;
    evaluate(oppBase, 0.00028, false);
  }

  if (best) return best;

  const fallbackDist = range * 0.65;
  return {
    lat: shooter.lat - Math.sin(shooter.angle) * fallbackDist,
    lng: shooter.lng + (Math.cos(shooter.angle) * fallbackDist) / 0.82,
    id: null,
    kind: null
  };
}

// 게스트 화면에 병종/포탑별 투사체 및 발사 효과음 생성
function spawnGuestShotLasers(st, shooter, isTurret) {
  const target = findGuestShotTarget(st, shooter, isTurret);
  const kind = isTurret ? 'turret' : shooter.kind;
  const visible = isPointInVision(shooter.lat, shooter.lng) || isPointInVision(target.lat, target.lng);
  if (visible) playSfx(`${kind}_fire`);

  if (isTurret) {
    const burstDelays = [0, 4, 8, 12, 17];
    burstDelays.forEach((delay, b) => {
      const isFinisher = (b === burstDelays.length - 1);
      const side = (b % 2 === 0) ? -1 : 1;
      const offLat = (Math.random() - 0.5) * 0.00005;
      const offLng = (Math.random() - 0.5) * 0.00006;
      st.lasers.push({
        lat1: shooter.lat, lng1: shooter.lng,
        lat2: target.lat + offLat,
        lng2: target.lng + offLng,
        offLat,
        offLng,
        kind: 'turret',
        team: shooter.team,
        targetId: target.id,
        targetKind: target.kind,
        side,
        isHeavy: isFinisher,
        color: shooter.team === 'player' ? '#facc15' : '#fb7185',
        delay,
        life: isFinisher ? 13 : 11,
        maxLife: isFinisher ? 13 : 11
      });
    });
  } else if (kind === 'marine') {
    for (let b = 0; b < 4; b++) {
      const offLat = (Math.random() - 0.5) * 0.00004;
      const offLng = (Math.random() - 0.5) * 0.00005;
      st.lasers.push({
        lat1: shooter.lat, lng1: shooter.lng,
        lat2: target.lat + offLat,
        lng2: target.lng + offLng,
        offLat,
        offLng,
        kind: 'marine',
        targetId: target.id,
        targetKind: target.kind,
        color: shooter.team === 'player' ? '#fef08a' : '#fca5a5',
        delay: b * 3,
        life: 10,
        maxLife: 10
      });
    }
  } else if (kind === 'tank') {
    st.lasers.push({
      lat1: shooter.lat, lng1: shooter.lng,
      lat2: target.lat, lng2: target.lng,
      kind: 'tank',
      angle: shooter.angle,
      targetId: target.id,
      targetKind: target.kind,
      color: shooter.team === 'player' ? '#f59e0b' : '#ef4444',
      delay: 0,
      life: 16,
      maxLife: 16
    });
  } else if (kind === 'fighter') {
    for (let m = 0; m < 2; m++) {
      const offLat = (Math.random() - 0.5) * 0.00003;
      const offLng = (Math.random() - 0.5) * 0.00003;
      st.lasers.push({
        lat1: shooter.lat, lng1: shooter.lng,
        lat2: target.lat + offLat,
        lng2: target.lng + offLng,
        offLat,
        offLng,
        kind: 'fighter',
        targetId: target.id,
        targetKind: target.kind,
        color: shooter.team === 'player' ? '#38bdf8' : '#f87171',
        delay: m * 4,
        life: 18,
        maxLife: 18
      });
    }
  }
}

function applyHostStateOnGuest(snap) {
  if (!battleState || battleState.ended) return;
  const st = battleState;
  const nowMs = performance.now();

  if (!st.guestShotGuard) st.guestShotGuard = new Map();
  if (!st.guestSeenFxIds) st.guestSeenFxIds = new Set();

  const prevUnits = st.units || [];
  const prevTurrets = st.turrets || [];
  const prevUnitMap = new Map(prevUnits.map(u => [u.id, u]));
  const prevTurretMap = new Map(prevTurrets.map(t => [t.id, t]));
  const hadSyncedBefore = !!st.guestSyncedOnce;
  st.guestSyncedOnce = true;

  const prevPLat = st.pBase.lat;
  const prevPLng = st.pBase.lng;
  st.pBase.hp = snap.eHp; st.pBase.lat = snap.eLat; st.pBase.lng = snap.eLng;
  st.eBase.hp = snap.pHp; st.eBase.lat = snap.pLat; st.eBase.lng = snap.pLng;
  st.energy = snap.eEnergy;
  st.airstrikeCd = snap.eAirCd || 0;
  if (snap.eUpg) st.upgrades = snap.eUpg;

  if (!st.guestSyncedBaseCam && snap.eLat && snap.eLng) {
    st.guestSyncedBaseCam = true;
    if (getDist(prevPLat, prevPLng, st.pBase.lat, st.pBase.lng) > 0.0006) {
      const defaultPitch = (typeof BATTLE_DEFAULT_PITCH === 'number') ? BATTLE_DEFAULT_PITCH : 46;
      map.easeTo({
        center: [st.pBase.lng * 0.80 + st.landmark.lng * 0.20, st.pBase.lat * 0.80 + st.landmark.lat * 0.20],
        zoom: 15.4,
        pitch: is3DView ? defaultPitch : 0,
        duration: 500
      });
    }
  }

  if (snap.lm) {
    const prevOwner = st.landmark.owner;
    const prevContested = st.landmark.contested;
    st.landmark.owner = snap.lm.owner === 'player' ? 'enemy' : (snap.lm.owner === 'enemy' ? 'player' : 'neutral');
    st.landmark.progress = -(snap.lm.progress || 0);
    st.landmark.contested = !!snap.lm.contested;
    st.landmark.empty = !!snap.lm.empty;

    if (st.landmark.owner !== prevOwner) {
      if (st.landmark.owner === 'player') {
        playSfx('spawn');
        triggerLandmarkAlert(st, `🚩 ${st.landmark.name} 아군 점령!`, '⚡ 에너지 획득 2배 발동', 'player');
      } else if (st.landmark.owner === 'enemy') {
        triggerLandmarkAlert(st, `🚨 ${st.landmark.name} 적군 점령!`, '적군 자원 2배 · 탈환 필요', 'enemy');
      } else {
        triggerLandmarkAlert(st, `🏳️ ${st.landmark.name} 점령 해제`, '중립 상태로 전환됨', 'neutral');
      }
    } else if (!prevContested && st.landmark.contested) {
      if (!st.lastLandmarkContestAlertAt || nowMs - st.lastLandmarkContestAlertAt > 4500) {
        st.lastLandmarkContestAlertAt = nowMs;
        triggerLandmarkAlert(st, `⚔️ ${st.landmark.name} 교전 발생!`, '청사 쟁탈전 진행 중', 'contest');
      }
    }
  }

  const firingUnits = [];
  st.units = (snap.units || []).map(arr => {
    const id = arr[0];
    const kind = KIND_LIST[arr[2]] || 'marine';
    const spec = UNIT_SPECS[kind];
    const prev = prevUnitMap.get(id);
    const isFiring = (arr[9] === 1);

    const u = {
      id,
      team: arr[1] === 1 ? 'player' : 'enemy',
      kind,
      type: spec.type,
      lat: prev ? prev.lat : arr[3],
      lng: prev ? prev.lng : arr[4],
      syncLat: arr[3],
      syncLng: arr[4],
      hp: arr[5],
      maxHp: arr[6],
      angle: arr[7],
      moving: arr[8] === 1,
      fireFlash: isFiring ? 7 : (prev ? prev.fireFlash : 0),
      radius: spec.radius,
      settledFrames: 0,
      moveOrderId: null,
      moveOrderDest: null,
      path: [],
      attackTargetId: null
    };
    if (isFiring) firingUnits.push(u);
    return u;
  });

  const firingTurrets = [];
  st.turrets = (snap.turrets || []).map(arr => {
    const id = arr[0];
    const prev = prevTurretMap.get(id);
    const isFiring = (arr[7] === 1);
    const t = {
      id,
      team: arr[1] === 1 ? 'player' : 'enemy',
      lat: arr[2],
      lng: arr[3],
      hp: arr[4],
      maxHp: arr[5],
      angle: arr[6],
      fireFlash: isFiring ? 18 : (prev ? prev.fireFlash : 0)
    };
    if (isFiring) firingTurrets.push(t);
    return t;
  });

  const aliveUnitIds = new Set(st.units.map(u => u.id));
  const aliveTurretIds = new Set(st.turrets.map(t => t.id));

  if (hadSyncedBefore) {
    prevUnits.forEach(prevU => {
      if (!aliveUnitIds.has(prevU.id)) {
        st.guestShotGuard.delete(`u_${prevU.id}`);
        if (isPointInVision(prevU.lat, prevU.lng)) {
          spawnExplosion(prevU.lat, prevU.lng, prevU.kind === 'tank' ? 1.35 : 0.95);
          playSfx(`death_${prevU.kind}_${prevU.team}`);
        }
      }
    });

    prevTurrets.forEach(prevT => {
      if (!aliveTurretIds.has(prevT.id)) {
        st.guestShotGuard.delete(`t_${prevT.id}`);
        spawnExplosion(prevT.lat, prevT.lng, 1.45);
        if (isPointInVision(prevT.lat, prevT.lng)) {
          playSfx(`death_turret_${prevT.team}`);
        }
      }
    });
  }

  const unitShotMinGap = { marine: 460, tank: 950, fighter: 520 };
  firingUnits.forEach(u => {
    const key = `u_${u.id}`;
    const minGap = unitShotMinGap[u.kind] || 480;
    const lastAt = st.guestShotGuard.get(key) || 0;
    if (nowMs - lastAt >= minGap) {
      st.guestShotGuard.set(key, nowMs);
      spawnGuestShotLasers(st, u, false);
    }
  });

  firingTurrets.forEach(t => {
    const key = `t_${t.id}`;
    const lastAt = st.guestShotGuard.get(key) || 0;
    if (nowMs - lastAt >= 420) {
      st.guestShotGuard.set(key, nowMs);
      spawnGuestShotLasers(st, t, true);
    }
  });

  if (Array.isArray(snap.bigFx)) {
    snap.bigFx.forEach(arr => {
      const [fxId, fxLat, fxLng, fxScale] = arr;
      if (st.guestSeenFxIds.has(fxId)) return;
      st.guestSeenFxIds.add(fxId);

      const alreadyLocal = st.explosions.some(ex =>
        ex.scale >= 1.6 && getDist(ex.lat, ex.lng, fxLat, fxLng) < 0.00025
      );
      if (!alreadyLocal) {
        spawnExplosion(fxLat, fxLng, fxScale || 1.8);
        st.effects.push({ lat: fxLat, lng: fxLng, color: '#ef4444', r: 10, maxR: 90, alpha: 1 });
        if (isPointInVision(fxLat, fxLng)) playSfx('explosion');
      }
    });
  }

  st.selectedUnitIds = st.selectedUnitIds.filter(id => aliveUnitIds.has(id));

  if (snap.winner) {
    const destroyedBase = (snap.winner === 'guest') ? st.eBase : st.pBase;
    if (destroyedBase) {
      spawnExplosion(destroyedBase.lat, destroyedBase.lng, 2.0);
      playSfx('explosion');
    }
    finishBattle(snap.winner === 'guest');
    return;
  }
  updateBattleHUD();
}

function resolveAttackTarget(st, targetId) {
  if (targetId === 'enemyBase') return st.eBase.hp > 0 ? { obj: st.eBase, isBase: true, isTurret: false } : null;
  if (targetId === 'playerBase') return st.pBase.hp > 0 ? { obj: st.pBase, isBase: true, isTurret: false } : null;
  const foundUnit = st.units.find(x => x.id === targetId && x.hp > 0);
  if (foundUnit) return { obj: foundUnit, isBase: false, isTurret: false };
  const foundTurret = st.turrets.find(t => t.id === targetId && t.hp > 0);
  return foundTurret ? { obj: foundTurret, isBase: false, isTurret: true } : null;
}

function battleLoop() {
  if (mode !== 'battle' || !battleState) return;
  const st = battleState;
  st.frame++;

  if (!st.eBase.discovered && isPointInVision(st.eBase.lat, st.eBase.lng)) {
    st.eBase.discovered = true;
    playSfx('select');
  }

  checkPlayerBaseDanger(st);

  if (typeof isPvpGuest === 'function' && isPvpGuest()) {
    st.units.forEach(u => {
      if (u.fireFlash > 0) u.fireFlash--;
      if (typeof u.syncLat === 'number' && typeof u.syncLng === 'number') {
        const d = getDist(u.lat, u.lng, u.syncLat, u.syncLng);
        if (d > 0.0015 || d < 0.000001) {
          u.lat = u.syncLat;
          u.lng = u.syncLng;
        } else {
          u.lat += (u.syncLat - u.lat) * 0.28;
          u.lng += (u.syncLng - u.lng) * 0.28;
        }
      }
    });
    st.turrets.forEach(t => {
      if (t.fireFlash > 0) t.fireFlash--;
    });

    if (st.frame % 10 === 0) updateCursor();
    if (typeof applyBattleMapPan === 'function') applyBattleMapPan();
    drawBattle();
    if (st.frame % 3 === 0) drawMinimap();
    battleLoopId = requestAnimationFrame(battleLoop);
    return;
  }

  const isPvpHost = (typeof mpState !== 'undefined' && mpState.active && mpState.role === 'host');

  st.energy = Math.min(999, st.energy + (st.landmark.owner === 'player' ? 0.28 : 0.12));
  st.enemyEnergy = Math.min(999, st.enemyEnergy + (st.landmark.owner === 'enemy' ? 0.28 : 0.12));
  if (st.airstrikeCd > 0) {
    st.airstrikeCd--;
    if (st.frame % 3 === 0) updateAirstrikeButtonUI(Math.floor(st.energy));
  }
  if (st.enemyAirstrikeCd > 0) st.enemyAirstrikeCd--;

  const upg = st.upgrades;
  if (upg.atkMax > 0) {
    upg.atkProg++;
    if (upg.atkProg >= upg.atkMax) completeBaseUpgrade('atk');
    else if (st.frame % 3 === 0) renderUpgradeButton('atk', upg.atk, upg.atkProg, upg.atkMax, Math.floor(st.energy));
  }
  if (upg.defMax > 0) {
    upg.defProg++;
    if (upg.defProg >= upg.defMax) completeBaseUpgrade('def');
    else if (st.frame % 3 === 0) renderUpgradeButton('def', upg.def, upg.defProg, upg.defMax, Math.floor(st.energy));
  }

  const eUpg = st.enemyUpgrades;
  if (eUpg.atkMax > 0) {
    eUpg.atkProg++;
    if (eUpg.atkProg >= eUpg.atkMax) { eUpg.atk++; eUpg.atkProg = 0; eUpg.atkMax = 0; }
  }
  if (eUpg.defMax > 0) {
    eUpg.defProg++;
    if (eUpg.defProg >= eUpg.defMax) {
      eUpg.def++; eUpg.defProg = 0; eUpg.defMax = 0;
      const mult = 1 + eUpg.def * 0.15;
      st.units.forEach(u => {
        if (u.team === 'enemy' && u.hp > 0) {
          const prev = u.maxHp;
          u.maxHp = Math.round(UNIT_SPECS[u.kind].hp * mult);
          u.hp = Math.min(u.maxHp, u.hp + (u.maxHp - prev));
        }
      });
    }
  }

  if (st.frame % 60 === 0) {
    st.units.forEach(u => {
      if (u.hp <= 0 || u.hp >= u.maxHp) return;
      const base = u.team === 'player' ? st.pBase : st.eBase;
      if (getDist(u.lat, u.lng, base.lat, base.lng) <= 0.00055) {
        u.hp = Math.min(u.maxHp, u.hp + Math.max(4, Math.round(u.maxHp * 0.05)));
        if (u.team === 'player') spawnFloatingText(u.lat, u.lng, '+', '#4ade80');
      }
    });
  }

  if (!isPvpHost && st.frame % STANDARD_AI.thinkInterval === 0) runEnemyAI(st);

  // 청사 위치 또는 청사 바로 앞 도로에 주둔한 유닛을 모두 점령 인원으로 인정
  const prevContested = st.landmark.contested;
  let pNear = 0, eNear = 0;
  st.units.forEach(u => {
    const dOffice = getDist(u.lat, u.lng, st.landmark.lat, st.landmark.lng);
    const dRoad = (typeof st.landmark.roadLat === 'number')
      ? getDist(u.lat, u.lng, st.landmark.roadLat, st.landmark.roadLng)
      : Infinity;
    if (dOffice < 0.00062 || dRoad < 0.00048) {
      if (u.team === 'player') pNear++;
      else eNear++;
    }
  });
  st.landmark.contested = (pNear > 0 && eNear > 0);
  st.landmark.empty = (pNear === 0 && eNear === 0);

  const prevOwner = st.landmark.owner;
  if (pNear > 0 && eNear === 0) {
    st.landmark.progress = Math.min(100, st.landmark.progress + 0.95 + Math.min(1.5, (pNear - 1) * 0.4));
    if (st.landmark.progress >= 100) st.landmark.owner = 'player';
  } else if (eNear > 0 && pNear === 0) {
    st.landmark.progress = Math.max(-100, st.landmark.progress - (0.95 + Math.min(1.5, (eNear - 1) * 0.4)));
    if (st.landmark.progress <= -100) st.landmark.owner = 'enemy';
  } else if (pNear === 0 && eNear === 0) {
    st.landmark.owner = 'neutral';
    if (st.landmark.progress > 0) st.landmark.progress = Math.max(0, st.landmark.progress - 1.6);
    else if (st.landmark.progress < 0) st.landmark.progress = Math.min(0, st.landmark.progress + 1.6);
  }

  if (st.landmark.owner !== prevOwner) {
    if (st.landmark.owner === 'player') {
      playSfx('spawn');
      st.effects.push({ lat: st.landmark.lat, lng: st.landmark.lng, color: '#38bdf8', r: 14, maxR: 65, alpha: 1 });
      triggerLandmarkAlert(st, `🚩 ${st.landmark.name} 아군 점령!`, '⚡ 에너지 획득 2배 발동', 'player');
    } else if (st.landmark.owner === 'enemy') {
      st.effects.push({ lat: st.landmark.lat, lng: st.landmark.lng, color: '#ef4444', r: 14, maxR: 65, alpha: 1 });
      triggerLandmarkAlert(st, `🚨 ${st.landmark.name} 적군 점령!`, '적군 자원 2배 · 탈환 필요', 'enemy');
    } else {
      st.effects.push({ lat: st.landmark.lat, lng: st.landmark.lng, color: '#facc15', r: 12, maxR: 52, alpha: 1 });
      triggerLandmarkAlert(st, `🏳️ ${st.landmark.name} 점령 해제`, '중립 상태로 전환됨', 'neutral');
    }
    updateBattleHUD();
  } else if (!prevContested && st.landmark.contested) {
    const now = performance.now();
    if (!st.lastLandmarkContestAlertAt || now - st.lastLandmarkContestAlertAt > 4500) {
      st.lastLandmarkContestAlertAt = now;
      triggerLandmarkAlert(st, `⚔️ ${st.landmark.name} 교전 발생!`, '청사 쟁탈전 진행 중', 'contest');
    }
  }

  const playerAtkMult = 1 + st.upgrades.atk * 0.15;
  const enemyAtkMult = 1 + st.enemyUpgrades.atk * 0.15;

  st.turrets.forEach(t => {
    if (t.cd > 0) t.cd--;
    if (t.fireFlash > 0) t.fireFlash--;

    let bestTarget = null, minD = t.range;
    for (const u of st.units) {
      if (u.team !== t.team && u.hp > 0) {
        const d = getDist(t.lat, t.lng, u.lat, u.lng);
        if (d < minD) { minD = d; bestTarget = u; }
      }
    }
    if (bestTarget) {
      t.angle = Math.atan2(-(bestTarget.lat - t.lat), (bestTarget.lng - t.lng) * 0.82);
      if (t.cd <= 0) {
        bestTarget.hp -= Math.round(t.dmg * (t.team === 'player' ? playerAtkMult : enemyAtkMult));
        t.cd = t.maxCd; t.fireFlash = 18;
        if (isPointInVision(t.lat, t.lng)) playSfx('turret_fire');

        const burstDelays = [0, 4, 8, 12, 17];
        burstDelays.forEach((delay, b) => {
          const isFinisher = (b === burstDelays.length - 1);
          const side = (b % 2 === 0) ? -1 : 1;
          const offLat = (Math.random() - 0.5) * 0.00005;
          const offLng = (Math.random() - 0.5) * 0.00006;
          st.lasers.push({
            lat1: t.lat, lng1: t.lng,
            lat2: bestTarget.lat + offLat,
            lng2: bestTarget.lng + offLng,
            offLat,
            offLng,
            kind: 'turret',
            team: t.team,
            targetId: bestTarget.id,
            targetKind: bestTarget.kind || null,
            side,
            isHeavy: isFinisher,
            color: t.team === 'player' ? '#facc15' : '#fb7185',
            delay,
            life: isFinisher ? 13 : 11,
            maxLife: isFinisher ? 13 : 11
          });
        });
      }
    }
  });

  st.units.forEach(u => {
    if (u.cd > 0) u.cd--;
    if (u.fireFlash > 0) u.fireFlash--;
    u.moving = false;

    // 강제 이동 유지 시간이 지나면 자동으로 해제
    if (u.forceMove && u.forceMoveUntil && st.frame >= u.forceMoveUntil) {
      u.forceMove = false;
      u.forceMoveUntil = 0;
    }

    let target = null;

    if (u.attackTargetId !== null) {
      const resolved = resolveAttackTarget(st, u.attackTargetId);
      if (!resolved) {
        u.attackTargetId = null; u.lastChaseNodeId = null;
      } else {
        const d = getDist(u.lat, u.lng, resolved.obj.lat, resolved.obj.lng);
        const extraRange = resolved.isBase ? 0.00014 : (resolved.isTurret ? 0.00008 : 0);
        if (d <= u.range + extraRange) {
          target = resolved.obj;
        } else if (st.frame % 25 === 0 || u.path.length === 0) {
          setUnitRoadTarget(u, resolved.obj.lat, resolved.obj.lng);
          if (u.moveOrderDest) {
            u.moveOrderDest.lat = resolved.obj.lat;
            u.moveOrderDest.lng = resolved.obj.lng;
          }
        }
      }
    }

    // 강제 이동 중에는 사거리 내 적/포탑/본진을 자동으로 붙잡아 멈추지 않고 이동 경로를 우선 수행
    if (!target && !u.forceMove) {
      let minDist = u.range;
      const enemyBase = u.team === 'player' ? st.eBase : st.pBase;

      st.units.forEach(other => {
        if (other.team !== u.team && other.hp > 0) {
          const d = getDist(u.lat, u.lng, other.lat, other.lng);
          if (d < minDist) { minDist = d; target = other; }
        }
      });
      st.turrets.forEach(t => {
        if (t.team !== u.team && t.hp > 0) {
          const d = getDist(u.lat, u.lng, t.lat, t.lng);
          if (d < minDist) { minDist = d; target = t; }
        }
      });
      if (!target && getDist(u.lat, u.lng, enemyBase.lat, enemyBase.lng) < u.range + 0.00014) target = enemyBase;
    }

    if (target) {
      u.angle = Math.atan2(-(target.lat - u.lat), (target.lng - u.lng) * 0.82);
      if (u.cd <= 0) {
        const counterMult = target.kind ? getCounterMultiplier(u.kind, target.kind) : 1.0;
        target.hp -= Math.round(u.dmg * counterMult * (u.team === 'player' ? playerAtkMult : enemyAtkMult));
        u.cd = u.maxCd; u.fireFlash = 7;

        const tId = (target.id !== undefined) ? target.id : null;
        const tKind = target.kind || null;

        if (counterMult > 1.0 && Math.random() < 0.35 && isPointInVision(target.lat, target.lng)) {
          spawnFloatingText(target.lat, target.lng, '상성!', '#facc15');
        }
        if (isPointInVision(u.lat, u.lng)) playSfx(`${u.kind}_fire`);

        if (u.kind === 'marine') {
          for (let b = 0; b < 4; b++) {
            const offLat = (Math.random() - 0.5) * 0.00004;
            const offLng = (Math.random() - 0.5) * 0.00005;
            st.lasers.push({
              lat1: u.lat, lng1: u.lng,
              lat2: target.lat + offLat,
              lng2: target.lng + offLng,
              offLat,
              offLng,
              kind: 'marine',
              targetId: tId,
              targetKind: tKind,
              color: u.team === 'player' ? '#fef08a' : '#fca5a5',
              delay: b * 3,
              life: 10,
              maxLife: 10
            });
          }
        } else if (u.kind === 'tank') {
          st.lasers.push({
            lat1: u.lat, lng1: u.lng,
            lat2: target.lat, lng2: target.lng,
            kind: 'tank',
            angle: u.angle,
            targetId: tId,
            targetKind: tKind,
            color: u.team === 'player' ? '#f59e0b' : '#ef4444',
            delay: 0,
            life: 16,
            maxLife: 16
          });
        } else if (u.kind === 'fighter') {
          for (let m = 0; m < 2; m++) {
            const offLat = (Math.random() - 0.5) * 0.00003;
            const offLng = (Math.random() - 0.5) * 0.00003;
            st.lasers.push({
              lat1: u.lat, lng1: u.lng,
              lat2: target.lat + offLat,
              lng2: target.lng + offLng,
              offLat,
              offLng,
              kind: 'fighter',
              targetId: tId,
              targetKind: tKind,
              color: u.team === 'player' ? '#38bdf8' : '#f87171',
              delay: m * 4,
              life: 18,
              maxLife: 18
            });
          }
        } else {
          st.lasers.push({
            lat1: u.lat, lng1: u.lng, lat2: target.lat, lng2: target.lng,
            kind: u.kind, targetId: tId, targetKind: tKind,
            color: u.team === 'player' ? '#38bdf8' : '#f87171',
            delay: 0, life: 8, maxLife: 8
          });
        }
      }
    } else if (u.path.length > 0) {
      const wp = u.path[0];
      const dist = getDist(u.lat, u.lng, wp.lat, wp.lng);

      let blockedAtGoal = false;
      if (!u.forceMove && u.path.length === 1 && u.attackTargetId === null && dist < 0.00055) {
        for (const other of st.units) {
          if (other.id === u.id || other.hp <= 0 || other.team !== u.team || other.type !== u.type || other.moving) continue;
          const minSep = getPairMinSep(u, other);
          if (getDist(other.lat, other.lng, wp.lat, wp.lng) < minSep * 0.9 &&
              getDist(u.lat, u.lng, other.lat, other.lng) <= minSep * 1.15) {
            blockedAtGoal = true;
            break;
          }
        }
      }

      if (dist <= u.speed * 1.4 || blockedAtGoal) {
        if (!blockedAtGoal) {
          u.lat = wp.lat; u.lng = wp.lng;
          if (wp.id !== undefined) u.nodeId = wp.id;
        }
        u.path.shift();
        if (u.path.length === 0) {
          u.forceMove = false;
          u.forceMoveUntil = 0;
          u.moveOrderId = null;
          u.moveOrderDest = null;
        } else {
          u.moving = true;
        }
      } else {
        const dLat = wp.lat - u.lat, dLng = wp.lng - u.lng;
        u.lat += (dLat / dist) * u.speed;
        u.lng += (dLng / dist) * (u.speed / 0.82);
        u.angle = Math.atan2(-dLat, dLng * 0.82);
        u.moving = true;
      }
    } else {
      u.forceMove = false;
      u.forceMoveUntil = 0;
      u.moveOrderId = null;
      u.moveOrderDest = null;
    }

    if (u.moving) u.settledFrames = 0;
    else u.settledFrames = Math.min(1000, (u.settledFrames || 0) + 1);
  });

  separateOverlappingUnits(st);

  const prevCount = st.selectedUnitIds.length;
  st.units = st.units.filter(u => {
    if (u.hp <= 0) {
      if (isPointInVision(u.lat, u.lng)) {
        spawnExplosion(u.lat, u.lng, u.kind === 'tank' ? 1.35 : 0.95);
        playSfx(`death_${u.kind}_${u.team}`);
      }
      return false;
    }
    return true;
  });

  st.turrets = st.turrets.filter(t => {
    if (t.hp <= 0) {
      spawnExplosion(t.lat, t.lng, 1.45);
      if (isPointInVision(t.lat, t.lng)) {
        playSfx(`death_turret_${t.team}`);
      }
      return false;
    }
    return true;
  });

  if (prevCount > 0) {
    const aliveIds = new Set(st.units.map(u => u.id));
    st.selectedUnitIds = st.selectedUnitIds.filter(id => aliveIds.has(id));
    if (st.selectedUnitIds.length !== prevCount) {
      if (st.selectedUnitIds.length === 0 && typeof activeRosterGroup !== 'undefined') {
        activeRosterGroup = null;
        if (typeof syncRosterButtonStates === 'function') syncRosterButtonStates();
      }
      updateGuideText(false);
    }
  }

  if (st.eBase.hp <= 0) {
    spawnExplosion(st.eBase.lat, st.eBase.lng, 2.0);
    playSfx('explosion');
    if (isPvpHost) pushHostBattleState(st, 'host');
    finishBattle(true);
    return;
  }
  if (st.pBase.hp <= 0) {
    spawnExplosion(st.pBase.lat, st.pBase.lng, 2.0);
    playSfx('explosion');
    if (isPvpHost) pushHostBattleState(st, 'guest');
    finishBattle(false);
    return;
  }

  if (isPvpHost && st.frame % 6 === 0) pushHostBattleState(st, null);
  if (st.frame % 10 === 0) { updateBattleHUD(); updateCursor(); }
  if (typeof applyBattleMapPan === 'function') applyBattleMapPan();
  drawBattle();
  if (st.frame % 3 === 0) drawMinimap();
  battleLoopId = requestAnimationFrame(battleLoop);
}