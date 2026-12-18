/* 势力基础数据系统：只负责加载、查询和校验静态势力数据，不处理NPC行动或资源变化。 */
(function (global) {
  'use strict';

  const data = { factions: [], territories: [], characters: [], resources: [] };
  const resourceKeys = ['grain', 'manpower', 'talent', 'prestige', 'popularSupport'];

  function initialize(payload) {
    data.factions = Array.isArray(payload.factions) ? payload.factions : [];
    data.territories = Array.isArray(payload.territories) ? payload.territories : [];
    data.characters = Array.isArray(payload.characters) ? payload.characters : [];
    data.resources = Array.isArray(payload.resources) ? payload.resources : [];
    const report = validate();
    if (!report.valid) throw new Error(`势力数据校验失败：${report.errors.join('；')}`);
    return report;
  }

  function validate() {
    const errors = [];
    const factionIds = new Set();
    data.factions.forEach(item => {
      if (!item.id || factionIds.has(item.id)) errors.push(`势力ID缺失或重复：${item.id || '未命名'}`);
      factionIds.add(item.id);
    });
    data.territories.forEach(item => {
      if (!factionIds.has(item.factionId)) errors.push(`郡城 ${item.name} 指向不存在的势力 ${item.factionId}`);
    });
    const territoryOwners = new Map();
    data.territories.forEach(item => {
      if (territoryOwners.has(item.id)) errors.push(`郡城ID重复：${item.id}`);
      territoryOwners.set(item.id, item.factionId);
    });
    data.characters.forEach(item => {
      if (!factionIds.has(item.factionId)) errors.push(`人物 ${item.name} 指向不存在的势力 ${item.factionId}`);
    });
    data.resources.forEach(item => {
      if (!factionIds.has(item.factionId)) errors.push(`资源记录指向不存在的势力 ${item.factionId}`);
      resourceKeys.forEach(key => {
        const value = item.resources?.[key];
        if (!Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > 100) {
          errors.push(`势力 ${item.factionId} 的资源 ${key} 必须是 0–100 的数值`);
        }
      });
    });
    const playerFactions = data.factions.filter(item => item.type === 'player');
    if (playerFactions.length !== 1 || playerFactions[0]?.id !== 'cao_cao') errors.push('玩家势力必须且只能是曹操');
    const caoTerritories = data.territories.filter(item => item.factionId === 'cao_cao').map(item => item.id);
    if (caoTerritories.length !== 1 || caoTerritories[0] !== 'chenliu') errors.push('曹操初始控制区域必须只有陈留郡');
    if (data.territories.some(item => item.factionId === 'liu_bei')) errors.push('刘备初始不能控制郡城');
    return { valid: errors.length === 0, errors, factionCount: data.factions.length, majorFactionCount: data.factions.filter(item => item.category === 'major').length };
  }

  function getAll() { return data.factions.map(item => ({ ...item })); }
  function getById(id) { const item = data.factions.find(faction => faction.id === id); return item ? { ...item } : null; }
  function getTerritories(factionId) { return data.territories.filter(item => item.factionId === factionId).map(item => ({ ...item })); }
  function getCharacters(factionId) { return data.characters.filter(item => item.factionId === factionId).map(item => ({ ...item })); }
  function getResources(factionId) { const item = data.resources.find(record => record.factionId === factionId); return item ? { ...item.resources } : null; }
  function getOwner(territoryId) { const item = data.territories.find(territory => territory.id === territoryId); return item ? getById(item.factionId) : null; }

  global.FactionSystem = { initialize, validate, getAll, getById, getTerritories, getCharacters, getResources, getOwner, resourceKeys };
})(window);
