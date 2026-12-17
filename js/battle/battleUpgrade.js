// =========================================================
// 사령부 업그레이드, 본진 피격 경고, 공습 쿨타임 UI, 승률 그래프, 전투 HUD(상성 추천 포함), 폭발/텍스트 이펙트
// =========================================================

const UPGRADE_COSTS = [120, 180, 250];
const UPGRADE_TIMES = [300, 420, 540];
const AIRSTRIKE_MAX_CD = 780;

function upgradeBase(type, btnEl) {
  if (!battleState || battleState.ended) return;
  const upg = battleState.upgrades;
  const lv = upg[type];
  const isRunning = (type === 'atk' ? upg.atkMax > 0 : upg.defMax > 0);

  if (lv >= 3 || isRunning) {
    playSfx('error');
    flashBtn(btnEl, 'btn-shake');
    return;
  }

  const cost = UPGRADE_COSTS[lv];
  if (battleState.energy < cost) {
    playSfx('error');
    flashBtn(btnEl, 'btn-shake');
    return;
  }

  playSfx('click');
  flashBtn(btnEl, 'btn-flash');

  if (typeof isPvpGuest === 'function' && isPvpGuest()) {
    sendGuestCommand({ type: 'UPGRADE', target: type });
    showBattleToast(
      type === 'atk' ? `⚔️ 화력 Lv.${lv + 1} 연구 시작...` : `🛡️ 방어 Lv.${lv + 1} 연구 시작...`,
      type === 'atk' ? 'yellow' : 'blue'
    );
    return;
  }

  battleState.energy -= cost;
  if (type === 'atk') {
    upg.atkProg = 1;
    upg.atkMax = UPGRADE_TIMES[lv];
    showBattleToast(`⚔️ 화력 Lv.${lv + 1} 연구 시작...`, 'yellow');
  } else {
    upg.defProg = 1;
    upg.defMax = UPGRADE_TIMES[lv];
    showBattleToast(`🛡️ 방어 Lv.${lv + 1} 연구 시작...`, 'blue');
  }
  updateBattleHUD();
}

function completeBaseUpgrade(type) {
  const st = battleState;
  const upg = st.upgrades;

  if (type === 'atk') {
    upg.atk++;
    upg.atkProg = 0;
    upg.atkMax = 0;
    const lv = upg.atk;
    const msg = lv >= 3
      ? '✅ 화력 업그레이드 최종 완료! (MAX +45%)'
      : `✅ 화력 Lv.${lv} 업그레이드 완료! (+${lv * 15}%)`;
    showBattleToast(msg, 'yellow');
    spawnFloatingText(st.pBase.lat, st.pBase.lng, `⚔️ 화력 Lv.${lv} 완료!`, '#facc15');
  } else {
    upg.def++;
    upg.defProg = 0;
    upg.defMax = 0;
    const lv = upg.def;
    const bonusMult = 1 + getCommanderBonus().hpPct / 100;
    const defMult = 1 + lv * 0.15;
    st.units.forEach(u => {
      if (u.team === 'player' && u.hp > 0) {
        const prevMax = u.maxHp;
        const newMax = Math.round(UNIT_SPECS[u.kind].hp * bonusMult * defMult);
        u.maxHp = newMax;
        u.hp = Math.min(newMax, u.hp + (newMax - prevMax));
      }
    });
    const msg = lv >= 3
      ? '✅ 방어 업그레이드 최종 완료! (MAX +45%)'
      : `✅ 방어 Lv.${lv} 업그레이드 완료! (+${lv * 15}%)`;
    showBattleToast(msg, 'green');
    spawnFloatingText(st.pBase.lat, st.pBase.lng, `🛡️ 방어 Lv.${lv} 완료!`, '#38bdf8');
  }

  playSfx('build');
  st.effects.push({
    lat: st.pBase.lat, lng: st.pBase.lng,
    color: type === 'atk' ? '#facc15' : '#34d399',
    r: 12, maxR: 48, alpha: 1
  });
  updateBattleHUD();
}

