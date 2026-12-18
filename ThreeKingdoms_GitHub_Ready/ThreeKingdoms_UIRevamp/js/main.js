const $ = (selector) => document.querySelector(selector);
const periods = ['春', '夏', '秋', '冬'];
const SLOTS_PER_HALF_DAY = 2;
const FOLLOW_UP_DELAY_SLOTS = 4; // 主线后续至少间隔一日
const AUTO_SAVE_KEY = 'tkqs_phase12_dispatch_endings_auto_v1';
const MANUAL_SAVE_KEY = 'tkqs_phase12_dispatch_endings_manual_v1';

const state = {
  characters: [], baseCharacters: [], eventConfig: { openingEvent: null, dailyPool: [], followUps: [] },
  events: [], currentPeriod: '春', day: 1, step: 0, filter: 'all', selectedEventId: null, announcementQueue: [],
  resources: ResourceSystem.normalizeSaveResources(null),
  history: [], activeTasks: [], pendingTaskResults: [], seenEventIds: [], dispatchContext: null, gameEnded: false, pendingEnding: null,
  dailyEventCount: 0, dailyEventMilestones: [], recruitmentEventCount: 0, pendingVisit: null, visitShown: false
};

function showScreen(id) {
  document.querySelectorAll('.screen').forEach(screen => screen.classList.toggle('hidden', screen.id !== id));
}
function setDrawer(name, open) {
  const drawer = $(`#${name}-drawer`), toggle = $(`#${name}-toggle`);
  if (!drawer) return;
  drawer.classList.toggle('open', open);
  drawer.setAttribute('aria-hidden', String(!open));
  if (toggle) {
    toggle.classList.toggle('is-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', `${open ? '收起' : '展开'}${name === 'people' ? '人物' : '事件'}抽屉`);
  }
}
function toggleDrawer(name) {
  const drawer = $(`#${name}-drawer`);
  if (drawer) setDrawer(name, !drawer.classList.contains('open'));
}
function closeDrawers() { setDrawer('people', false); setDrawer('events', false); }

async function loadData() {
  const [characters, eventConfig, factions, territories, factionCharacters, factionResources] = await Promise.all([
    fetch('./data/characters.json').then(r => { if (!r.ok) throw Error(`人物数据读取失败（${r.status}）`); return r.json(); }),
    fetch('./data/events.json').then(r => { if (!r.ok) throw Error(`事件数据读取失败（${r.status}）`); return r.json(); }),
    fetch('./data/factions.json').then(r => { if (!r.ok) throw Error(`势力数据读取失败（${r.status}）`); return r.json(); }),
    fetch('./data/factionTerritories.json').then(r => { if (!r.ok) throw Error(`势力郡城数据读取失败（${r.status}）`); return r.json(); }),
    fetch('./data/factionCharacters.json').then(r => { if (!r.ok) throw Error(`势力人物归属数据读取失败（${r.status}）`); return r.json(); }),
    fetch('./data/factionResources.json').then(r => { if (!r.ok) throw Error(`势力资源数据读取失败（${r.status}）`); return r.json(); })
  ]);
  state.characters = characters;
  state.baseCharacters = structuredClone(characters);
  state.eventConfig = eventConfig;
  const factionReport = FactionSystem.initialize({ factions, territories, characters: factionCharacters, resources: factionResources });
  console.info(`势力数据加载完成：${factionReport.majorFactionCount} 个主要势力，${factionReport.factionCount - factionReport.majorFactionCount} 个独立势力。`);
}

function showToast(message) {
  const el = $('#save-toast');
  if (!el) return;
  el.textContent = message; el.classList.add('visible');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.remove('visible'), 1800);
}
function getEvent(instanceId) { return state.events.find(event => event.instanceId === instanceId); }
function statusText(status) { return ({ unread: '未查看', pending: '待处理', resolved: '已处理' })[status] || status; }
function isCharacterBusy(id) {
  return state.activeTasks.some(task => task.people.includes(id)) || state.pendingTaskResults.some(task => task.people.includes(id));
}

function applyResourceEffects(effects = {}) {
  const result = ResourceSystem.applyEffects(state.resources, effects);
  state.resources = result.resources;
  return result.applied;
}

function getEffectiveDuration(dispatch, ids) {
  const reduction = ids.reduce((total, id) => {
    const person = state.characters.find(item => item.id === id);
    if (!person) return total;
    return total + person.traits.reduce((sum, trait) => sum + Number(dispatch.durationTraitBonuses?.[trait] || 0), 0);
  }, 0);
  return Math.max(1, Number(dispatch.duration || 1) - reduction);
}

function radarChart(stats) {
  const keys = ['武力', '统率', '谋略', '政治', '魅力'];
  const values = keys.map(key => Number(stats[key] || 0));
  const cx = 150, cy = 128, radius = 82;
  const point = (i, value) => {
    const angle = -Math.PI / 2 + i * Math.PI * 2 / 5, r = radius * value / 100;
    return [cx + Math.cos(angle) * r, cy + Math.sin(angle) * r];
  };
  const polygon = scale => keys.map((_, i) => point(i, scale).map(n => n.toFixed(1)).join(',')).join(' ');
  const dataPoints = values.map((value, i) => point(i, value));
  const labels = keys.map((key, i) => `<span class="radar-label radar-label-${['top','right','bottom-right','bottom-left','left'][i]}">${key}<strong>${values[i]}</strong></span>`).join('');
  return `<div class="radar-wrap" aria-label="五维属性"><svg class="radar-chart" viewBox="0 0 300 260" role="img" aria-label="五维属性雷达图">${[20, 40, 60, 80, 100].map(n => `<polygon class="radar-grid" points="${polygon(n)}"/>`).join('')}${keys.map((_, i) => { const [x, y] = point(i, 100); return `<line class="radar-axis" x1="${cx}" y1="${cy}" x2="${x}" y2="${y}"/>`; }).join('')}<polygon class="radar-data" points="${dataPoints.map(p => p.map(n => n.toFixed(1)).join(',')).join(' ')}"/>${dataPoints.map(([x, y]) => `<circle class="radar-dot" cx="${x}" cy="${y}" r="3"/>`).join('')}</svg>${labels}</div>`;
}

