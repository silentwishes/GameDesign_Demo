/* 资源系统：统一管理资源名称、初始值、存档兼容和变化范围。 */
(function (global) {
  'use strict';

  const definitions = [
    { key: 'grain', name: '粮秣', defaultValue: 10 },
    { key: 'manpower', name: '兵力', defaultValue: 20 },
    { key: 'talent', name: '人才', defaultValue: 10 },
    { key: 'prestige', name: '声望', defaultValue: 10 },
    { key: 'popularSupport', name: '民心', defaultValue: 20 }
  ];
  const keyByName = Object.fromEntries(definitions.map(item => [item.name, item.key]));
  const nameByKey = Object.fromEntries(definitions.map(item => [item.key, item.name]));

  function clamp(value) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.min(100, Math.max(0, Math.round(number))) : 0;
  }

  function fromFactionData(resources) {
    const source = resources || {};
    return Object.fromEntries(definitions.map(item => [item.name, clamp(source[item.key] ?? item.defaultValue)]));
  }

  function normalizeSaveResources(saved, factionDefaults) {
    const source = saved || {};
    const defaults = fromFactionData(factionDefaults);
    const normalized = {};
    definitions.forEach(item => {
      const value = source[item.name] ?? source[item.key] ?? defaults[item.name];
      normalized[item.name] = clamp(value);
    });
    return normalized;
  }

  function applyEffects(current, effects) {
    const next = { ...normalizeSaveResources(current) };
    const applied = {};
    Object.entries(effects || {}).forEach(([key, value]) => {
      const name = nameByKey[key] || (keyByName[key] ? key : null);
      if (!name) return;
      const before = next[name];
      next[name] = clamp(before + Number(value || 0));
      const delta = next[name] - before;
      if (delta !== 0) applied[name] = delta;
    });
    return { resources: next, applied };
  }

  function getDefinitions() { return definitions.map(item => ({ ...item })); }

  global.ResourceSystem = { definitions, getDefinitions, fromFactionData, normalizeSaveResources, applyEffects, clamp };
})(window);
