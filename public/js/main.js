import { appState, uiHooks, initThemeToggle } from './state.js';
import {
  applyConfigToForm,
  renderPresetBar,
  refreshHealthAndAssets,
  initHoverPreview,
  initCharAndConfigEvents
} from './chars_images.js';
import { renderEditorList, initScriptEditorEvents } from './script_editor.js';
import { updateRecUi, startRecPolling, initPlayerAndLiveEvents } from './player_live.js';

uiHooks.renderEditorList = renderEditorList;
uiHooks.renderPresetBar = renderPresetBar;
uiHooks.applyConfigToForm = applyConfigToForm;
uiHooks.updateRecUi = updateRecUi;

initThemeToggle();
initHoverPreview();
initCharAndConfigEvents();
initScriptEditorEvents();
initPlayerAndLiveEvents();

async function init() {
  appState.config = await fetch('/api/config').then((r) => r.json());
  renderPresetBar();
  await refreshHealthAndAssets();
  renderEditorList();
  const st = await fetch('/api/record-status').then((r) => r.json()).catch(() => ({}));
  if (st.active) startRecPolling();
}

init();