function renderPeople() {
  const cards = state.characters.map(person => {
    const busy = isCharacterBusy(person.id);
    return `<button type="button" class="person-card ${busy ? 'is-busy' : ''}" data-person="${person.id}" aria-label="查看${person.name}信息"><span class="person-avatar"><img src="${person.portrait}" alt="${person.name}" loading="lazy"></span><span class="person-name">${person.name}</span>${busy ? '<span class="person-busy-label">执行中</span>' : ''}</button>`;
  }).join('');
  $('#people-list').innerHTML = cards;
  const roster = $('#character-roster');
  if (roster) roster.innerHTML = cards || '<span class="roster-empty">暂无可查看人物</span>';
}
function showPerson(id) {
  const person = state.characters.find(item => item.id === id);
  if (!person) return;
  document.querySelectorAll('#people-list .person-card, #character-roster .person-card').forEach(card => card.classList.toggle('selected', card.dataset.person === id));
  $('#person-detail').classList.remove('empty-detail');
  const isRuler = person.title === '主公' || person.id === 'cao-cao';
  const traits = isRuler ? '' : `<div class="detail-divider"></div><h4 class="trait-title">人物特性</h4><div class="person-traits">${person.traits.map(trait => `<div class="person-trait-row"><strong class="person-trait-name">${trait}</strong><span class="person-trait-description">${person.traitNotes?.[trait] || ''}</span></div>`).join('')}</div>`;
  $('#person-detail').innerHTML = `<div class="person-profile-head"><img class="person-detail-portrait" src="${person.portrait}" alt="${person.name}"><div class="person-profile-copy"><h3>${person.name}</h3><p class="person-profile-bio">${person.bio}</p></div></div><div class="detail-divider"></div><h4 class="radar-title">五维属性</h4>${radarChart(person.stats)}${traits}`;
  setDrawer('people', true);
}
function renderTasks() {
  if (!$('#task-count') || !$('#active-tasks')) return;
  $('#task-count').textContent = String(state.activeTasks.length);
  $('#active-tasks').innerHTML = state.activeTasks.length ? state.activeTasks.map(task => {
    const names = task.people.map(id => state.characters.find(person => person.id === id)?.name || '已离队人物').join('、');
    const totalSlots = Number(task.durationSlots || Number(task.duration || 1) * SLOTS_PER_HALF_DAY);
    const remainingSlots = Number(task.remainingSlots ?? Number(task.remaining || 0) * SLOTS_PER_HALF_DAY);
    const progress = Math.max(8, ((totalSlots - remainingSlots) / totalSlots) * 100);
    const remainingText = `${remainingSlots} 个回合`;
    return `<article class="active-task"><div class="active-task-title"><strong>${task.name}</strong><span>执行中</span></div><p>${names}</p><div class="task-progress"><span style="width:${progress}%"></span></div><small>预计还需 ${remainingText}</small></article>`;
  }).join('') : '<p class="task-empty">暂无执行中任务</p>';
}
function renderTopStatus() {
  $('#game-screen')?.setAttribute('data-season', state.currentPeriod);
  $('#top-resource-summary').innerHTML = Object.entries(state.resources).map(([key, value]) => `<span class="top-resource-item"><span>${key}</span><strong>${value}</strong></span>`).join('');
  const yearNumerals = ['元', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
  $('.time-display .year').textContent = `初平${yearNumerals[state.day - 1] || state.day}年`;
  $('.time-display > strong').textContent = `公元 ${190 + state.day - 1} 年`;
  $('.time-pill').textContent = state.currentPeriod;
  const index = periods.indexOf(state.currentPeriod), button = $('#advance-time-btn');
  button.textContent = state.gameEnded ? 'Demo 已结束' : (index === 3 ? '进入下一年春' : `推进至${periods[index + 1]}`);
  button.disabled = state.gameEnded || !canAdvanceTime();
  const wrap = $('#advance-button-wrap');
  const hasUnread = state.events.some(event =>
    (event.status === 'unread' || (event.isInlineDaily && event.status === 'pending')) &&
    event.day === state.day && event.period === state.currentPeriod
  );
  if (wrap) {
    wrap.dataset.tooltip = hasUnread ? '当前有待查看事件' : (state.pendingTaskResults.length ? '请先查看任务结算' : '');
    wrap.classList.toggle('has-tooltip', Boolean(wrap.dataset.tooltip));
  }
  const emptyHint = $('#advance-empty-hint');
  const hasCurrentBookEvents = visibleEvents().length > 0;
  const hasInlineDaily = state.events.some(event => event.isInlineDaily && event.status !== 'resolved' && event.day === state.day && event.period === state.currentPeriod);
  if (emptyHint) emptyHint.classList.toggle('is-visible', !state.gameEnded && !hasCurrentBookEvents && !hasInlineDaily && !state.pendingTaskResults.length);
}
function visibleEvents() {
  const currentIndex = periods.indexOf(state.currentPeriod);
  return state.events.filter(event => {
    if (event.status === 'resolved' || event.isInlineDaily) return false;
    const timeReached = event.scheduledAtStep == null || state.step >= Number(event.scheduledAtStep);
    const available = timeReached && (event.day < state.day || (event.day === state.day && periods.indexOf(event.period) <= currentIndex));
    return available && event.announced !== false && (state.filter === 'all' || event.status === state.filter);
  });
}
function renderEventSystem() {
  const unread = state.events.filter(event => event.status === 'unread' && event.day === state.day && event.period === state.currentPeriod).length;
  const pending = state.events.filter(event => event.status === 'pending').length;
  const summary = $('#event-state-summary');
  if (summary) summary.remove();
  $('#event-filters').querySelectorAll('button').forEach(button => button.classList.toggle('active', button.dataset.filter === state.filter));
  const list = visibleEvents();
  $('#events-list').innerHTML = list.length ? list.map(event => `<button type="button" class="event-card ${event.instanceId === state.selectedEventId ? 'selected' : ''}" data-event="${event.instanceId}"><span class="event-marker ${event.status}"></span><span class="event-card-copy"><span class="event-title">${event.name}</span><span class="event-desc">${event.summary || event.description || '暂无事件摘要'}</span></span><span class="event-status ${event.status}">${statusText(event.status)}</span></button>`).join('') : '<div class="event-list-empty">当前暂无可查看事件。</div>';
  renderTopStatus();
}

function closeEventModal() {
  const modal = $('#event-modal');
  modal.classList.add('hidden'); modal.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('modal-open');
}
function composeEventNarrative(event) {
  if (event.intro && event.intro.length > 90) return event.intro;
  if (event.id === 'opening-cao' || event.instanceId?.startsWith('opening-cao')) {
    return `初平元年，洛阳城中风声鹤唳。董卓挟天子以令诸侯，朝堂诏令尽出其手，天下州郡虽有愤慨，却少有人敢率先举兵。曹操离开洛阳，回到陈留整顿旧部，四方豪杰闻讯而来，乡里间也渐渐传开了讨董的消息。

眼下陈留兵马尚未充实，仓中粮秣也经不起久耗。有人建议深入乡里招募壮丁，也有人主张先整编手中旧部。一支讨董之师，便从这番筹措开始。`;
  }
  const detail = event.description || event.summary || '一则新的消息传到了陈留。';
  if (event.category === 'daily' || event.type === '日常') {
    return `午后，陈留城外忽有来人求见。近来讨董檄文传遍州郡，乡里、军营与商旅之间的议论也渐渐多了起来。

${detail}

消息已经送到曹操案前，如何处置，还需主公定夺。`;
  }
  return `数日来，关于此事的消息断断续续传入陈留。起初只是商旅途中几句闲谈，后来又有熟人递来书信，言辞间颇显急切。曹操召来幕僚细看，发现这并非寻常传闻，而是足以影响讨董大局的一步棋。

${detail}

烛火摇曳，众人各有看法，最终仍要由曹操作出决断。`;
}
function renderEventModal(instanceId) {
  const event = getEvent(instanceId);
  if (!event) return;
  const intro = event.announced === false;
  if (intro) {
    const narrative = composeEventNarrative(event).split('\n\n').map(line => `<p>${line}</p>`).join('');
    const inlineChoices = event.isInlineDaily
      ? `<div class="event-modal-options daily-inline-options"><h4>如何处理</h4><div class="event-options">${event.options.map(option => `<button type="button" class="event-option" data-option="${option.id}"><strong>${option.name}</strong><span>${option.description}</span></button>`).join('')}</div></div>`
      : '<button type="button" class="event-intro-continue" id="event-intro-continue">继续</button>';
    $('#event-modal-content').className = 'event-modal-content event-story-intro';
    $('#event-modal-content').innerHTML = `<h2 id="modal-event-title">${event.name}</h2><div class="event-story-copy">${narrative}</div>${inlineChoices}`;
    return;
  }
  $('#event-modal-content').className = 'event-modal-content';
  const options = event.status === 'pending'
      ? `<div class="event-modal-options"><h4>选择处理方案</h4><div class="event-options">${event.options.map(option => `<button type="button" class="event-option" data-option="${option.id}"><strong>${option.name}</strong><span>${option.description}</span></button>`).join('')}</div></div>`
      : event.status === 'resolved'
        ? `<div class="event-result"><strong>处理结果</strong><p>${event.result || '事情暂告一段落。'}</p><span class="trait-chip">已选择：${event.selectedOption}</span>${event.effectsApplied && Object.keys(event.effectsApplied).length ? `<p class="event-effects">资源变化：${Object.entries(event.effectsApplied).map(([key,value]) => `${key} ${value>0?'+':''}${value}`).join('、')}</p>` : ''}${event.isInlineDaily ? '<button type="button" class="event-intro-continue" id="daily-event-finish">完成</button>' : ''}</div>`
        : '<p class="modal-hint">查看后可选择处理方案，或关闭窗口暂时搁置。</p>';
  $('#event-modal-content').innerHTML = `<div class="event-modal-heading"><h2 id="modal-event-title">${event.name}</h2></div><p class="event-modal-description">${event.description || event.summary || '暂无事件描述。'}</p>${options}`;
}
function openEventModal(instanceId) {
  const event = getEvent(instanceId);
  if (!event) return;
  state.selectedEventId = instanceId;
  if (event.status === 'unread') event.status = 'pending';
  renderEventSystem(); renderEventModal(instanceId);
  const modal = $('#event-modal'); modal.classList.remove('hidden'); modal.setAttribute('aria-hidden', 'false');
  document.body.classList.add('modal-open'); $('#event-modal-close').focus();
  saveGame('auto', true);
}
function timeAfterSlots(slotCount) {
  const absolute = periods.indexOf(state.currentPeriod) + Number(slotCount || 0);
  return { day: state.day + Math.floor(absolute / periods.length), period: periods[absolute % periods.length] };
}
function addFollowUps(ids) {
  // 主线后续按原计划进入事件册；武将招募后续直接进入拜会流程，不再额外生成事件。
  const due = timeAfterSlots(FOLLOW_UP_DELAY_SLOTS);
  const recruitmentVisits = [];
  (ids || []).forEach(id => {
    const definition = state.eventConfig.followUps.find(event => event.id === id);
    if (!definition || state.seenEventIds.includes(id)) return;
    state.seenEventIds.push(id);

    if (definition.category === 'recruitment') {
      const recruitOption = (definition.options || []).find(option => option.recruitCharacterId);
      const person = state.baseCharacters.find(item => item.id === recruitOption?.recruitCharacterId);
      if (person && !state.characters.some(item => item.id === person.id)) {
        recruitmentVisits.push({
          person,
          arrivalText: definition.arrivalText || `${person.name}听闻曹操在陈留举兵，特来拜见。`,
          dialogue: definition.dialogue || `“孟德举义兵讨董，正是有志之士共赴国难之时。我愿追随左右，尽一份心力。”`,
          eventName: definition.name || `${person.name}来访`
        });
      }
      return;
    }

    state.events.push({ ...structuredClone(definition), instanceId: `${id}-day${due.day}-step${state.step + FOLLOW_UP_DELAY_SLOTS}`, status: 'unread', period: due.period, day: due.day, scheduledAtStep: state.step + FOLLOW_UP_DELAY_SLOTS, selectedOption: null, result: null });
  });

  if (recruitmentVisits.length) {
    const existing = state.pendingVisit && state.pendingVisit.phase === 'arrival' ? state.pendingVisit : null;
    const newIds = recruitmentVisits.map(item => item.person.id).filter(id => !existing?.characterIds.includes(id));
    const visitsToAdd = recruitmentVisits.filter(item => newIds.includes(item.person.id));
    if (existing) {
      existing.characterIds.push(...newIds);
      existing.arrivalText = [existing.arrivalText, ...visitsToAdd.map(item => item.arrivalText)].filter(Boolean).join('\n\n');
      existing.dialogue = [existing.dialogue, ...visitsToAdd.map(item => item.dialogue)].filter(Boolean).join('\n\n');
      existing.eventName = [existing.eventName, ...visitsToAdd.map(item => item.eventName)].filter(Boolean).join('、');
    } else {
      state.pendingVisit = {
        phase: 'arrival',
        characterIds: newIds,
        arrivalText: visitsToAdd.map(item => item.arrivalText).join('\n\n'),
        dialogue: visitsToAdd.map(item => item.dialogue).join('\n\n'),
        eventName: visitsToAdd.map(item => item.eventName).join('、')
      };
    }
  }
}
function showEndingModal() {
  const ending = state.pendingEnding;
  if (!ending || state.pendingTaskResults.length || Number(ending.triggerAtStep || 0) > state.step) return;
  state.gameEnded = true;
  $('#ending-modal-title').textContent = ending.name || '篇章终幕';
  $('#ending-modal-description').textContent = ending.description || ending.summary || '本次剧情已结束。';
  $('#ending-modal').classList.remove('hidden');
  $('#ending-modal').setAttribute('aria-hidden', 'false');
  closeEventModal();
  document.body.classList.add('modal-open');
  renderTopStatus();
  saveGame('auto', true);
}
function acknowledgeEnding() {
  if (!state.pendingEnding) return;
  state.history.push({ event: state.pendingEnding.name, option: '结束篇章', result: state.pendingEnding.description || '', day: state.day, period: state.currentPeriod });
  state.pendingEnding = null;
  state.gameEnded = true;
  $('#ending-modal').classList.add('hidden');
  $('#ending-modal').setAttribute('aria-hidden', 'true');
  document.body.classList.remove('modal-open');
  renderTopStatus(); saveGame('auto', true);
}
function resolveEvent(instanceId, optionId) {
  const event = getEvent(instanceId);
  if (!event || (event.status !== 'pending' && !(event.isInlineDaily && event.status === 'unread'))) return;
  const option = event.options.find(item => item.id === optionId);
  if (!option) return;
  if (option.dispatch) { openDispatchModal(instanceId, optionId); return; }
  event.effectsApplied = applyResourceEffects(option.effects || {});
  event.status = 'resolved'; event.selectedOption = option.name; event.result = option.result || '事情暂告一段落。';
  if (event.isInlineDaily) event.announced = true;
  state.history.push({ event: event.name, option: option.name, result: event.result, day: state.day, period: state.currentPeriod });
  addFollowUps(option.followUps);
  if (option.recruitCharacterId) {
    const person = state.baseCharacters.find(item => item.id === option.recruitCharacterId);
    if (person && !state.characters.some(item => item.id === person.id)) {
      state.pendingVisit = { phase: 'arrival', characterIds: [person.id], arrivalText: event.arrivalText || `${person.name}听闻曹操在陈留举兵，特来拜见。`, dialogue: event.dialogue || `“孟德举义兵讨董，正是有志之士共赴国难之时。我愿追随左右，尽一份心力。”` };
      closeEventModal();
      showVisitModal();
    }
  }
  renderEventSystem();
  if (!state.pendingVisit) {
    renderEventModal(instanceId);
    if (event.category === 'recruitment') generateDailyEvents();
  }
  saveGame('auto', true);
}

function openDispatchModal(instanceId, optionId) {
  const event = getEvent(instanceId), option = event?.options.find(item => item.id === optionId);
  if (!event || !option?.dispatch) return;
  state.dispatchContext = { instanceId, optionId };
  const dispatch = option.dispatch;
  $('#dispatch-modal-content').innerHTML = `<h2 id="dispatch-title">${dispatch.name}</h2><p class="dispatch-description">${dispatch.description}</p><div class="dispatch-meta"><span>预计耗时：<strong id="dispatch-effective-duration">${dispatch.duration * SLOTS_PER_HALF_DAY}</strong> 个回合（按人物特性调整）</span><span>最多派遣：${dispatch.maxPeople} 人</span></div><div class="dispatch-requirements"><strong>属性要求</strong>${Object.entries(dispatch.requirements).map(([key, value]) => `<span>${key} ≥ ${value}</span>`).join('')}</div><div class="dispatch-roster">${state.characters.map(person => {
    const ruler = person.id === 'cao-cao';
    const busy = ruler || isCharacterBusy(person.id);
    const unavailable = ruler ? '主公不可派遣' : '执行中';
    return `<label class="dispatch-person ${busy ? 'is-busy' : ''}"><input type="checkbox" value="${person.id}" ${busy ? 'disabled' : ''}><span class="dispatch-person-mark"><img src="${person.portrait}" alt=""></span><span class="dispatch-person-info"><strong>${person.name}</strong><small>${busy ? unavailable : `武${person.stats.武力} 统${person.stats.统率} 谋${person.stats.谋略} 政${person.stats.政治} 魅${person.stats.魅力}；忠诚 ${person.loyalty}`}</small><small>${person.traits.join('、')}</small></span></label>`;
  }).join('')}</div><div id="dispatch-preview" class="dispatch-preview">选择人物后查看合计属性。</div><div class="dispatch-actions"><button type="button" class="dispatch-cancel" id="dispatch-cancel">返回</button><button type="button" class="dispatch-confirm" id="dispatch-confirm" disabled>确认派遣</button></div>`;
  $('#dispatch-modal').classList.remove('hidden'); $('#dispatch-modal').setAttribute('aria-hidden', 'false');
  updateDispatchPreview();
}
function selectedDispatchPeople() {
  return [...$('#dispatch-modal-content').querySelectorAll('input[type="checkbox"]:checked')].map(input => input.value);
}
function updateDispatchPreview() {
  if (!state.dispatchContext) return;
  const event = getEvent(state.dispatchContext.instanceId);
  const dispatch = event?.options.find(item => item.id === state.dispatchContext.optionId)?.dispatch;
  if (!dispatch) return;
  const ids = selectedDispatchPeople(), sums = {};
  Object.keys(dispatch.requirements).forEach(key => {
    sums[key] = ids.reduce((total, id) => {
      const person = state.characters.find(item => item.id === id);
      let value = Number(person?.stats[key] || 0);
      Object.entries(dispatch.traitBonuses || {}).forEach(([trait, bonus]) => {
        if (person?.traits.includes(trait)) value += Number(bonus[key] || 0);
      });
      return total + value;
    }, 0);
  });
  const allowed = ids.length > 0 && ids.length <= dispatch.maxPeople;
  const effectiveDuration = ids.length ? getEffectiveDuration(dispatch, ids) : Number(dispatch.duration || 1);
  const durationEl = $('#dispatch-effective-duration');
  if (durationEl) durationEl.textContent = String(effectiveDuration * SLOTS_PER_HALF_DAY);
  const durationTraits = ids.flatMap(id => {
    const person = state.characters.find(item => item.id === id);
    return (person?.traits || []).filter(trait => Number(dispatch.durationTraitBonuses?.[trait] || 0) > 0).map(trait => `${person.name}：${trait}`);
  });
  $('#dispatch-preview').innerHTML = `<strong>已选 ${ids.length}/${dispatch.maxPeople} 人</strong><div>${Object.entries(sums).map(([key, value]) => `<span class="${value >= dispatch.requirements[key] ? 'met' : value >= dispatch.requirements[key] * 0.75 ? 'partial' : 'unmet'}">${key} ${value}/${dispatch.requirements[key]}</span>`).join('')}</div>${durationTraits.length ? `<small>时长特性：${durationTraits.join('、')}，预计缩短至 ${effectiveDuration * SLOTS_PER_HALF_DAY} 个回合</small>` : ''}`;
  $('#dispatch-confirm').disabled = !allowed;
  $('#dispatch-modal-content').querySelectorAll('.dispatch-person input').forEach(input => {
    if (!input.disabled) input.closest('.dispatch-person').classList.toggle('chosen', input.checked);
  });
}
function closeDispatchModal() {
  const modal = $('#dispatch-modal');
  modal.classList.add('hidden'); modal.setAttribute('aria-hidden', 'true'); state.dispatchContext = null;
}
function confirmDispatch() {
  if (!state.dispatchContext) return;
  const ids = selectedDispatchPeople();
  const event = getEvent(state.dispatchContext.instanceId);
  const option = event?.options.find(item => item.id === state.dispatchContext.optionId);
  const dispatch = option?.dispatch;
  if (!event || !dispatch || !ids.length || ids.length > dispatch.maxPeople || ids.includes('cao-cao') || ids.some(isCharacterBusy)) return;
  const effectiveDuration = getEffectiveDuration(dispatch, ids);
  const durationReduction = Math.max(0, Number(dispatch.duration || 1) - effectiveDuration);
  state.activeTasks.push({
    id: `task-${Date.now()}`, name: dispatch.name, description: dispatch.description, people: ids,
    baseDuration: Number(dispatch.duration || 1), duration: effectiveDuration, remaining: effectiveDuration, durationSlots: effectiveDuration * SLOTS_PER_HALF_DAY, remainingSlots: effectiveDuration * SLOTS_PER_HALF_DAY, elapsedSlots: 0, elapsedAdvances: 0, durationReduction, durationTraitBonuses: dispatch.durationTraitBonuses || {}, requirements: dispatch.requirements,
    traitBonuses: dispatch.traitBonuses || {}, effects: dispatch.effects || {}, resultEffects: dispatch.resultEffects || null,
    resultTexts: dispatch.resultTexts || {}, successText: dispatch.successText || '任务完成。',
    followUps: dispatch.followUps || [], followUpsByRank: dispatch.followUpsByRank || null, eventId: event.instanceId, optionName: option.name,
    isFinalStage: Boolean(event.isFinalStage), endingName: event.endingName || '', endingDescription: event.endingDescription || ''
  });
  event.effectsApplied = applyResourceEffects(option.effects || {});
  event.status = 'resolved'; event.selectedOption = option.name;
  event.result = `已派遣${ids.map(id => state.characters.find(person => person.id === id)?.name || '').join('、')}执行任务。预计经过相应耗时后结算。`;
  state.history.push({ event: event.name, option: option.name, result: event.result, day: state.day, period: state.currentPeriod });
  addFollowUps(option.followUps);
  closeDispatchModal(); closeEventModal(); renderPeople(); renderEventSystem(); renderTasks(); saveGame('auto', true);
}

function triggerCharacterVisit() {
  if (state.visitShown || state.day !== 1 || state.currentPeriod !== '夏') return;
  state.visitShown = true;
  state.pendingVisit = { phase: 'arrival', characterIds: ['xiahou-dun', 'xiahou-yuan'] };
  if (!state.pendingTaskResults.length) showVisitModal();
  saveGame('auto', true);
}
function showVisitModal() {
  const visit = state.pendingVisit;
  if (!visit) return;
  const people = visit.characterIds.map(id => state.baseCharacters.find(person => person.id === id)).filter(Boolean);
  const modal = $('#visit-modal');
  const content = $('#visit-modal-content');
  if (visit.phase === 'arrival') {
    content.innerHTML = `<h2 id="visit-title">${people.map(person => person.name).join('、')}前来拜会</h2><p class="visit-arrival-text">${visit.arrivalText || `${people.map(person => person.name).join('、')}自陈留前来拜见。听闻曹操举义兵讨董，特来相助。`}</p><button type="button" class="visit-action" id="visit-next">接见来人</button>`;
  } else {
    content.innerHTML = `<div class="visit-dialogue-layout"><div class="visit-dialogue-copy"><h2 id="visit-title">${people.map(person => person.name).join('、')}前来拜会</h2><blockquote>${visit.dialogue || '“听闻孟德举兵讨伐董卓，天下有志之士正当共赴国难。我愿领兵相随，助孟德成就大事。”'}</blockquote></div><div class="visit-portraits">${people.map(person => `<div class="visit-person"><img src="${person.portrait}" alt="${person.name}"><strong>${person.name}</strong></div>`).join('')}</div></div><button type="button" class="visit-action" id="visit-confirm">欢迎加入，携手共进</button>`;
  }
  modal.classList.remove('hidden'); modal.setAttribute('aria-hidden', 'false'); document.body.classList.add('modal-open');
}
function closeVisitModal() {
  const modal = $('#visit-modal'); modal.classList.add('hidden'); modal.setAttribute('aria-hidden', 'true');
  if (!$('#event-modal:not(.hidden)') && !$('#ending-modal:not(.hidden)')) document.body.classList.remove('modal-open');
}
function advanceVisitDialogue() {
  if (!state.pendingVisit) return;
  state.pendingVisit.phase = 'dialogue'; showVisitModal(); saveGame('auto', true);
}
function acceptCharacterVisit() {
  if (!state.pendingVisit) return;
  const ids = state.pendingVisit.characterIds || [];
  ids.forEach(id => {
    if (state.characters.some(person => person.id === id)) return;
    const person = state.baseCharacters.find(item => item.id === id);
    if (person) state.characters.push(structuredClone(person));
  });
  const names = ids.map(id => state.baseCharacters.find(item => item.id === id)?.name).filter(Boolean);
  state.history.push({ event: state.pendingVisit.eventName || `${names.join('、')}来访`, option: '接受投效', result: `${names.join('、')}加入曹操麾下。`, day: state.day, period: state.currentPeriod });
  state.pendingVisit = null; closeVisitModal(); renderPeople(); generateDailyEvents(); renderEventSystem(); saveGame('auto', true);
  if (!state.pendingTaskResults.length && !(state.pendingEnding && Number(state.pendingEnding.triggerAtStep || 0) <= state.step)) announcePendingEvents();
}

function canAdvanceTime() {
  if (state.gameEnded) return false;
  const unread = state.events.some(event => (event.status === 'unread' || (event.isInlineDaily && event.status === 'pending')) && event.day === state.day && event.period === state.currentPeriod);
  return !unread && state.pendingTaskResults.length === 0 && !state.pendingVisit;
}
function calculateTaskResult(task) {
  const stats = {};
  Object.keys(task.requirements || {}).forEach(key => {
    stats[key] = task.people.reduce((total, id) => {
      const person = state.characters.find(item => item.id === id);
      let value = Number(person?.stats[key] || 0);
      Object.entries(task.traitBonuses || {}).forEach(([trait, bonus]) => {
        if (person?.traits.includes(trait)) value += Number(bonus[key] || 0);
      });
      return total + value;
    }, 0);
  });
  const checks = Object.entries(task.requirements || {}).map(([key, required]) => ({
    key, actual: stats[key], required,
    status: stats[key] >= required ? 'full' : stats[key] >= required * 0.75 ? 'partial' : 'fail'
  }));
  const full = checks.filter(item => item.status === 'full').length;
  const fail = checks.filter(item => item.status === 'fail').length;
  const rank = checks.length && checks.every(item => item.status === 'full') ? '完美成功'
    : fail >= 2 ? '严重失败'
      : fail === 1 ? '失败'
        : full >= 2 ? '普通成功' : '基本成功';
  // 派遣判定只影响资源，不再改变人物忠诚度或剧情走向。
  const loyaltyChange = 0;
  const success = ['完美成功', '普通成功', '基本成功'].includes(rank);
  const effects = task.resultEffects?.[rank] ?? (success ? task.effects : {});
  const appliedEffects = applyResourceEffects(effects || {});
  return { ...task, rank, loyaltyChange, stats, checks, appliedEffects, followUps: task.followUpsByRank?.[rank] ?? task.followUps ?? [], resultText: task.resultTexts?.[rank] || task.successText || '任务已完成。', day: state.day, period: state.currentPeriod };
}
function showTaskResults() {
  const items = state.pendingTaskResults;
  if (!items.length) return;
  $('#task-result-content').innerHTML = items.map(task => `<article class="task-result-item"><div class="task-result-head"><strong>${task.name}</strong><span class="task-rank">${task.rank}</span></div><p>${task.resultText}</p><small>参与人物：${task.people.map(id => state.characters.find(person => person.id === id)?.name || '已离队人物').join('、')}</small>${task.appliedEffects && Object.keys(task.appliedEffects).length ? `<small>资源变化：${Object.entries(task.appliedEffects).map(([key,value]) => `${key} ${value>0?'+':''}${value}`).join('、')}</small>` : '<small>资源变化：无</small>'}</article>`).join('');
  $('#task-result-modal').classList.remove('hidden'); $('#task-result-modal').setAttribute('aria-hidden', 'false');
}
function acknowledgeTaskResults() {
  if (!state.pendingTaskResults.length) return;
  const completedResults = [...state.pendingTaskResults];
  completedResults.forEach(task => {
    addFollowUps(task.followUps);
    if (task.isFinalStage) state.pendingEnding = { name: task.endingName || '篇章终幕', description: task.endingDescription || task.resultText || '本篇故事暂告一段落。', triggerAtStep: state.step };
  });
  state.pendingTaskResults = [];
  $('#task-result-modal').classList.add('hidden'); $('#task-result-modal').setAttribute('aria-hidden', 'true');
  generateDailyEvents();
  renderPeople(); renderTasks(); renderEventSystem(); renderTopStatus(); saveGame('auto', true);
  if (state.pendingEnding && Number(state.pendingEnding.triggerAtStep || 0) <= state.step) showEndingModal();
  else if (state.pendingVisit) showVisitModal();
  else announcePendingEvents();
}
function announcePendingEvents() {
  const next = state.events.find(event => event.announced === false && Number(event.scheduledAtStep ?? 0) <= state.step);
  if (!next) return false;
  if (next.isInlineDaily && next.status === 'unread') next.status = 'pending';
  state.selectedEventId = next.instanceId;
  renderEventModal(next.instanceId);
  const modal = $('#event-modal'); modal.classList.remove('hidden'); modal.setAttribute('aria-hidden', 'false');
  document.body.classList.add('modal-open');
  return true;
}
function confirmEventAnnouncement() {
  const event = getEvent(state.selectedEventId);
  if (!event || event.announced !== false) return;
  event.announced = true;
  closeEventModal(); renderEventSystem(); saveGame('auto', true);
  announcePendingEvents();
}

function advanceTime() {
  if (state.gameEnded) return;
  if (!canAdvanceTime()) {
    showToast(state.pendingTaskResults.length ? '请先查看并确认任务结算' : '请先查看当前时间段的所有新事件');
    return;
  }
  state.step += 1;
  const departed = state.characters.filter(person => person.dangerAtStep && person.dangerAtStep <= state.step);
  if (departed.length) {
    const ids = new Set(departed.map(person => person.id));
    state.characters = state.characters.filter(person => !ids.has(person.id));
    state.history.push({ event: '人物离开', option: '忠诚度过低', result: `${departed.map(person => person.name).join('、')}离开了曹操势力。`, day: state.day, period: state.currentPeriod });
  }
  const index = periods.indexOf(state.currentPeriod);
  if (index === periods.length - 1) {
    state.day += 1; state.currentPeriod = periods[0]; state.dailyEventCount = 0;
  } else state.currentPeriod = periods[index + 1];

  // 每次推进一个季节回合；派遣配置中的一个基础耗时单位仍对应两个回合。
  const finished = [];
  state.activeTasks.forEach(task => {
    const totalSlots = Number(task.durationSlots || Number(task.duration || 1) * SLOTS_PER_HALF_DAY);
    task.elapsedSlots = Number(task.elapsedSlots ?? task.elapsedAdvances ?? 0) + 1;
    task.remainingSlots = Math.max(0, totalSlots - task.elapsedSlots);
    task.elapsedAdvances = task.elapsedSlots;
    task.remaining = Math.ceil(task.remainingSlots / SLOTS_PER_HALF_DAY);
    if (task.remainingSlots <= 0) finished.push(task);
  });
  state.activeTasks = state.activeTasks.filter(task => Number(task.remainingSlots ?? 1) > 0);
  state.pendingTaskResults.push(...finished.map(calculateTaskResult));

  triggerCharacterVisit(); generateDailyEvents();
  state.events.forEach(event => { if (event.announced == null && event.status === 'unread' && event.scheduledAtStep != null && event.scheduledAtStep <= state.step) event.announced = false; });
  renderPeople(); renderEventSystem(); renderTasks(); saveGame('auto', true);
  if (state.pendingTaskResults.length) showTaskResults();
  else if (state.pendingEnding && Number(state.pendingEnding.triggerAtStep || 0) <= state.step) showEndingModal();
  else if (state.pendingVisit) { /* 人物来访结束后再展示时局引子 */ }
  else if (announcePendingEvents()) {}
  else showToast(departed.length ? `${departed.map(person => person.name).join('、')}已离开` : `时间推进至第${state.day}年${state.currentPeriod}`);
}
function generateDailyEvents() {
  // 沿用原有触发节奏：每年夏季安排一项日常事务，偶数年秋季再安排一项。
  // 同一年、同一季节只生成一次，防止结算或读档重复刷出。
  const eligible = state.currentPeriod === '夏' || (state.currentPeriod === '秋' && state.day % 2 === 0);
  if (!eligible) return;
  const milestoneKey = `${state.day}-${state.currentPeriod}`;
  if ((state.dailyEventMilestones || []).includes(milestoneKey)) return;
  state.dailyEventMilestones = [...(state.dailyEventMilestones || []), milestoneKey];
  const available = state.eventConfig.dailyPool.filter(event => !state.seenEventIds.includes(event.id));
  if (!available.length) return;
  const definition = available[Math.floor(Math.random() * available.length)];
  const isInlineDaily = definition.category === 'daily' && Array.isArray(definition.options) && definition.options.length > 0 && definition.options.every(option => !option.dispatch);
  state.events.push({ ...structuredClone(definition), instanceId: `${definition.id}-day${state.day}-step${state.step}`, status: 'unread', announced: false, isInlineDaily, intro: definition.intro || '', period: state.currentPeriod, day: state.day, scheduledAtStep: state.step, selectedOption: null, result: null });
  state.seenEventIds.push(definition.id); state.dailyEventCount = Number(state.dailyEventCount || 0) + 1;
}
const tutorialSteps = [
  { selector: '#top-resource-summary', title: '查看势力资源', copy: '这里显示粮秣、兵力、人才、声望和民心。执行任务、处理事件时，资源可能发生变化。' },
  { selector: '#character-roster', title: '认识麾下人物', copy: '地图下方是当前麾下人物。点击人物卡片，可以查看属性、特性和当前状态。' },
  { selector: '#events-toggle', title: '查看当前事件', copy: '点击这里展开事件列表。主线事件会推动剧情，日常事件则提供额外选择与变化。' },
  { selector: '#advance-time-btn', title: '推进四季回合', copy: '每次推进进入下一个季节：春、夏、秋、冬。冬季结束后进入下一年，任务也会随回合推进结算。' },
  { selector: '.map-stage', title: '观察天下形势', copy: '中央地图展示当前所处的天下局势与城池位置。你可以结合事件、人物和资源，决定接下来的行动。' }
];
let tutorialIndex = 0;
function closeTutorial(markSeen = true) {
  const layer = $('#tutorial-layer');
  if (!layer) return;
  layer.classList.add('hidden');
  document.querySelectorAll('.tutorial-target').forEach(node => node.classList.remove('tutorial-target'));
  if (markSeen) localStorage.setItem('tk_ui_tutorial_seen', '1');
}
function positionTutorial() {
  const layer = $('#tutorial-layer');
  if (!layer || layer.classList.contains('hidden')) return;
  const step = tutorialSteps[tutorialIndex];
  const target = document.querySelector(step.selector);
  if (!target) return;
  const r = target.getBoundingClientRect(), pad = 9;
  const x = Math.max(8, r.left - pad), y = Math.max(8, r.top - pad);
  const right = Math.min(innerWidth - 8, r.right + pad), bottom = Math.min(innerHeight - 8, r.bottom + pad);
  const set = (selector, styles) => Object.assign($(selector).style, styles);
  set('.tutorial-shade-top', {left:'0',top:'0',width:'100%',height:`${y}px`});
  set('.tutorial-shade-bottom', {left:'0',top:`${bottom}px`,width:'100%',height:`${Math.max(0,innerHeight-bottom)}px`});
  set('.tutorial-shade-left', {left:'0',top:`${y}px`,width:`${x}px`,height:`${bottom-y}px`});
  set('.tutorial-shade-right', {left:`${right}px`,top:`${y}px`,width:`${Math.max(0,innerWidth-right)}px`,height:`${bottom-y}px`});
  const card = $('.tutorial-card');
  card.style.left = `${Math.min(Math.max(12, r.left), innerWidth - Math.min(380, innerWidth - 24) - 12)}px`;
  card.style.width = `min(380px, calc(100vw - 24px))`;
  const cardHeight = card.offsetHeight || 180;
  let top = bottom + 16;
  if (top + cardHeight > innerHeight - 12) top = y - cardHeight - 16;
  card.style.top = `${Math.max(12, Math.min(top, innerHeight-cardHeight-12))}px`;
}
function showTutorialStep(index = 0) {
  tutorialIndex = index;
  const step = tutorialSteps[index];
  if (!step) { closeTutorial(); return; }
  const target = document.querySelector(step.selector);
  if (!target) { if (index < tutorialSteps.length - 1) showTutorialStep(index + 1); else closeTutorial(); return; }
  document.querySelectorAll('.tutorial-target').forEach(node => node.classList.remove('tutorial-target'));
  target.classList.add('tutorial-target');
  $('#tutorial-step-count').textContent = `界面指引 ${index + 1}/${tutorialSteps.length}`;
  $('#tutorial-title').textContent = step.title;
  $('#tutorial-copy').textContent = step.copy;
  $('#tutorial-next').textContent = index === tutorialSteps.length - 1 ? '完成' : '下一步';
  $('#tutorial-layer').classList.remove('hidden');
  requestAnimationFrame(positionTutorial);
}
function startTutorial() {
  closeTutorial(false);
  requestAnimationFrame(() => showTutorialStep(0));
}

function newGame() {
  closeEventModal(); closeDispatchModal(); closeVisitModal(); closeDrawers();
  $('#ending-modal').classList.add('hidden'); $('#ending-modal').setAttribute('aria-hidden', 'true'); document.body.classList.remove('modal-open');
  state.characters = state.baseCharacters.filter(person => person.id === 'cao-cao').map(person => structuredClone(person));
  state.events = []; state.activeTasks = []; state.pendingTaskResults = []; state.history = []; state.seenEventIds = []; state.pendingEnding = null; state.dailyEventCount = 0; state.dailyEventMilestones = []; state.recruitmentEventCount = 0; state.pendingVisit = null; state.visitShown = false;
  state.currentPeriod = '春'; state.day = 1; state.step = 0; state.filter = 'all'; state.selectedEventId = null; state.gameEnded = false;
  state.resources = ResourceSystem.fromFactionData(FactionSystem.getResources('cao_cao'));
  const opening = state.eventConfig.openingEvent;
  if (opening) {
    state.events.push({ ...structuredClone(opening), instanceId: `${opening.id}-opening`, status: 'unread', announced: false, intro: opening.intro || '', period: '夏', day: 1, scheduledAtStep: 1, selectedOption: null, result: null });
    state.seenEventIds.push(opening.id);
  }
  const detail = $('#person-detail'); detail.className = 'drawer-detail empty-detail'; detail.textContent = '选择一位人物，查看其详细信息。';
  renderPeople(); renderEventSystem(); renderTasks(); showScreen('game-screen'); saveGame('auto', true);
  setTimeout(startTutorial, 350);
}

function savePayload() {
  return {
    version: 4, savedAt: new Date().toISOString(), characters: state.characters, events: state.events, gameEnded: state.gameEnded,
    currentPeriod: state.currentPeriod, day: state.day, step: state.step, filter: state.filter,
    selectedEventId: state.selectedEventId, resources: state.resources, history: state.history,
    activeTasks: state.activeTasks, pendingTaskResults: state.pendingTaskResults, seenEventIds: state.seenEventIds, pendingEnding: state.pendingEnding, dailyEventCount: state.dailyEventCount || 0, dailyEventMilestones: state.dailyEventMilestones || [], recruitmentEventCount: state.recruitmentEventCount || 0, pendingVisit: state.pendingVisit, visitShown: state.visitShown
  };
}
function saveGame(type = 'auto', quiet = false) {
  try {
    localStorage.setItem(type === 'manual' ? MANUAL_SAVE_KEY : AUTO_SAVE_KEY, JSON.stringify(savePayload()));
    $('#continue-game-btn').disabled = false;
    if (type === 'manual') $('#load-manual-btn').disabled = false;
    if (!quiet) showToast(type === 'manual' ? '手动存档已保存' : '已自动保存');
    return true;
  } catch (error) {
    console.error('存档失败', error); showToast('保存失败，请检查浏览器存储空间'); return false;
  }
}
function migrateActiveTaskDurations() {
  const completed = [];
  state.activeTasks.forEach(task => {
    if (!task.durationTraitBonuses) {
      const event = state.events.find(item => item.instanceId === task.eventId);
      const option = event?.options?.find(item => item.name === task.optionName || item.name === event.selectedOption);
      task.durationTraitBonuses = option?.dispatch?.durationTraitBonuses || {};
    }
    const baseDuration = Number(task.baseDuration || task.duration || 1);
    const reduction = task.people.reduce((sum, id) => {
      const person = state.characters.find(item => item.id === id);
      return sum + (person?.traits || []).reduce((value, trait) => value + Number(task.durationTraitBonuses?.[trait] || 0), 0);
    }, 0);
    const effectiveDuration = Math.max(1, baseDuration - reduction);
    const oldElapsed = Number(task.elapsedSlots ?? task.elapsedAdvances ?? (Number(task.duration || baseDuration) - Number(task.remaining || 0)));
    task.baseDuration = baseDuration; task.duration = effectiveDuration;
    task.durationReduction = Math.max(0, baseDuration - effectiveDuration);
    task.durationSlots = effectiveDuration * SLOTS_PER_HALF_DAY;
    task.elapsedSlots = oldElapsed; task.remainingSlots = Math.max(0, task.durationSlots - oldElapsed);
    task.elapsedAdvances = task.elapsedSlots; task.remaining = Math.ceil(task.remainingSlots / SLOTS_PER_HALF_DAY);
    if (task.remainingSlots <= 0) completed.push(task);
  });
  state.activeTasks = state.activeTasks.filter(task => Number(task.remainingSlots) > 0);
  if (completed.length) state.pendingTaskResults.push(...completed.map(calculateTaskResult));
}
function loadGame(type = 'auto') {
  try {
    const raw = localStorage.getItem(type === 'manual' ? MANUAL_SAVE_KEY : AUTO_SAVE_KEY);
    if (!raw) { showToast(type === 'manual' ? '没有手动存档' : '没有可继续的自动存档'); return false; }
    const data = JSON.parse(raw);
    if (!data || ![3, 4].includes(data.version) || !Array.isArray(data.characters) || !Array.isArray(data.events)) throw new Error('存档格式不正确');
    Object.assign(state, {
      characters: data.characters, events: (data.events || []).map(event => ({ ...event, period: ({ '清晨': '春', '上午': '夏', '下午': '秋', '晚间': '冬' })[event.period] || event.period || '春' })), currentPeriod: ({ '清晨': '春', '上午': '夏', '下午': '秋', '晚间': '冬' })[data.currentPeriod] || data.currentPeriod || '春',
      day: Number(data.day) || 1, step: Number(data.step) || 0, filter: data.filter || 'all',
      selectedEventId: data.selectedEventId || null, resources: ResourceSystem.normalizeSaveResources(data.resources, FactionSystem.getResources('cao_cao')), history: data.history || [], gameEnded: Boolean(data.gameEnded),
      activeTasks: data.activeTasks || [], pendingTaskResults: data.pendingTaskResults || [], seenEventIds: data.seenEventIds || [], pendingEnding: data.pendingEnding || null, dailyEventCount: Number(data.dailyEventCount || 0), dailyEventMilestones: data.dailyEventMilestones || data.events.filter(event => event.category === 'daily').map(event => `${event.day}-${event.period}`), recruitmentEventCount: Number(data.recruitmentEventCount || 0), pendingVisit: data.pendingVisit || null, visitShown: Boolean(data.visitShown)
    });
    // 兼容旧存档：旧版结局曾被设置为若干回合后触发，读档时统一改为当前回合立即展示。
    if (state.pendingEnding) state.pendingEnding.triggerAtStep = state.step;
    migrateActiveTaskDurations();
    closeDrawers(); closeEventModal(); closeDispatchModal();
    const detail = $('#person-detail'); detail.className = 'drawer-detail empty-detail'; detail.textContent = '选择一位人物，查看其详细信息。';
    renderPeople(); renderEventSystem(); renderTasks(); showScreen('game-screen');
    if (state.pendingVisit) showVisitModal();
    else if (state.pendingTaskResults.length) showTaskResults();
    else if (state.pendingEnding && Number(state.pendingEnding.triggerAtStep || 0) <= state.step) showEndingModal();
    showToast(type === 'manual' ? '手动存档已读取' : '已继续上次游戏');
    return true;
  } catch (error) {
    console.error('读取存档失败', error); showToast(`读取存档失败：${error.message}`); return false;
  }
}

async function start() {
  const loadingStartedAt = Date.now();
  const holdLoadingScreen = async () => { const remaining = Math.max(0, 3000 - (Date.now() - loadingStartedAt)); if (remaining) await new Promise(resolve => setTimeout(resolve, remaining)); };
  $('#new-game-btn').disabled = true; $('#continue-game-btn').disabled = true; $('#load-manual-btn').disabled = true;
  $('#new-game-btn').addEventListener('click', () => {
    if (localStorage.getItem(AUTO_SAVE_KEY) && !confirm('开始新游戏将覆盖当前自动存档，是否继续？')) return;
    newGame();
  });
  $('#continue-game-btn').addEventListener('click', () => loadGame('auto'));
  $('#load-manual-btn').addEventListener('click', () => loadGame('manual'));
  $('#manual-save-btn').addEventListener('click', () => saveGame('manual'));
  const settingsMenu = $('#settings-menu-wrap');
  const settingsButton = $('#settings-menu-btn');
  const settingsSubmenu = $('#settings-submenu');
  settingsButton.addEventListener('click', () => {
    const willOpen = settingsSubmenu.hidden;
    settingsSubmenu.hidden = !willOpen;
    settingsButton.setAttribute('aria-expanded', String(willOpen));
  });
  document.addEventListener('click', event => {
    if (!settingsMenu.contains(event.target)) {
      settingsSubmenu.hidden = true;
      settingsButton.setAttribute('aria-expanded', 'false');
    }
  });
  $('#tutorial-replay-btn').addEventListener('click', startTutorial);
  $('#tutorial-close').addEventListener('click', () => closeTutorial());
  $('#tutorial-skip').addEventListener('click', () => closeTutorial());
  $('#tutorial-next').addEventListener('click', () => tutorialIndex >= tutorialSteps.length - 1 ? closeTutorial() : showTutorialStep(tutorialIndex + 1));
  window.addEventListener('resize', positionTutorial);
  window.addEventListener('scroll', positionTutorial, true);
  $('#advance-time-btn').addEventListener('click', advanceTime);
  $('#back-menu-btn').addEventListener('click', () => { closeEventModal(); closeDispatchModal(); closeDrawers(); showScreen('main-menu'); });
  $('#task-result-confirm').addEventListener('click', acknowledgeTaskResults);
  $('#ending-confirm').addEventListener('click', acknowledgeEnding);
  $('#visit-modal-content').addEventListener('click', event => { if (event.target.closest('#visit-next')) advanceVisitDialogue(); if (event.target.closest('#visit-confirm')) acceptCharacterVisit(); });
  $('#task-result-modal').addEventListener('click', event => { if (event.target.matches('[data-task-result-close="true"]')) showToast('请点击“查看完毕”确认任务结算'); });
  $('#events-toggle').addEventListener('click', () => toggleDrawer('events'));
  $('#people-list').addEventListener('click', event => { const card = event.target.closest('[data-person]'); if (card) showPerson(card.dataset.person); });
  $('#character-roster')?.addEventListener('click', event => { const card = event.target.closest('[data-person]'); if (card) showPerson(card.dataset.person); });
  $('#events-list').addEventListener('click', event => { const card = event.target.closest('[data-event]'); if (card) openEventModal(card.dataset.event); });
  $('#event-modal-content').addEventListener('click', event => { if (event.target.closest('#event-intro-continue')) { confirmEventAnnouncement(); return; } if (event.target.closest('#daily-event-finish')) { closeEventModal(); renderEventSystem(); saveGame('auto', true); announcePendingEvents(); return; } const button = event.target.closest('[data-option]'); if (button) resolveEvent(state.selectedEventId, button.dataset.option); });
  $('#event-modal-close').addEventListener('click', closeEventModal);
  $('#event-modal').addEventListener('click', event => { if (event.target.matches('[data-modal-close="true"]')) closeEventModal(); });
  $('#dispatch-modal-content').addEventListener('change', updateDispatchPreview);
  $('#dispatch-modal-content').addEventListener('click', event => {
    if (event.target.closest('#dispatch-confirm')) confirmDispatch();
    if (event.target.closest('#dispatch-cancel')) closeDispatchModal();
  });
  $('#dispatch-modal-close').addEventListener('click', closeDispatchModal);
  $('#dispatch-modal').addEventListener('click', event => { if (event.target.matches('[data-dispatch-close="true"]')) closeDispatchModal(); });
  $('#event-filters').addEventListener('click', event => {
    const button = event.target.closest('[data-filter]');
    if (!button) return;
    state.filter = button.dataset.filter; renderEventSystem();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') { if (!$('#tutorial-layer').classList.contains('hidden')) closeTutorial(); else { closeEventModal(); closeDispatchModal(); closeDrawers(); } }
  });
  try {
    await loadData();
    if (document.fonts?.ready) await document.fonts.ready;
    renderPeople(); renderEventSystem(); renderTasks();
    $('#new-game-btn').disabled = false;
    $('#continue-game-btn').disabled = !localStorage.getItem(AUTO_SAVE_KEY);
    $('#load-manual-btn').disabled = !localStorage.getItem(MANUAL_SAVE_KEY);
    await holdLoadingScreen();
    document.getElementById('loading-screen')?.classList.add('is-loaded');
  } catch (error) {
    console.error('游戏数据加载失败：', error);
    const notice = document.createElement('div'); notice.className = 'data-warning';
    notice.textContent = `数据加载失败：${error.message}。请确认通过 Live Server 从项目根目录启动。`;
    document.querySelector('.map-stage')?.prepend(notice);
    await holdLoadingScreen();
    document.getElementById('loading-screen')?.classList.add('is-loaded');
  }
}

start();