function renderUpgradeButton(type, lv, prog, maxProg, energy) {
  const isAtk = (type === 'atk');
  const btn = document.getElementById(isAtk ? 'btnUpgAtk' : 'btnUpgDef');
  const lvEl = document.getElementById(isAtk ? 'upgAtkLv' : 'upgDefLv');
  const costEl = document.getElementById(isAtk ? 'upgAtkCost' : 'upgDefCost');
  const stepsEl = document.getElementById(isAtk ? 'upgAtkSteps' : 'upgDefSteps');
  const progWrap = document.getElementById(isAtk ? 'upgAtkProgWrap' : 'upgDefProgWrap');
  const progBar = document.getElementById(isAtk ? 'upgAtkProgBar' : 'upgDefProgBar');

  if (!btn) return;
  lvEl.textContent = lv;

  if (stepsEl) {
    stepsEl.querySelectorAll('.upg-pip').forEach((pip, idx) => pip.classList.toggle('done', idx < lv));
  }

  btn.classList.remove('upgrading', 'completed', 'disabled');

  if (maxProg > 0) {
    const pct = Math.min(100, Math.round((prog / maxProg) * 100));
    btn.classList.add('upgrading', 'disabled');
    costEl.textContent = `연구 중... ${pct}%`;
    progWrap.classList.remove('hidden');
    progBar.style.width = `${pct}%`;
  } else if (lv >= 3) {
    btn.classList.add('completed', 'disabled');
    costEl.textContent = '✅ 업그레이드 완료';
    progWrap.classList.add('hidden');
    progBar.style.width = '100%';
  } else {
    const c = UPGRADE_COSTS[lv];
    costEl.textContent = `⚡${c} (+${(lv + 1) * 15}%)`;
    progWrap.classList.add('hidden');
    progBar.style.width = '0%';
    btn.classList.toggle('disabled', energy < c);
  }
}

function checkPlayerBaseDanger(st) {
  const vignette = document.getElementById('baseDangerVignette');
  if (!st || st.ended) {
    vignette?.classList.remove('active');
    return;
  }
  if (typeof st.lastPBaseHp !== 'number') st.lastPBaseHp = st.pBase.hp;

  if (st.pBase.hp < st.lastPBaseHp) {
    st.baseDangerTimer = 95;
    const now = Date.now();
    if (!st.lastBaseWarnToast || now - st.lastBaseWarnToast > 5500) {
      st.lastBaseWarnToast = now;
      showBattleToast('🚨 아군 사령부가 공격받고 있습니다!', 'red');
      playSfx('error');
    }
  }
  st.lastPBaseHp = st.pBase.hp;

  if (st.baseDangerTimer > 0) {
    st.baseDangerTimer--;
    vignette?.classList.add('active');
  } else {
    vignette?.classList.remove('active');
  }
}

function updateAirstrikeButtonUI(energy) {
  const skillBtn = document.getElementById('skillBtn');
  const skillCost = document.getElementById('skillCost');
  if (!skillBtn || !skillCost || !battleState) return;

  if (battleState.airstrikeCd > 0) {
    const cdPct = Math.max(0, Math.min(100, Math.round((1 - battleState.airstrikeCd / AIRSTRIKE_MAX_CD) * 100)));
    skillBtn.classList.add('disabled', 'recharging');
    skillBtn.classList.remove('ready-glow');
    skillBtn.style.setProperty('--cd-pct', `${cdPct}%`);
    skillCost.textContent = Math.ceil(battleState.airstrikeCd / 60) + '초';
  } else {
    const canUse = energy >= 80;
    skillBtn.classList.remove('recharging');
    skillBtn.style.removeProperty('--cd-pct');
    skillBtn.classList.toggle('disabled', !canUse);
    skillBtn.classList.toggle('ready-glow', canUse);
    skillCost.textContent = '⚡80';
  }
}

function spawnExplosion(lat, lng, scale = 1.0) {
  if (!battleState) return;
  const sparks = [];
  for (let i = 0; i < 8; i++) {
    const a = (Math.PI * 2 * i) / 8 + Math.random() * 0.5;
    const spd = 0.5 + Math.random() * 0.8;
    sparks.push({ vx: Math.cos(a) * spd, vy: Math.sin(a) * spd });
  }
  battleState.explosions.push({ lat, lng, scale, life: 26, maxLife: 26, sparks });
}

function spawnFloatingText(lat, lng, text, color = '#facc15') {
  if (!battleState) return;
  battleState.floatingTexts.push({ lat, lng, text, color, life: 36, maxLife: 36 });
}

function updateLossGraph(st) {
  const pBar = document.getElementById('pLossBar');
  const eBar = document.getElementById('eLossBar');
  const pLabel = document.querySelector('.lg-p');
  const eLabel = document.querySelector('.lg-e');
  if (!pBar || !eBar) return;

  let pPower = Math.max(0, st.pBase.hp);
  let ePower = Math.max(0, st.eBase.hp);

  st.units.forEach(u => {
    if (u.hp <= 0) return;
    if (u.team === 'player') pPower += u.hp * 1.4;
    else ePower += u.hp * 1.4;
  });

  st.turrets.forEach(t => {
    if (t.hp <= 0) return;
    if (t.team === 'player') pPower += t.hp * 0.7;
    else ePower += t.hp * 0.7;
  });

  if (st.landmark.owner === 'player') pPower += 200;
  else if (st.landmark.owner === 'enemy') ePower += 200;

  const total = Math.max(1, pPower + ePower);
  const pPct = Math.max(5, Math.min(95, Math.round((pPower / total) * 100)));
  const ePct = 100 - pPct;

  pBar.style.width = `${pPct}%`;
  eBar.style.width = `${ePct}%`;

  if (pLabel) pLabel.innerHTML = `🔵 아군 <b>${pPct}%</b>`;
  if (eLabel) eLabel.innerHTML = `<b>${ePct}%</b> 적군 🔴`;
}

