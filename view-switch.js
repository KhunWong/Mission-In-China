// 文章由 hash 控制；关闭文章不会撤销最后的选择。
export function nextViewState(state, change, articleEvent) {
  if (change.source && change.source !== state.view) return state;
  return {
    view: change.view ?? state.view,
    selectedEvent: articleEvent ?? change.selectedEvent ?? state.selectedEvent,
  };
}

export function bindViewSwitch(controller) {
  const buttons = document.querySelectorAll('#viewSwitchSlot button');
  const panels = {
    atlas: document.getElementById('atlasView'),
    timeline: document.getElementById('timelineView'),
  };
  const viewPanels = Object.values(panels).filter(Boolean);
  const listeners = {};
  let state = { view: document.body.dataset.view, selectedEvent: null };

  function activate(change) {
    state = nextViewState(state, change, controller.currentEvent());
    document.body.dataset.view = state.view;
    for (const button of buttons) {
      const active = button.dataset.view === state.view;
      button.setAttribute('aria-pressed', String(active));
      const panel = panels[button.dataset.view];
      if (panel) panel.hidden = !active;
    }
    // 必须先显示，再量取时间轴宽度或地图舞台尺寸。
    listeners[state.view]?.onActivate(state.selectedEvent);
  }

  for (const button of buttons) {
    button.addEventListener('click', () => {
      if (button.dataset.view !== state.view) activate({ view: button.dataset.view });
    });
  }

  controller.subscribe({
    onOpen(event) {
      for (const panel of viewPanels) panel.inert = true;
      // 两个视图和文章共用清单中的事件对象；重读当前事件不打断滚动和分幕动画。
      if (state.selectedEvent === event) return;
      state = nextViewState(state, {}, event);
      listeners[state.view]?.onArticleOpen?.(event);
    },
    onBeforeClose() {
      for (const panel of viewPanels) panel.inert = false;
    },
    onClose() {
      listeners[state.view]?.onClose?.();
      if (document.activeElement === document.body || document.activeElement.closest('#article')) {
        document.querySelector('#viewSwitchSlot [aria-pressed="true"]')?.focus({ preventScroll: true });
      }
    },
  });

  return {
    subscribe(view, listener) {
      listeners[view] = listener;
      if (state.view === view) listener.onActivate(state.selectedEvent);
    },
    select(source, selectedEvent) {
      state = nextViewState(state, { source, selectedEvent }, controller.currentEvent());
    },
  };
}