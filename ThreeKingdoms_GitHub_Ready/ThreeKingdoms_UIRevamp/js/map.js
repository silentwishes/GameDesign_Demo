(() => {
  'use strict';

  const viewport = document.getElementById('han-map-viewport');
  const svg = document.getElementById('han-map');
  const popup = document.getElementById('map-info-popup');
  const popupContent = document.getElementById('map-info-content');
  const data = window.HAN_MAP_DATA || [];
  if (!viewport || !svg || !popup || !popupContent || !data.length) return;

  const byStateName = new Map(data.map((state) => [state.name, state]));
  const commanderyNodes = [...svg.querySelectorAll('.han-commandery')];
  const stateNodes = [...svg.querySelectorAll('[data-state-label]')];
  let zoom = 1;
  let offsetX = 0;
  let offsetY = 0;
  let pointerStart = null;
  let pointerInteraction = false;
  let dragMoved = false;
  let suppressNextClick = false;
  let activeHoverKey = '';

  function applyTransform() {
    svg.style.transform = `translate3d(${offsetX}px, ${offsetY}px, 0) scale(${zoom})`;
  }

  function hidePopup() {
    activeHoverKey = '';
    popup.classList.add('hidden');
    popupContent.replaceChildren();
  }

  function addRow(label, value) {
    const row = document.createElement('p');
    const key = document.createElement('span');
    const val = document.createElement('strong');
    key.textContent = label;
    val.textContent = value;
    row.append(key, val);
    return row;
  }

  function positionPopup(point) {
    if (!point) return;
    const bounds = viewport.getBoundingClientRect();
    const margin = 10;
    const gap = 15;
    const popupWidth = popup.offsetWidth || 270;
    const popupHeight = popup.offsetHeight || 140;
    const x = point.clientX - bounds.left;
    const y = point.clientY - bounds.top;

    let left = x + gap;
    let top = y + gap;
    if (left + popupWidth > bounds.width - margin) left = x - popupWidth - gap;
    if (top + popupHeight > bounds.height - margin) top = y - popupHeight - gap;
    left = Math.max(margin, Math.min(left, bounds.width - popupWidth - margin));
    top = Math.max(margin, Math.min(top, bounds.height - popupHeight - margin));
    popup.style.left = `${left}px`;
    popup.style.top = `${top}px`;
  }

  function showInfo(kind, state, county, point) {
    if (!state) return;
    const key = kind === 'state'
      ? `state:${state.id}`
      : `county:${state.id}:${county?.name || ''}`;

    if (activeHoverKey !== key) {
      activeHoverKey = key;
      popupContent.replaceChildren();
      const kicker = document.createElement('div');
      kicker.className = 'map-info-kicker';
      kicker.textContent = kind === 'state' ? '州部档案' : '郡国档案';
      const title = document.createElement('h3');
      title.textContent = kind === 'state' ? state.name : county.name;
      popupContent.append(kicker, title);

      if (kind === 'state') {
        popupContent.append(
          addRow('所属政区', '东汉州部'),
          addRow('郡国数量', `${state.count} 个`),
          addRow('治所', state.seat)
        );
      } else {
        popupContent.append(
          addRow('所属州部', state.name),
          addRow('治所', county.seat)
        );
      }
      const desc = document.createElement('p');
      desc.className = 'map-info-desc';
      desc.textContent = kind === 'state' ? state.desc : county.desc;
      popupContent.append(desc);
      popup.classList.remove('hidden');
    }
    positionPopup(point);
  }

  function showTarget(target, point) {
    const countyNode = target?.closest?.('.han-commandery');
    if (countyNode) {
      const state = byStateName.get(countyNode.dataset.state);
      const county = state?.counties.find((item) => item.name === countyNode.dataset.county);
      if (state && county) showInfo('county', state, county, point);
      return Boolean(state && county);
    }
    const stateNode = target?.closest?.('[data-state-label]');
    if (stateNode) {
      const state = byStateName.get(stateNode.dataset.stateLabel);
      if (state) showInfo('state', state, null, point);
      return Boolean(state);
    }
    return false;
  }

  function zoomAt(nextZoom, clientX, clientY) {
    const rect = viewport.getBoundingClientRect();
    const cx = clientX ?? rect.left + rect.width / 2;
    const cy = clientY ?? rect.top + rect.height / 2;
    const relativeX = cx - rect.left - rect.width / 2;
    const relativeY = cy - rect.top - rect.height / 2;
    const newZoom = Math.max(0.75, Math.min(2.7, nextZoom));
    const ratio = newZoom / zoom;
    offsetX = relativeX - (relativeX - offsetX) * ratio;
    offsetY = relativeY - (relativeY - offsetY) * ratio;
    zoom = newZoom;
    applyTransform();
  }

  document.getElementById('map-zoom-in')?.addEventListener('click', () => zoomAt(zoom + 0.18));
  document.getElementById('map-zoom-out')?.addEventListener('click', () => zoomAt(zoom - 0.18));
  document.getElementById('map-reset')?.addEventListener('click', () => {
    zoom = 1;
    offsetX = 0;
    offsetY = 0;
    applyTransform();
    hidePopup();
  });

  // Every county polygon remains a live hover target, whether its label is visible or not.
  svg.addEventListener('pointermove', (event) => {
    if (pointerStart && dragMoved) { hidePopup(); return; }
    if (!showTarget(event.target, event)) hidePopup();
  });
  svg.addEventListener('pointerleave', hidePopup);

  // Keyboard focus reveals the same information without requiring a click.
  svg.addEventListener('focusin', (event) => {
    // Mouse clicks can focus SVG regions; only keyboard focus should open this tooltip.
    if (pointerInteraction) return;
    const rect = event.target.getBoundingClientRect();
    const point = { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
    if (!showTarget(event.target, point)) hidePopup();
  });
  svg.addEventListener('focusout', (event) => {
    if (!svg.contains(event.relatedTarget)) hidePopup();
  });

  viewport.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || event.target.closest('.map-zoom-controls')) return;
    pointerInteraction = true;
    pointerStart = { x: event.clientX, y: event.clientY, ox: offsetX, oy: offsetY, id: event.pointerId };
    dragMoved = false;
    hidePopup();
  });
  window.addEventListener('pointermove', (event) => {
    if (!pointerStart || pointerStart.id !== event.pointerId) return;
    const dx = event.clientX - pointerStart.x;
    const dy = event.clientY - pointerStart.y;
    if (!dragMoved && Math.hypot(dx, dy) > 4) dragMoved = true;
    if (dragMoved) {
      offsetX = pointerStart.ox + dx;
      offsetY = pointerStart.oy + dy;
      applyTransform();
      hidePopup();
    }
  });
  function finishPointer(event) {
    if (!pointerStart || pointerStart.id !== event.pointerId) return;
    if (dragMoved) suppressNextClick = true;
    pointerStart = null;
    pointerInteraction = false;
  }
  window.addEventListener('pointerup', finishPointer);
  window.addEventListener('pointercancel', finishPointer);
  viewport.addEventListener('wheel', (event) => {
    if (event.target.closest('.map-zoom-controls')) return;
    event.preventDefault();
    zoomAt(zoom + (event.deltaY < 0 ? 0.12 : -0.12), event.clientX, event.clientY);
  }, { passive: false });
  viewport.addEventListener('click', (event) => {
    if (suppressNextClick) {
      suppressNextClick = false;
      event.preventDefault();
    }
  });

  commanderyNodes.forEach((node) => node.setAttribute('aria-label', `${node.dataset.county}，${node.dataset.state}`));
  stateNodes.forEach((node) => node.setAttribute('aria-label', `查看${node.dataset.stateLabel}州信息`));
  applyTransform();
})();