// 시야 내 적 병력 위협도를 분석해 가장 유리한 상성 카운터 병종 추천
function updateCounterRecommendation(enemyCounts, playerPop) {
  const btnMarine = document.getElementById('btn-marine');
  const btnTank = document.getElementById('btn-tank');
  const btnFighter = document.getElementById('btn-fighter');
  if (!btnMarine || !btnTank || !btnFighter) return;

  let recommendKind = null;
  if (playerPop < 30) {
    const threatMarine = enemyCounts.marine * 1.0;
    const threatTank = enemyCounts.tank * 1.6;
    const threatFighter = enemyCounts.fighter * 1.4;
    const maxThreat = Math.max(threatMarine, threatTank, threatFighter);

    if (maxThreat > 0) {
      if (maxThreat === threatTank) recommendKind = 'fighter';       // 적 전차 우세 → 전투기 추천
      else if (maxThreat === threatFighter) recommendKind = 'marine'; // 적 전투기 우세 → 보병 추천
      else recommendKind = 'tank';                                    // 적 보병 우세 → 전차 추천
    }
  }

  btnMarine.classList.toggle('counter-recommend', recommendKind === 'marine');
  btnTank.classList.toggle('counter-recommend', recommendKind === 'tank');
  btnFighter.classList.toggle('counter-recommend', recommendKind === 'fighter');
}

function updateBattleHUD() {
  if (!battleState) return;
  const e = Math.floor(battleState.energy);
  const counts = {
    player: { marine: 0, tank: 0, fighter: 0 },
    enemy:  { marine: 0, tank: 0, fighter: 0 }
  };

  for (const u of battleState.units) {
    if (u.team === 'enemy' && !isPointInVision(u.lat, u.lng)) continue;
    if (counts[u.team] && counts[u.team][u.kind] !== undefined) counts[u.team][u.kind]++;
  }

  const pop = counts.player.marine + counts.player.tank + counts.player.fighter;
  const ePop = counts.enemy.marine + counts.enemy.tank + counts.enemy.fighter;
  const myTurrets = battleState.turrets.filter(t => t.team === 'player').length;

  const energyEl = document.getElementById('energyVal');
  if (battleState.landmark.owner === 'player') {
    energyEl.innerHTML = `${e}<span style="color:#38bdf8;font-size:10px;">×2</span>`;
  } else {
    energyEl.textContent = e;
  }

  const pTotalEl = document.getElementById('pTotal');
  const eTotalEl = document.getElementById('eTotal');
  if (pTotalEl) pTotalEl.textContent = pop;
  if (eTotalEl) eTotalEl.textContent = ePop;

  const popDetail = document.getElementById('popValDetail');
  if (popDetail) popDetail.textContent = pop;

  document.getElementById('pMarine').textContent  = counts.player.marine;
  document.getElementById('pTank').textContent    = counts.player.tank;
  document.getElementById('pFighter').textContent = counts.player.fighter;

  document.getElementById('eMarine').textContent  = counts.enemy.marine;
  document.getElementById('eTank').textContent    = counts.enemy.tank;
  document.getElementById('eFighter').textContent = counts.enemy.fighter;

  document.getElementById('btn-marine').classList.toggle('disabled', pop >= 30 || e < UNIT_SPECS.marine.cost);
  document.getElementById('btn-tank').classList.toggle('disabled', pop >= 30 || e < UNIT_SPECS.tank.cost);
  document.getElementById('btn-fighter').classList.toggle('disabled', pop >= 30 || e < UNIT_SPECS.fighter.cost);

  updateCounterRecommendation(counts.enemy, pop);

  const turretBtn = document.getElementById('turretBtn');
  document.getElementById('turretCost').textContent = `⚡${TURRET_SPEC.cost} (${myTurrets}/${TURRET_SPEC.maxCount})`;
  turretBtn.classList.toggle('disabled', myTurrets >= TURRET_SPEC.maxCount || e < TURRET_SPEC.cost);

  updateAirstrikeButtonUI(e);

  const upg = battleState.upgrades;
  renderUpgradeButton('atk', upg.atk, upg.atkProg, upg.atkMax, e);
  renderUpgradeButton('def', upg.def, upg.defProg, upg.defMax, e);
  updateLossGraph(battleState);
}