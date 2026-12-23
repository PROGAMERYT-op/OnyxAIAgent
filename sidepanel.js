// =============================================================================
// Onyx AI Agent — Side Panel Logic (v2)
// Onboarding, chat UI (with live steering & questions), history, tasks, settings.
// =============================================================================

'use strict';

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
let port = null;
let config = {
  provider: null, apiKey: null, model: null, customUrl: null, providerKeys: {},
  safetyLevel: 'relaxed', maxSteps: 30, chatHistoryEnabled: true, historyRetentionDays: 5,
  batchEnabled: true, visionMode: 'auto', nativeInput: false, visualEffects: true, notifications: true, memoryEnabled: true,
  thinking: 'off', actionSpeed: 'balanced', streaming: true, countdownReview: true, commandBar: true, speakReplies: false, smartPick: true
};
let configLoaded = false;
let allModels = [];
let modelsProvider = null;
let conversationHistory = []; // [{role, content}] — user requests + final agent answers
let isAgentRunning = false;
let runKind = null;
let pendingQuestion = null;
let currentChatId = null;
let currentChatTitle = null;
let currentChatCreatedAt = null;
let currentLoadedTasks = [];
let lastLoadedChats = [];
let editingTaskId = null;
let msgCounter = 0;

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

const screens = {
  welcome: $('#screen-welcome'),
  auth: $('#screen-auth'),
  chat: $('#screen-chat'),
  macros: $('#screen-macros'),
  history: $('#screen-history'),
  settings: $('#screen-settings')
};

const els = {
  btnGetStarted: $('#btn-get-started'),
  // Auth
  authProvider: $('#auth-provider'),
  authBaseUrlField: $('#auth-baseurl-field'),
  authBaseUrl: $('#auth-baseurl'),
  authKeyLabel: $('#auth-key-label'),
  authApikey: $('#auth-apikey'),
  authToggleKey: $('#auth-toggle-key'),
  authModelInput: $('#auth-model-input'),
  authModelArea: $('#auth-model-area'),
  btnConnectAgent: $('#btn-connect-agent'),
  authError: $('#auth-error'),
  // Chat
  headerModelName: $('#header-model-name'),
  chatMessages: $('#chat-messages'),
  statusBar: $('#status-bar'),
  statusText: $('#status-text'),
  btnStopAgent: $('#btn-stop-agent'),
  btnPauseAgent: $('#btn-pause-agent'),
  btnMic: $('#btn-mic'),
  btnLive: $('#btn-live'),
  voicePreview: $('#voice-preview'),
  voiceText: $('#voice-text'),
  countdownBanner: $('#countdown-banner'),
  countdownText: $('#countdown-text'),
  countdownNum: $('#countdown-num'),
  countdownBar: $('#countdown-bar'),
  btnCountdownCancel: $('#btn-countdown-cancel'),
  btnCountdownGo: $('#btn-countdown-go'),
  chatInput: $('#chat-input'),
  btnSend: $('#btn-send'),
  btnNewChat: $('#btn-new-chat'),
  btnExportChat: $('#btn-export-chat'),
  inputHint: $('#input-hint'),
  planCard: $('#plan-card'),
  planList: $('#plan-list'),
  planToggle: $('#plan-toggle'),
  questionBanner: $('#question-banner'),
  questionText: $('#question-text'),
  // History
  historyList: $('#history-list'),
  historySearch: $('#history-search'),
  // Settings
  settingProvider: $('#setting-provider'),
  settingBaseUrl: $('#setting-baseurl'),
  settingApikeyLabel: $('#setting-apikey-label'),
  settingApikey: $('#setting-apikey'),
  settingApikeyToggle: $('#setting-toggle-key'),
  settingModel: $('#setting-model'),
  settingModelList: $('#setting-model-list'),
  settingModelCount: $('#setting-model-count'),
  btnRefreshModels: $('#btn-refresh-models'),
  btnTestConnection: $('#btn-test-connection'),
  settingVision: $('#setting-vision'),
  settingMaxSteps: $('#setting-max-steps'),
  settingBatch: $('#settings-batch-enabled'),
  settingNativeInput: $('#setting-native-input'),
  settingVisualEffects: $('#setting-visual-effects'),
  settingNotifications: $('#setting-notifications'),
  settingMemory: $('#setting-memory'),
  settingThinking: $('#setting-thinking'),
  settingActionSpeed: $('#setting-action-speed'),
  settingStreaming: $('#setting-streaming'),
  settingCommandBar: $('#setting-command-bar'),
  settingSmartPick: $('#setting-smart-pick'),
  settingCountdown: $('#setting-countdown'),
  settingSpeak: $('#setting-speak'),
  settingVoiceLang: $('#setting-voice-lang'),
  settingVoiceEngine: $('#setting-voice-engine'),
  settingChatHistory: $('#setting-chat-history'),
  settingRetention: $('#setting-retention'),
  btnSaveSettings: $('#btn-save-settings'),
  btnResetExtension: $('#btn-reset-extension'),
  btnClearMemory: $('#btn-clear-memory'),
  // Permission modal
  permissionModal: $('#permission-modal'),
  permissionReason: $('#permission-reason'),
  permissionPlanned: $('#permission-planned'),
  permissionList: $('#permission-list'),
  btnPermissionApprove: $('#btn-permission-approve'),
  btnPermissionReject: $('#btn-permission-reject'),
  btnPermissionApproveAll: $('#btn-permission-approve-all'),
  // Tasks
  macrosList: $('#macros-list'),
  btnNewJsonTask: $('#btn-new-json-task'),
  btnImportTasks: $('#btn-import-tasks'),
  btnExportTasks: $('#btn-export-tasks'),
  tasksFileInput: $('#tasks-file-input'),
  modalJsonTask: $('#modal-json-task'),
  modalTaskTitle: $('#modal-task-title'),
  btnCloseTaskModal: $('#btn-close-task-modal'),
  taskInputName: $('#task-input-name'),
  taskInputLoops: $('#task-input-loops'),
  taskInputStepDelay: $('#task-input-step-delay'),
  taskInputLoopDelay: $('#task-input-loop-delay'),
  taskInputStopOnError: $('#task-input-stop-on-error'),
  taskInputJson: $('#task-input-json'),
  btnFormatTaskJson: $('#btn-format-task-json'),
  btnCancelTask: $('#btn-cancel-task'),
  btnRunTaskModal: $('#btn-run-task-modal'),
  btnSaveTaskModal: $('#btn-save-task-modal'),
  // Loop progress
  loopProgressCard: $('#loop-progress-card'),
  loopProgressName: $('#loop-progress-name'),
  loopProgressCounter: $('#loop-progress-counter'),
  loopProgressStepDesc: $('#loop-progress-step-desc'),
  loopProgressFill: $('#loop-progress-fill'),
  btnStopLoopCard: $('#btn-stop-loop-card'),
  downloadAnchor: $('#download-anchor')
};

// ---------------------------------------------------------------------------
// Port connection (auto-reconnect; re-syncs run state after reconnect)
// ---------------------------------------------------------------------------
let reconnectTimer = null;
let heartbeat = null;

function connectPort() {
  try {
    port = chrome.runtime.connect({ name: 'agent-panel' });
  } catch (e) {
    console.error('[SidePanel] Failed to connect port:', e);
    scheduleReconnect();
    return;
  }
  port.onMessage.addListener(handlePortMessage);
  port.onDisconnect.addListener(() => {
    port = null;
    scheduleReconnect();
  });
  postRaw({ type: 'get_state' });
  postRaw({ type: 'panel_visibility', visible: document.visibilityState === 'visible' });
  if (!heartbeat) {
    // Port traffic keeps the MV3 service worker alive during long runs.
    heartbeat = setInterval(() => { if (port && isAgentRunning) postRaw({ type: 'ping' }); }, 20000);
  }
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectPort();
    if (!configLoaded) sendMessage({ type: 'get_config' });
  }, 500);
}

function postRaw(msg) {
  if (!port) return false;
  try {
    port.postMessage(msg);
    return true;
  } catch (e) {
    return false;
  }
}

function sendMessage(msg) {
  if (postRaw(msg)) return;
  connectPort();
  setTimeout(() => {
    if (!postRaw(msg)) showToast('Lost connection to the extension. Try reopening the panel.', 'error');
  }, 300);
}

// ---------------------------------------------------------------------------
// Port message handler
// ---------------------------------------------------------------------------
function handlePortMessage(msg) {
  switch (msg.type) {
    case 'config': {
      config = { ...config, ...msg.data };
      configLoaded = true;
      if (isConfigured(config)) {
        if (screens.welcome.classList.contains('active') || screens.auth.classList.contains('active')) showScreen('chat');
        setHeaderModel(config.model);
      }
      sendMessage({ type: 'purge_old_chats', retentionDays: config.historyRetentionDays });
      consumePendingPrompt();
      break;
    }

    case 'config_saved':
      config = { ...config, ...msg.data };
      setHeaderModel(config.model);
      break;

    case 'state':
      applyRunState(msg.data);
      break;

    case 'run_started':
      setRunning(true, msg.kind);
      if (msg.kind === 'agent') hidePlan();
      break;

    case 'run_ended':
      setRunning(false);
      hideQuestion();
      hidePermissionModal();
      hideLoopProgress();
      hideCountdown();
      setPausedUI(false);
      break;

    case 'models':
      allModels = msg.data || [];
      modelsProvider = msg.provider;
      renderAuthModelChips();
      updateSettingsModelList();
      break;

    case 'models_error':
      allModels = [];
      lastAuthFetchKey = ''; // allow retrying the same inputs
      els.authModelArea.innerHTML = `<div class="loading-spinner-sm error-text">${escapeHTML(msg.error)}<br><small>You can still type a model id above.</small></div>`;
      updateSettingsModelList();
      showToast(msg.error, 'error');
      break;

    case 'agent_message':
      handleAgentMessage(msg);
      autoSaveChat();
      break;

    case 'plan':
      renderPlan(msg.plan);
      break;

    case 'status':
      showStatus(msg.status, msg.state);
      break;

    case 'paused':
      setPausedUI(true, msg.reason);
      break;

    case 'resumed':
      setPausedUI(false);
      break;

    case 'countdown':
      showCountdown(msg.description, msg.ms);
      break;

    case 'countdown_cleared':
      hideCountdown(msg.cancelled);
      break;

    case 'steer_from_page':
      $('#chat-welcome')?.remove();
      addMessage('user', msg.text, 'Guidance (from page)');
      conversationHistory.push({ role: 'user', content: `(Guidance during the task) ${msg.text}` });
      autoSaveChat();
      break;

    case 'voice_start':
      chrome.storage.session.remove('pendingVoice').catch(() => {}); // handled here; don't replay on next open
      startVoice({ fromShortcut: true });
      break;

    case 'transcription':
      handleTranscription(msg);
      break;

    case 'batch_action_update':
      showStatus(`⚡ Action ${msg.actionIndex + 1}/${msg.totalActions}: ${msg.summary || msg.action}`);
      break;

    case 'done':
      handleAgentDone(msg);
      autoSaveChat();
      break;

    case 'stopped':
      if (!msg.silent) handleAgentStopped(msg);
      else setRunning(false);
      autoSaveChat();
      break;

    case 'error':
      handleAgentError(msg);
      autoSaveChat();
      sendMessage({ type: 'get_state' });
      break;

    case 'toast':
      showToast(msg.message, msg.level || 'info');
      break;

    case 'permission_request':
      showPermissionModal(msg.reason, msg.plannedAction, msg.actions);
      break;

    case 'permission_cleared':
      hidePermissionModal();
      break;

    case 'question':
      showQuestion(msg.question, true);
      break;

    case 'question_cleared':
      hideQuestion();
      break;

    case 'clipboard_write':
      writeClipboard(msg.text).then(ok => sendMessage({ type: 'clipboard_result', requestId: msg.requestId, ok }));
      break;

    case 'repetitive_task_saved':
    case 'macro_saved':
      showToast(`Task "${msg.task?.name || msg.macro?.name || 'Task'}" saved!`, 'success');
      if (screens.macros.classList.contains('active')) sendMessage({ type: 'load_repetitive_tasks' });
      break;

    case 'repetitive_tasks_loaded':
    case 'macros_loaded':
      renderMacrosList(msg.data);
      break;

    case 'loop_progress':
      handleLoopProgress(msg);
      break;

    case 'loop_finished':
      hideLoopProgress();
      break;

    case 'memory_cleared':
      showToast('Agent memory cleared.', 'info');
      break;

    case 'chats_loaded':
      lastLoadedChats = msg.data || [];
      renderHistoryList();
      break;

    case 'chat_deleted':
      sendMessage({ type: 'load_chats' });
      showToast('Chat deleted', 'info');
      break;

    case 'api_test_result':
      if (msg.success) showToast(`Connection OK (${msg.latencyMs} ms)`, 'success');
      else showToast(`Test failed: ${msg.error}`, 'error');
      if (els.btnTestConnection) els.btnTestConnection.disabled = false;
      break;

    case 'reset_done':
      resetLocalState();
      break;
  }
}

function isConfigured(c) {
  if (!c.provider || !c.model) return false;
  return c.provider === 'custom' ? !!c.customUrl : !!c.apiKey;
}

function applyRunState(s) {
  if (!s || !s.running) {
    if (isAgentRunning) setRunning(false);
    return;
  }
  setRunning(true, s.kind);
  if (s.status) showStatus(s.status);
  if (s.plan) renderPlan(s.plan);
  if (s.pendingPermission) showPermissionModal(s.pendingPermission.reason, s.pendingPermission.plannedAction, s.pendingPermission.actions);
  if (s.pendingQuestion) showQuestion(s.pendingQuestion.question, false);
  setPausedUI(!!s.paused, s.paused);
  if (s.countdown && s.countdown.ms > 0) showCountdown(s.countdown.description, s.countdown.ms);
}

// ---------------------------------------------------------------------------
// Screens & navigation
// ---------------------------------------------------------------------------
function showScreen(name) {
  Object.values(screens).forEach(s => s.classList.remove('active'));
  screens[name]?.classList.add('active');
  $$('.nav-item').forEach(btn => btn.classList.toggle('active', btn.dataset.nav === name));
  if (name === 'history') sendMessage({ type: 'load_chats' });
  if (name === 'macros') sendMessage({ type: 'load_repetitive_tasks' });
  if (name === 'settings') openSettingsScreen();
  if (name === 'chat') setTimeout(() => els.chatInput.focus(), 50);
}

document.addEventListener('click', (e) => {
  const navBtn = e.target.closest('.nav-item[data-nav]');
  if (navBtn) {
    showScreen(navBtn.dataset.nav);
    return;
  }

  const chip = e.target.closest('.example-chip[data-cmd]');
  if (chip) {
    els.chatInput.value = chip.dataset.cmd;
    autoResizeInput();
    sendUserMessage();
    return;
  }

  const thoughtBtn = e.target.closest('.thought-toggle');
  if (thoughtBtn) {
    const el = document.getElementById(thoughtBtn.dataset.thoughtId);
    if (el) {
      el.classList.toggle('open');
      thoughtBtn.classList.toggle('open');
    }
    return;
  }

  const loadBtn = e.target.closest('.history-item-content[data-chat-id]');
  if (loadBtn) {
    const chat = lastLoadedChats.find(c => c.id === loadBtn.dataset.chatId);
    if (chat) loadChat(chat);
    return;
  }

  const deleteBtn = e.target.closest('.history-item-delete[data-delete-id]');
  if (deleteBtn) {
    e.stopPropagation();
    deleteChatById(deleteBtn.dataset.deleteId);
    return;
  }

  const playBtn = e.target.closest('.macro-play[data-macro-id]');
  if (playBtn) {
    e.stopPropagation();
    if (isAgentRunning) { showToast('Something is already running.', 'warning'); return; }
    startRunLocally();
    sendMessage({ type: 'run_loop_task', taskId: playBtn.dataset.macroId, ...activeTabHint() });
    showScreen('chat');
    return;
  }

  const editBtn = e.target.closest('.macro-edit[data-macro-id]');
  if (editBtn) {
    e.stopPropagation();
    const task = currentLoadedTasks.find(t => t.id === editBtn.dataset.macroId);
    if (task) openTaskEditorModal(task);
    return;
  }

  const delTaskBtn = e.target.closest('.macro-delete[data-macro-id]');
  if (delTaskBtn) {
    e.stopPropagation();
    if (confirm('Delete this repetitive task?')) sendMessage({ type: 'delete_repetitive_task', taskId: delTaskBtn.dataset.macroId });
  }
});

// The panel knows which window it belongs to; pass the active tab explicitly
// so the agent never acts on a tab in another window.
let activeTab = { tabId: null };
async function refreshActiveTab() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    activeTab = { tabId: tab?.id ?? null };
  } catch (e) { /* ignore */ }
}
function activeTabHint() {
  return activeTab.tabId != null ? { tabId: activeTab.tabId } : {};
}
chrome.tabs.onActivated.addListener(refreshActiveTab);
chrome.windows?.onFocusChanged?.addListener(refreshActiveTab);

// ---------------------------------------------------------------------------
// Welcome / Auth
// ---------------------------------------------------------------------------
els.btnGetStarted.addEventListener('click', () => {
  showScreen('auth');
  applyAuthProvider(els.authProvider.value);
});

function providerLabels(provider) {
  const custom = provider === 'custom';
  return {
    keyLabel: custom ? 'API KEY (OPTIONAL)' : 'API KEY',
    keyPlaceholder: custom ? 'Leave empty for Ollama / LM Studio' : (provider === 'gemini' ? 'AIza...' : provider === 'groq' ? 'gsk_...' : 'sk-...')
  };
}

function applyAuthProvider(provider) {
  const l = providerLabels(provider);
  els.authBaseUrlField.classList.toggle('hidden', provider !== 'custom');
  els.authKeyLabel.textContent = l.keyLabel;
  els.authApikey.placeholder = l.keyPlaceholder;
  els.authApikey.value = config.providerKeys?.[provider] || '';
  if (provider === 'custom' && config.customUrl) els.authBaseUrl.value = config.customUrl;
  allModels = [];
  els.authModelArea.innerHTML = `<div class="loading-spinner-sm"><span>${provider === 'custom' ? 'Enter the base URL to load models' : 'Enter your key to load models'}</span></div>`;
  maybeFetchAuthModels();
}

let lastAuthFetchKey = '';
function maybeFetchAuthModels() {
  const provider = els.authProvider.value;
  const key = els.authApikey.value.trim();
  const url = els.authBaseUrl.value.trim();
  if (provider === 'custom' ? !/^https?:\/\/.+/i.test(url) : key.length < 8) return;
  // Don't refetch for the same inputs: a blur-triggered 'change' would otherwise
  // replace the chips with a spinner mid-click and swallow the model selection.
  const fetchKey = `${provider}|${key}|${provider === 'custom' ? url : ''}`;
  if (fetchKey === lastAuthFetchKey && (allModels.length || modelsProvider !== provider)) return;
  lastAuthFetchKey = fetchKey;
  els.authModelArea.innerHTML = `<div class="loading-spinner-sm"><div class="spinner-sm"></div><span>Fetching models...</span></div>`;
  sendMessage({ type: 'fetch_models', provider, apiKey: key, customUrl: url });
}

els.authProvider.addEventListener('change', (e) => applyAuthProvider(e.target.value));
els.authToggleKey.addEventListener('click', () => {
  els.authApikey.type = els.authApikey.type === 'password' ? 'text' : 'password';
});
els.authApikey.addEventListener('change', maybeFetchAuthModels);
els.authBaseUrl.addEventListener('change', maybeFetchAuthModels);
els.authApikey.addEventListener('keydown', (e) => { if (e.key === 'Enter') maybeFetchAuthModels(); });
els.authBaseUrl.addEventListener('keydown', (e) => { if (e.key === 'Enter') maybeFetchAuthModels(); });
els.authModelInput.addEventListener('input', renderAuthModelChips);

function renderAuthModelChips() {
  if (!screens.auth.classList.contains('active')) return;
  if (!allModels.length) {
    if (modelsProvider === els.authProvider.value) {
      els.authModelArea.innerHTML = `<div class="loading-spinner-sm"><span>No models returned. Type a model id above.</span></div>`;
    }
    return;
  }
  const q = els.authModelInput.value.trim().toLowerCase();
  const filtered = q ? allModels.filter(m => `${m.id} ${m.name || ''}`.toLowerCase().includes(q)) : allModels;
  const shown = filtered.slice(0, 60);
  els.authModelArea.innerHTML = shown.map(m => `
    <button class="model-chip ${els.authModelInput.value === m.id ? 'selected' : ''}" data-model-id="${escapeAttr(m.id)}" title="${escapeAttr(m.name || m.id)}">${escapeHTML(m.id)}${m.vision ? ' <span class="chip-tag">👁</span>' : ''}</button>
  `).join('') + (filtered.length > shown.length
    ? `<span class="more-note">+${filtered.length - shown.length} more — keep typing to filter</span>`
    : (!filtered.length ? `<span class="more-note">No match — "${escapeHTML(q)}" will be used as a custom model id</span>` : ''));
  els.authModelArea.querySelectorAll('.model-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      els.authModelInput.value = chip.dataset.modelId;
      els.authModelArea.querySelectorAll('.model-chip').forEach(c => c.classList.toggle('selected', c === chip));
    });
  });
}

els.btnConnectAgent.addEventListener('click', () => {
  const provider = els.authProvider.value;
  const apiKey = els.authApikey.value.trim();
  const customUrl = els.authBaseUrl.value.trim();
  const model = els.authModelInput.value.trim();
  if (provider === 'custom') {
    if (!/^https?:\/\/.+/i.test(customUrl)) return showAuthError('Enter a base URL starting with http:// or https://');
  } else if (!apiKey) {
    return showAuthError('API key is required');
  } else if (apiKey.length < 8) {
    return showAuthError('That key looks too short');
  }
  if (!model) return showAuthError('Choose or type a model');
  hideAuthError();
  config = { ...config, provider, apiKey, model, ...(provider === 'custom' ? { customUrl } : {}) };
  sendMessage({ type: 'save_config', config: { provider, apiKey, model, ...(provider === 'custom' ? { customUrl } : {}) } });
  setHeaderModel(model);
  showScreen('chat');
});

function showAuthError(m) { els.authError.textContent = m; els.authError.classList.remove('hidden'); }
function hideAuthError() { els.authError.classList.add('hidden'); }

// ---------------------------------------------------------------------------
// Chat
// ---------------------------------------------------------------------------
els.btnNewChat.addEventListener('click', () => {
  if (isAgentRunning) { showToast('Stop the agent before starting a new chat.', 'warning'); return; }
  createNewChat();
});

els.btnExportChat.addEventListener('click', exportChatMarkdown);

function welcomeHTML() {
  return `
    <div class="chat-welcome" id="chat-welcome">
      <div class="aurora" aria-hidden="true"><span></span><span></span><span></span></div>
      <h1 class="greeting-title"><span id="greeting-text">${getGreeting()}</span><br><span class="accent-text">What's the play?</span></h1>
      <p class="greeting-sub">Ready to assist with any task on this page. You can also send guidance while it works.</p>
      <div class="example-commands">
        <button class="example-chip" data-cmd="Summarize this page in 5 bullet points">Summarize page</button>
        <button class="example-chip" data-cmd="Find the search box, search for 'AI news' and open the first result">Search for something</button>
        <button class="example-chip" data-cmd="Extract the main table on this page as Markdown and copy it to my clipboard">Extract a table</button>
        <button class="example-chip" data-cmd="Fill out the form on this page with realistic test data, but don't submit it">Fill a form</button>
      </div>
    </div>`;
}

function createNewChat() {
  // Reset state first so nothing is re-saved under the old id.
  currentChatId = generateId();
  currentChatTitle = null;
  currentChatCreatedAt = Date.now();
  conversationHistory = [];
  els.chatMessages.innerHTML = welcomeHTML();
  hidePlan();
  showScreen('chat');
}

els.btnSend.addEventListener('click', sendUserMessage);
els.chatInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    sendUserMessage();
  }
});
els.chatInput.addEventListener('input', autoResizeInput);

function autoResizeInput() {
  els.chatInput.style.height = 'auto';
  els.chatInput.style.height = Math.min(els.chatInput.scrollHeight, 120) + 'px';
}

function sendUserMessage() {
  const text = els.chatInput.value.trim();
  if (!text) return;
  if (!isConfigured(config)) {
    showToast('Finish setup first.', 'warning');
    showScreen('auth');
    applyAuthProvider(els.authProvider.value);
    return;
  }
  els.chatInput.value = '';
  autoResizeInput();
  $('#chat-welcome')?.remove();

  // While running: the message answers the agent's question, or steers it.
  if (isAgentRunning) {
    if (runKind !== 'agent') { showToast('A loop is running — press Stop first.', 'warning'); return; }
    if (pendingQuestion) {
      addMessage('user', text, 'Answer');
      conversationHistory.push({ role: 'user', content: `(Answer to "${pendingQuestion}") ${text}` });
      sendMessage({ type: 'user_answer', text });
      hideQuestion();
    } else {
      addMessage('user', text, 'Guidance');
      conversationHistory.push({ role: 'user', content: `(Guidance during the task) ${text}` });
      sendMessage({ type: 'user_interjection', text });
    }
    autoSaveChat();
    return;
  }

  if (!currentChatId) {
    currentChatId = generateId();
    currentChatCreatedAt = Date.now();
  }
  if (!currentChatTitle) currentChatTitle = text.length > 50 ? text.slice(0, 50) + '…' : text;

  // History is sent WITHOUT the new message (v1 sent it twice).
  const history = conversationHistory.slice(-12);
  addMessage('user', text);
  conversationHistory.push({ role: 'user', content: text });
  startRunLocally();
  sendMessage({ type: 'run_agent', message: text, history, ...activeTabHint() });
  autoSaveChat();
}

function startRunLocally() {
  setRunning(true, 'agent');
  showStatus('Starting...');
}

els.btnStopAgent.addEventListener('click', () => { sendMessage({ type: 'stop_agent' }); stopSpeaking(); });
els.btnPauseAgent.addEventListener('click', () => {
  sendMessage({ type: els.statusBar.classList.contains('paused') ? 'resume_agent' : 'pause_agent' });
});
els.btnCountdownCancel.addEventListener('click', () => sendMessage({ type: 'countdown_cancel' }));
els.btnCountdownGo.addEventListener('click', () => sendMessage({ type: 'countdown_go' }));

function setRunning(running, kind = null) {
  isAgentRunning = running;
  runKind = running ? (kind || runKind || 'agent') : null;
  showStatusBar(running);
  els.btnNewChat.disabled = running;
  updateInputMode();
  if (!running) {
    pendingQuestion = null;
    els.chatInput.focus();
  }
}

function updateInputMode() {
  if (pendingQuestion) {
    els.chatInput.placeholder = 'Type your answer for the agent…';
    els.inputHint.textContent = 'The agent is waiting for your answer';
  } else if (isAgentRunning && runKind === 'agent') {
    els.chatInput.placeholder = 'Send guidance to the running agent…';
    els.inputHint.textContent = 'The agent will read your message at its next step';
  } else if (isAgentRunning) {
    els.chatInput.placeholder = 'A loop is running…';
    els.inputHint.textContent = 'Press Stop to cancel the loop';
  } else {
    els.chatInput.placeholder = 'Message Onyx...';
    els.inputHint.textContent = 'Enter to send · Shift+Enter for a new line';
  }
}

// ---------------------------------------------------------------------------
// Agent messages
// ---------------------------------------------------------------------------
const ACTION_ICONS = {
  click: '🖱️', click_coordinate: '🎯', type: '⌨️', scroll: '📜', navigate: '🔗', go_back: '⬅️', go_forward: '➡️',
  reload: '🔄', select: '📋', read: '👁️', read_page: '📖', find: '🔎', look: '📸', annotate: '✏️', clear_annotations: '🧽', hover: '👆', wait: '⏳', wait_for: '⏳',
  press_keys: '🎹', drag_and_drop: '↕️', open_tab: '📂', switch_tab: '🔀', close_tab: '❌', list_tabs: '🗂️',
  copy_to_clipboard: '📋', request_permission: '🛡️', ask_user: '❓', save_macro: '⚡', search_memory: '🧠',
  remember: '📝', execute_loop: '🔁', configure_repetitive_task: '🔁', done: '✅'
};

function actionBadge(act) {
  const icon = ACTION_ICONS[act.action] || '⚡';
  let p = '';
  const params = act.params || {};
  if (params.id != null) p += `#${params.id}`;
  if (params.text && act.action === 'type') p += ` "${truncate(params.text, 24)}"`;
  else if (params.text) p += ` "${truncate(params.text, 24)}"`;
  if (params.url) p += ` ${truncate(params.url, 32)}`;
  if (params.direction) p += ` ${params.direction}`;
  if (params.keys) p += ` ${[].concat(params.keys).join('+')}`;
  if (params.value) p += ` "${truncate(String(params.value), 20)}"`;
  if (params.query) p += ` "${truncate(params.query, 24)}"`;
  return `<div class="action-badge">${icon} ${escapeHTML(act.action)}${p ? ' ' + escapeHTML(p) : ''}</div>`;
}

function handleAgentMessage(msg) {
  // A bare final step (done, no thought/summary) would be an empty bubble: the
  // answer itself is rendered by handleAgentDone.
  if (msg.action === 'done' && !msg.isBatch && !msg.thought && !msg.summary) return;
  const container = document.createElement('div');
  container.className = 'message agent' + (msg.isError ? ' soft-error' : '');
  let html = '';
  if (msg.thought) {
    const thoughtId = `thought-${++msgCounter}-${Math.random().toString(36).slice(2, 6)}`;
    html += `<button class="thought-toggle" data-thought-id="${thoughtId}">
      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M9 18l6-6-6-6"/></svg>
      💭 Reasoning
    </button>`;
    html += `<div class="thought-content" id="${thoughtId}">${escapeHTML(msg.thought)}</div>`;
  }
  html += `<div class="message-bubble">`;
  if (msg.step) html += `<span class="step-badge">${msg.step}</span>`;
  if (msg.early) html += `<span class="early-badge" title="Started while the model was still replying">⚡ early</span>`;
  if (msg.actions && msg.isBatch) {
    html += `<span class="batch-badge">⚡ ${msg.actions.length} actions</span> ${escapeHTML(msg.summary || '')}`;
    html += `<div class="batch-actions-list">${msg.actions.map(actionBadge).join('')}</div>`;
  } else {
    html += escapeHTML(msg.summary || (msg.action === 'done' ? 'Finishing up' : ''));
    if (msg.action && msg.action !== 'done') html += actionBadge(msg);
  }
  html += `</div><span class="message-time">${formatTime()}</span>`;
  container.innerHTML = html;
  els.chatMessages.appendChild(container);
  scrollToBottom();
}

function handleAgentDone(msg) {
  setRunning(false);
  hideLoopProgress();
  const summary = msg.summary || 'Task completed!';
  const container = document.createElement('div');
  container.className = 'message done';
  let statsLine = '';
  if (msg.stats) {
    const s = msg.stats;
    const parts = [`${s.steps} step${s.steps === 1 ? '' : 's'}`, `${s.actions} action${s.actions === 1 ? '' : 's'}`];
    if (s.tokens) parts.push(`${formatTokens(s.tokens)} tokens`);
    if (s.durationMs) parts.push(`${(s.durationMs / 1000).toFixed(1)}s`);
    if (s.earlyStarts) parts.push(`⚡ ${s.earlyStarts} early start${s.earlyStarts === 1 ? '' : 's'}`);
    if (s.turnsSaved) parts.push(`✓ ${s.turnsSaved} model call${s.turnsSaved === 1 ? '' : 's'} saved`);
    statsLine = `<div class="done-stats">${escapeHTML(parts.join(' · '))}</div>`;
  }
  container.innerHTML = `
    <div class="message-bubble"><div class="markdown">${renderMarkdown(summary)}</div>${statsLine}
      <button class="copy-answer" title="Copy answer" data-copy="${escapeAttr(summary)}">Copy</button>
    </div>
    <span class="message-time">${formatTime()}</span>`;
  els.chatMessages.appendChild(container);
  container.querySelector('.copy-answer').addEventListener('click', async (e) => {
    const ok = await writeClipboard(e.currentTarget.dataset.copy);
    showToast(ok ? 'Copied' : 'Copy failed', ok ? 'success' : 'error');
  });
  conversationHistory.push({ role: 'assistant', content: summary });
  scrollToBottom();
  if (config.speakReplies) speak(summary);
}

function handleAgentStopped(msg) {
  setRunning(false);
  hideLoopProgress();
  hidePermissionModal();
  hideQuestion();
  addMessage('agent', `⏹️ ${msg.message || 'Agent stopped.'}`);
  conversationHistory.push({ role: 'assistant', content: '(The user stopped this task before it finished.)' });
}

function handleAgentError(msg) {
  setRunning(false);
  hideLoopProgress();
  hidePermissionModal();
  hideQuestion();
  const container = document.createElement('div');
  container.className = 'message error';
  container.innerHTML = `<div class="message-bubble">⚠️ ${escapeHTML(msg.error)}</div><span class="message-time">${formatTime()}</span>`;
  els.chatMessages.appendChild(container);
  if (conversationHistory.length && conversationHistory[conversationHistory.length - 1].role === 'user') {
    conversationHistory.push({ role: 'assistant', content: `(The task failed: ${truncate(msg.error || '', 200)})` });
  }
  scrollToBottom();
}

function addMessage(role, text, tag = '') {
  const container = document.createElement('div');
  container.className = `message ${role}`;
  container.innerHTML = `<div class="message-bubble">${tag ? `<span class="msg-tag">${escapeHTML(tag)}</span> ` : ''}${escapeHTML(text)}</div><span class="message-time">${formatTime()}</span>`;
  els.chatMessages.appendChild(container);
  scrollToBottom();
}

function showStatus(text, state) {
  if (els.statusText.textContent !== text) {
    els.statusText.textContent = text;
    // restart the slide-in animation
    els.statusText.classList.remove('swap');
    void els.statusText.offsetWidth;
    els.statusText.classList.add('swap');
  }
  if (state && !els.statusBar.classList.contains('paused')) els.statusBar.dataset.state = state;
  showStatusBar(true);
}

function showStatusBar(visible) {
  els.statusBar.classList.toggle('hidden', !visible);
}

function setHeaderModel(model) {
  if (els.headerModelName && model) {
    els.headerModelName.textContent = model;
    els.headerModelName.title = `${config.provider || ''} · ${model}`;
    els.headerModelName.style.display = '';
  }
}

function scrollToBottom() {
  requestAnimationFrame(() => { els.chatMessages.scrollTop = els.chatMessages.scrollHeight; });
}

// ---------------------------------------------------------------------------
// Plan, questions, permission
// ---------------------------------------------------------------------------
function renderPlan(plan) {
  if (!Array.isArray(plan) || !plan.length) return;
  els.planList.innerHTML = plan.map(s => `<li>${escapeHTML(s)}</li>`).join('');
  els.planCard.classList.remove('hidden');
}

function hidePlan() {
  els.planCard.classList.add('hidden');
  els.planList.innerHTML = '';
}

els.planToggle.addEventListener('click', () => {
  const collapsed = els.planCard.classList.toggle('collapsed');
  els.planToggle.setAttribute('aria-expanded', String(!collapsed));
});

function showQuestion(question, addBubble) {
  pendingQuestion = question;
  els.questionText.textContent = question;
  els.questionBanner.classList.remove('hidden');
  if (addBubble) {
    const container = document.createElement('div');
    container.className = 'message agent question';
    container.innerHTML = `<div class="message-bubble">❓ ${escapeHTML(question)}</div><span class="message-time">${formatTime()}</span>`;
    els.chatMessages.appendChild(container);
    scrollToBottom();
    autoSaveChat();
  }
  updateInputMode();
  els.chatInput.focus();
}

function hideQuestion() {
  pendingQuestion = null;
  els.questionBanner.classList.add('hidden');
  updateInputMode();
}

function showPermissionModal(reason, plannedAction, actions) {
  els.permissionReason.textContent = reason || 'The agent requires your approval to proceed.';
  els.permissionPlanned.textContent = plannedAction ? `Action: ${plannedAction}` : '';
  els.permissionPlanned.classList.toggle('hidden', !plannedAction);
  if (Array.isArray(actions) && actions.length) {
    els.permissionList.innerHTML = actions.map(a => `<li>${escapeHTML(a)}</li>`).join('');
    els.permissionList.classList.remove('hidden');
  } else {
    els.permissionList.classList.add('hidden');
  }
  els.permissionModal.classList.remove('hidden');
  els.btnPermissionApprove.focus();
}

function hidePermissionModal() {
  els.permissionModal.classList.add('hidden');
}

els.btnPermissionApprove.addEventListener('click', () => {
  hidePermissionModal();
  sendMessage({ type: 'permission_response', approved: true });
});
els.btnPermissionReject.addEventListener('click', () => {
  hidePermissionModal();
  sendMessage({ type: 'permission_response', approved: false });
});
els.btnPermissionApproveAll.addEventListener('click', () => {
  hidePermissionModal();
  sendMessage({ type: 'permission_response', approved: true, approveAll: true });
  showToast('All remaining steps of this task are approved.', 'info');
});

// ---------------------------------------------------------------------------
// Loop progress
// ---------------------------------------------------------------------------
function handleLoopProgress(msg) {
  if (!isAgentRunning) setRunning(true, 'loop');
  els.loopProgressCard.classList.remove('hidden');
  els.loopProgressName.textContent = msg.taskName || 'Running Loop Task...';
  els.loopProgressCounter.textContent = `Loop ${msg.loop}/${msg.totalLoops}`;
  els.loopProgressStepDesc.textContent = `Step ${msg.step}/${msg.totalSteps}: ${msg.description || ''}`;
  const total = (msg.totalLoops || 1) * (msg.totalSteps || 1);
  const current = ((msg.loop || 1) - 1) * (msg.totalSteps || 1) + (msg.step || 1);
  els.loopProgressFill.style.width = `${Math.min(100, Math.round((current / total) * 100))}%`;
  showStatus(`🔁 Loop ${msg.loop}/${msg.totalLoops} [${msg.step}/${msg.totalSteps}]: ${msg.description || ''}`);
}

function hideLoopProgress() {
  els.loopProgressCard.classList.add('hidden');
  els.loopProgressFill.style.width = '0%';
}

els.btnStopLoopCard.addEventListener('click', () => sendMessage({ type: 'stop_agent' }));

// ---------------------------------------------------------------------------
// Chat persistence & export
// ---------------------------------------------------------------------------
function autoSaveChat() {
  if (!config.chatHistoryEnabled || !currentChatId || conversationHistory.length === 0) return;
  sendMessage({
    type: 'save_chat',
    chat: {
      id: currentChatId,
      title: currentChatTitle || 'Untitled Chat',
      messages: conversationHistory.slice(),
      messagesHtml: els.chatMessages.innerHTML,
      createdAt: currentChatCreatedAt || Date.now()
    }
  });
}

function loadChat(chat) {
  if (isAgentRunning) { showToast('Wait for the agent to finish first.', 'warning'); return; }
  currentChatId = chat.id;
  currentChatTitle = chat.title;
  currentChatCreatedAt = chat.createdAt || Date.now();
  conversationHistory = Array.isArray(chat.messages) ? chat.messages.slice() : [];
  // messagesHtml comes from storage: sanitize before injecting (stored-XSS sink).
  els.chatMessages.innerHTML = sanitizeChatHTML(chat.messagesHtml) || welcomeHTML();
  els.chatMessages.querySelectorAll('.copy-answer').forEach(b => b.addEventListener('click', async (e) => {
    const ok = await writeClipboard(e.currentTarget.dataset.copy || '');
    showToast(ok ? 'Copied' : 'Copy failed', ok ? 'success' : 'error');
  }));
  hidePlan();
  showScreen('chat');
  scrollToBottom();
}

function deleteChatById(chatId) {
  if (!confirm('Delete this conversation?')) return;
  sendMessage({ type: 'delete_chat', chatId });
  if (chatId === currentChatId && !isAgentRunning) createNewChat();
}

function exportChatMarkdown() {
  if (!conversationHistory.length) { showToast('Nothing to export yet.', 'info'); return; }
  const lines = [`# ${currentChatTitle || 'Onyx chat'}`, '', `_Exported ${new Date().toLocaleString()} · model: ${config.model || 'unknown'}_`, ''];
  for (const m of conversationHistory) {
    lines.push(m.role === 'user' ? `**You:** ${m.content}` : `**Onyx:**\n\n${m.content}`, '');
  }
  download(`onyx-chat-${new Date().toISOString().slice(0, 10)}.md`, lines.join('\n'), 'text/markdown');
}

function download(filename, content, mime) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  els.downloadAnchor.href = url;
  els.downloadAnchor.download = filename;
  els.downloadAnchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// ---------------------------------------------------------------------------
// Repetitive tasks
// ---------------------------------------------------------------------------
function renderMacrosList(tasks) {
  currentLoadedTasks = tasks || [];
  if (!currentLoadedTasks.length) {
    els.macrosList.innerHTML = `
      <div class="macros-empty">
        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="var(--text-tertiary)" stroke-width="1"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>
        <p>No repetitive tasks saved yet</p>
        <small>Create one above, or ask Onyx to "save this as a macro" after a task.</small>
      </div>`;
    return;
  }
  els.macrosList.innerHTML = currentLoadedTasks.map(t => {
    const loopCount = t.loopCount || 1;
    const stepsCount = Array.isArray(t.steps) ? t.steps.length : 0;
    return `
      <div class="macro-item" data-task-id="${escapeAttr(t.id)}">
        <div class="macro-item-content">
          <div class="macro-item-name-row">
            <span class="macro-item-name">${escapeHTML(t.name)}</span>
            <span class="macro-loop-badge">🔁 ${loopCount} loop${loopCount > 1 ? 's' : ''}</span>
          </div>
          <div class="macro-item-desc">${escapeHTML(t.description || '')}</div>
          <div class="macro-item-meta">
            <span>${stepsCount} steps</span> •
            <span>⏱️ ${t.delayBetweenStepsMs ?? 600}ms</span> •
            <span>${new Date(t.createdAt || Date.now()).toLocaleDateString()}</span>
          </div>
        </div>
        <div class="macro-item-actions">
          <button class="macro-play" data-macro-id="${escapeAttr(t.id)}" title="Run on the current tab">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg>
          </button>
          <button class="macro-edit" data-macro-id="${escapeAttr(t.id)}" title="Edit JSON">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
          </button>
          <button class="macro-delete" data-macro-id="${escapeAttr(t.id)}" title="Delete">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg>
          </button>
        </div>
      </div>`;
  }).join('');
}

function openTaskEditorModal(task = null) {
  editingTaskId = task ? task.id : null;
  els.modalTaskTitle.textContent = task ? 'Edit Repetitive Task' : 'New Repetitive Task';
  els.taskInputName.value = task?.name || '';
  els.taskInputLoops.value = task?.loopCount || 5;
  els.taskInputStepDelay.value = task?.delayBetweenStepsMs ?? 600;
  els.taskInputLoopDelay.value = task?.delayBetweenLoopsMs ?? 1200;
  els.taskInputStopOnError.checked = task?.stopOnError === true;
  els.taskInputJson.value = JSON.stringify(task?.steps || [
    { action: 'click', text: 'Rate 10/10', description: 'Rate the episode' },
    { action: 'click', text: 'Next episode', description: 'Go to the next episode' }
  ], null, 2);
  els.modalJsonTask.classList.remove('hidden');
  els.taskInputName.focus();
}

function closeTaskEditorModal() {
  els.modalJsonTask.classList.add('hidden');
  editingTaskId = null;
}

function getTaskFormData() {
  let steps;
  try {
    steps = JSON.parse((els.taskInputJson.value || '[]').trim());
    if (!Array.isArray(steps)) throw new Error('Steps must be a JSON array of step objects');
    if (!steps.length) throw new Error('Add at least one step');
    steps.forEach((s, i) => {
      if (!s || typeof s !== 'object' || Array.isArray(s)) throw new Error(`Step ${i + 1} must be an object`);
    });
  } catch (e) {
    showToast(`Invalid steps JSON: ${e.message}`, 'error');
    return null;
  }
  const num = (el, min, max, d) => {
    const n = parseInt(el.value, 10);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d;
  };
  return {
    id: editingTaskId || ('task_' + Date.now()),
    name: els.taskInputName.value.trim() || 'Repetitive Loop Task',
    loopCount: num(els.taskInputLoops, 1, 10000, 1),
    delayBetweenStepsMs: num(els.taskInputStepDelay, 0, 600000, 600),
    delayBetweenLoopsMs: num(els.taskInputLoopDelay, 0, 600000, 1200),
    stopOnError: els.taskInputStopOnError.checked,
    steps
  };
}

els.btnNewJsonTask.addEventListener('click', () => openTaskEditorModal(null));
els.btnCloseTaskModal.addEventListener('click', closeTaskEditorModal);
els.btnCancelTask.addEventListener('click', closeTaskEditorModal);
els.modalJsonTask.addEventListener('click', (e) => { if (e.target === els.modalJsonTask) closeTaskEditorModal(); });

els.btnFormatTaskJson.addEventListener('click', () => {
  try {
    els.taskInputJson.value = JSON.stringify(JSON.parse((els.taskInputJson.value || '[]').trim()), null, 2);
    showToast('JSON beautified!', 'success');
  } catch (e) {
    showToast(`Invalid JSON: ${e.message}`, 'error');
  }
});

els.btnSaveTaskModal.addEventListener('click', () => {
  const task = getTaskFormData();
  if (!task) return;
  sendMessage({ type: 'save_repetitive_task', task });
  closeTaskEditorModal();
});

els.btnRunTaskModal.addEventListener('click', () => {
  const task = getTaskFormData();
  if (!task) return;
  if (isAgentRunning) { showToast('Something is already running.', 'warning'); return; }
  sendMessage({ type: 'save_repetitive_task', task });
  startRunLocally();
  sendMessage({ type: 'run_loop_task', task, ...activeTabHint() });
  closeTaskEditorModal();
  showScreen('chat');
});

els.btnExportTasks.addEventListener('click', () => {
  if (!currentLoadedTasks.length) { showToast('No tasks to export.', 'info'); return; }
  download(`onyx-tasks-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(currentLoadedTasks, null, 2), 'application/json');
});

els.btnImportTasks.addEventListener('click', () => els.tasksFileInput.click());
els.tasksFileInput.addEventListener('change', async () => {
  const file = els.tasksFileInput.files?.[0];
  els.tasksFileInput.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    sendMessage({ type: 'import_tasks', tasks: Array.isArray(data) ? data : [data] });
  } catch (e) {
    showToast(`Could not read file: ${e.message}`, 'error');
  }
});

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------
els.historySearch.addEventListener('input', renderHistoryList);

function renderHistoryList() {
  const q = els.historySearch.value.trim().toLowerCase();
  const chats = q
    ? lastLoadedChats.filter(c => `${c.title || ''} ${(c.messages || []).map(m => m.content).join(' ')}`.toLowerCase().includes(q))
    : lastLoadedChats;
  if (!chats.length) {
    els.historyList.innerHTML = `
      <div class="history-empty">
        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="var(--text-tertiary)" stroke-width="1"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>
        <p>${q ? 'No matching conversations' : 'No conversations yet'}</p>
        <small>${q ? 'Try another search.' : 'Start chatting with Onyx to see your history here.'}</small>
      </div>`;
    return;
  }
  let html = '';
  for (const [label, items] of Object.entries(groupChatsByDate(chats))) {
    html += `<div class="history-date-group">${label}</div>`;
    for (const chat of items) {
      const time = new Date(chat.updatedAt || chat.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const n = (chat.messages || []).length;
      html += `
        <div class="history-item${chat.id === currentChatId ? ' current' : ''}">
          <div class="history-item-content" data-chat-id="${escapeAttr(chat.id)}">
            <div class="history-item-title">${escapeHTML(chat.title || 'Untitled')}</div>
            <div class="history-item-meta">${n} message${n === 1 ? '' : 's'} • ${time}</div>
          </div>
          <button class="history-item-delete" data-delete-id="${escapeAttr(chat.id)}" title="Delete" aria-label="Delete conversation">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2m3 0v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6h14"/></svg>
          </button>
        </div>`;
    }
  }
  els.historyList.innerHTML = html;
}

function groupChatsByDate(chats) {
  const groups = {};
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yesterday = today - 86400000;
  const weekAgo = today - 7 * 86400000;
  for (const chat of chats) {
    const t = chat.updatedAt || chat.createdAt || 0;
    const label = t >= today ? 'Today' : t >= yesterday ? 'Yesterday' : t >= weekAgo ? 'This Week' : 'Older';
    (groups[label] = groups[label] || []).push(chat);
  }
  return groups;
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
function applySettingsProvider(provider, { keepValues = false } = {}) {
  const custom = provider === 'custom';
  $$('.setting-baseurl-row').forEach(el => el.classList.toggle('hidden', !custom));
  els.settingApikeyLabel.textContent = custom ? 'API Key (optional)' : 'API Key';
  els.settingApikey.placeholder = providerLabels(provider).keyPlaceholder;
  if (!keepValues) {
    els.settingApikey.value = config.providerKeys?.[provider] || (provider === config.provider ? config.apiKey || '' : '');
    els.settingBaseUrl.value = config.customUrl || '';
    els.settingModel.value = provider === config.provider ? (config.model || '') : '';
    allModels = [];
    updateSettingsModelList();
  }
}

function openSettingsScreen() {
  const provider = config.provider || 'groq';
  els.settingProvider.value = provider;
  applySettingsProvider(provider);
  els.settingVision.value = config.visionMode || 'auto';
  els.settingMaxSteps.value = config.maxSteps || 30;
  els.settingBatch.checked = config.batchEnabled !== false;
  els.settingNativeInput.checked = config.nativeInput === true;
  els.settingVisualEffects.checked = config.visualEffects !== false;
  els.settingNotifications.checked = config.notifications !== false;
  els.settingMemory.checked = config.memoryEnabled !== false;
  setSegmented(els.settingThinking, config.thinking || 'off');
  setSegmented(els.settingActionSpeed, config.actionSpeed || 'balanced');
  els.settingStreaming.checked = config.streaming !== false;
  els.settingCommandBar.checked = config.commandBar !== false;
  els.settingSmartPick.checked = config.smartPick !== false;
  els.settingCountdown.checked = config.countdownReview !== false;
  els.settingSpeak.checked = config.speakReplies === true;
  els.settingVoiceLang.value = localStorage.getItem('onyxVoiceLang') || '';
  els.settingVoiceEngine.value = voiceEngineSetting();
  els.settingChatHistory.checked = config.chatHistoryEnabled !== false;
  els.settingRetention.value = String(config.historyRetentionDays ?? 5);
  const safety = $(`input[name="safety"][value="${config.safetyLevel || 'relaxed'}"]`);
  if (safety) safety.checked = true;
  fetchSettingsModels(true);
}

function fetchSettingsModels(silent) {
  const provider = els.settingProvider.value;
  const apiKey = els.settingApikey.value.trim();
  const customUrl = els.settingBaseUrl.value.trim();
  if (provider === 'custom' ? !/^https?:\/\/.+/i.test(customUrl) : !apiKey) {
    if (!silent) showToast(provider === 'custom' ? 'Enter a base URL first' : 'Enter an API key first', 'warning');
    return;
  }
  els.settingModelCount.textContent = 'Loading models…';
  sendMessage({ type: 'fetch_models', provider, apiKey, customUrl });
}

els.settingProvider.addEventListener('change', (e) => {
  applySettingsProvider(e.target.value);
  fetchSettingsModels(true);
});
els.settingApikeyToggle.addEventListener('click', () => {
  els.settingApikey.type = els.settingApikey.type === 'password' ? 'text' : 'password';
});
els.settingApikey.addEventListener('change', () => fetchSettingsModels(true));
els.settingBaseUrl.addEventListener('change', () => fetchSettingsModels(true));
els.btnRefreshModels.addEventListener('click', () => fetchSettingsModels(false));

function updateSettingsModelList() {
  els.settingModelList.innerHTML = '';
  for (const m of allModels) {
    const opt = document.createElement('option');
    opt.value = m.id;
    if (m.name && m.name !== m.id) opt.label = m.name;
    els.settingModelList.appendChild(opt);
  }
  els.settingModelCount.textContent = allModels.length ? `${allModels.length} available — type to search` : 'Type a model id';
}

els.btnTestConnection.addEventListener('click', () => {
  const provider = els.settingProvider.value;
  const model = els.settingModel.value.trim();
  if (!model) { showToast('Choose a model first', 'warning'); return; }
  els.btnTestConnection.disabled = true;
  showToast('Testing…', 'info');
  sendMessage({ type: 'test_api', provider, apiKey: els.settingApikey.value.trim(), customUrl: els.settingBaseUrl.value.trim(), model });
  setTimeout(() => { els.btnTestConnection.disabled = false; }, 30000);
});

els.btnSaveSettings.addEventListener('click', () => {
  const provider = els.settingProvider.value;
  const apiKey = els.settingApikey.value.trim();
  const customUrl = els.settingBaseUrl.value.trim();
  const model = els.settingModel.value.trim();
  if (provider === 'custom') {
    if (!/^https?:\/\/.+/i.test(customUrl)) { showToast('Base URL must start with http:// or https://', 'error'); return; }
  } else if (!apiKey) {
    showToast('API key is required', 'error');
    return;
  }
  if (!model) { showToast('Choose or type a model', 'error'); return; }
  const update = {
    provider, apiKey, model,
    customUrl: provider === 'custom' ? customUrl : config.customUrl,
    safetyLevel: $('input[name="safety"]:checked')?.value || 'relaxed',
    maxSteps: Math.max(5, Math.min(100, parseInt(els.settingMaxSteps.value, 10) || 30)),
    visionMode: els.settingVision.value,
    batchEnabled: els.settingBatch.checked,
    nativeInput: els.settingNativeInput.checked,
    visualEffects: els.settingVisualEffects.checked,
    notifications: els.settingNotifications.checked,
    memoryEnabled: els.settingMemory.checked,
    thinking: getSegmented(els.settingThinking) || 'off',
    actionSpeed: getSegmented(els.settingActionSpeed) || 'balanced',
    streaming: els.settingStreaming.checked,
    commandBar: els.settingCommandBar.checked,
    smartPick: els.settingSmartPick.checked,
    countdownReview: els.settingCountdown.checked,
    speakReplies: els.settingSpeak.checked,
    chatHistoryEnabled: els.settingChatHistory.checked,
    historyRetentionDays: parseInt(els.settingRetention.value, 10)
  };
  localStorage.setItem('onyxVoiceLang', els.settingVoiceLang.value || '');
  if (els.settingVoiceEngine.value !== voiceEngineSetting()) {
    localStorage.setItem('onyxVoiceEngine', els.settingVoiceEngine.value);
    localStorage.removeItem('onyxVoiceAutoFallback'); // re-detect in Auto
  }
  config = { ...config, ...update, providerKeys: { ...(config.providerKeys || {}), [provider]: apiKey } };
  sendMessage({ type: 'save_config', config: update });
  setHeaderModel(model);
  showToast('Settings saved!', 'success');
  showScreen('chat');
});

els.btnClearMemory.addEventListener('click', () => {
  if (confirm('Clear agent memory? Remembered pages, notes and task results will be deleted (chat history is kept).')) {
    sendMessage({ type: 'clear_memory' });
  }
});

els.btnResetExtension.addEventListener('click', () => {
  if (confirm('Reset everything? This deletes your API keys, settings, chats, saved tasks and memory.')) {
    sendMessage({ type: 'reset_all' });
  }
});

function resetLocalState() {
  config = {
    provider: null, apiKey: null, model: null, customUrl: null, providerKeys: {},
    safetyLevel: 'relaxed', maxSteps: 30, chatHistoryEnabled: true, historyRetentionDays: 5,
    batchEnabled: true, visionMode: 'auto', nativeInput: false, visualEffects: true, notifications: true, memoryEnabled: true,
    thinking: 'off', actionSpeed: 'balanced', streaming: true, countdownReview: true, commandBar: true, speakReplies: false, smartPick: true
  };
  conversationHistory = [];
  allModels = [];
  currentChatId = generateId();
  currentChatTitle = null;
  currentChatCreatedAt = Date.now();
  lastLoadedChats = [];
  currentLoadedTasks = [];
  els.chatMessages.innerHTML = welcomeHTML();
  els.authApikey.value = '';
  els.authBaseUrl.value = '';
  els.authModelInput.value = '';
  els.headerModelName.style.display = 'none';
  hidePlan();
  showScreen('welcome');
  showToast('Everything was reset.', 'info');
}

// ---------------------------------------------------------------------------
// Context-menu hand-off ("Ask Onyx about ...")
// ---------------------------------------------------------------------------
async function consumePendingPrompt() {
  try {
    const { pendingPrompt } = await chrome.storage.session.get('pendingPrompt');
    if (!pendingPrompt || Date.now() - (pendingPrompt.at || 0) > 120000) return;
    await chrome.storage.session.remove('pendingPrompt');
    if (!isConfigured(config)) return;
    showScreen('chat');
    if (pendingPrompt.autoSend && !isAgentRunning) {
      els.chatInput.value = pendingPrompt.text;
      sendUserMessage();
    } else {
      els.chatInput.value = pendingPrompt.text;
      autoResizeInput();
      els.chatInput.focus();
      els.chatInput.setSelectionRange(els.chatInput.value.length, els.chatInput.value.length);
    }
  } catch (e) { /* storage.session unavailable */ }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && changes.pendingPrompt?.newValue && configLoaded) consumePendingPrompt();
});

document.addEventListener('visibilitychange', () => {
  postRaw({ type: 'panel_visibility', visible: document.visibilityState === 'visible' });
});

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------
function showToast(message, type = 'info') {
  $('.toast')?.remove();
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.setAttribute('role', 'status');
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => {
    toast.style.animation = 'fadeInUp 0.3s ease-out reverse';
    setTimeout(() => toast.remove(), 300);
  }, type === 'error' ? 4500 : 2600);
}

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------
function escapeHTML(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Minimal, safe Markdown renderer for agent answers. Input is escaped first;
// only a small set of constructs is turned back into markup.
function renderMarkdown(src) {
  const text = String(src ?? '');
  const codeBlocks = [];
  let s = text.replace(/```[\w-]*\n?([\s\S]*?)```/g, (m, code) => {
    codeBlocks.push(`<pre><code>${escapeHTML(code.replace(/\n$/, ''))}</code></pre>`);
    return `\u0000CODE${codeBlocks.length - 1}\u0000`;
  });
  s = escapeHTML(s);
  const inline = (t) => t
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (m, label, url) => `<a href="${url.replace(/"/g, '&quot;')}" target="_blank" rel="noopener noreferrer">${label}</a>`);

  const lines = s.split('\n');
  const out = [];
  let list = null; // 'ul' | 'ol'
  let table = null;
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  const closeTable = () => {
    if (!table) return;
    const isSeparator = (r) => /^\|?[\s:|-]+\|?$/.test(r);
    const [head, ...rest] = table;
    const rows = rest.filter(r => !isSeparator(r));
    const cells = (r) => r.replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => inline(c.trim()));
    let html = '<table>';
    html += '<thead><tr>' + cells(head).map(c => `<th>${c}</th>`).join('') + '</tr></thead>';
    html += '<tbody>' + rows.map(r => '<tr>' + cells(r).map(c => `<td>${c}</td>`).join('') + '</tr>').join('') + '</tbody></table>';
    out.push(html);
    table = null;
  };
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (/^\s*\|.*\|\s*$/.test(line)) {
      closeList();
      (table = table || []).push(line.trim());
      continue;
    }
    closeTable();
    let m;
    if ((m = line.match(/^\s*[-*•]\s+(.*)$/))) {
      if (list !== 'ul') { closeList(); out.push('<ul>'); list = 'ul'; }
      out.push(`<li>${inline(m[1])}</li>`);
    } else if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) {
      if (list !== 'ol') { closeList(); out.push('<ol>'); list = 'ol'; }
      out.push(`<li>${inline(m[1])}</li>`);
    } else if ((m = line.match(/^(#{1,4})\s+(.*)$/))) {
      closeList();
      out.push(`<h${m[1].length + 2}>${inline(m[2])}</h${m[1].length + 2}>`);
    } else if (!line.trim()) {
      closeList();
      out.push('');
    } else {
      closeList();
      out.push(`<p>${inline(line)}</p>`);
    }
  }
  closeList();
  closeTable();
  return out.join('\n').replace(/\u0000CODE(\d+)\u0000/g, (m, i) => codeBlocks[Number(i)]);
}

// Sanitize persisted chat HTML before injecting it back (stored-XSS sink:
// the panel shares an origin with the API keys).
function sanitizeChatHTML(html) {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, iframe, object, embed, link, meta, base, form, input, textarea, svg foreignObject').forEach(el => el.remove());
  doc.querySelectorAll('*').forEach(el => {
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      const val = (attr.value || '').trim().toLowerCase();
      if (name.startsWith('on') || name === 'srcdoc' || name === 'formaction') el.removeAttribute(attr.name);
      else if (['href', 'src', 'action', 'xlink:href'].includes(name) && !/^(https?:|#)/.test(val)) el.removeAttribute(attr.name);
    }
  });
  return doc.body ? doc.body.innerHTML : '';
}

async function writeClipboard(text) {
  try {
    await navigator.clipboard.writeText(String(text ?? ''));
    return true;
  } catch (e) {
    const ta = document.createElement('textarea');
    ta.value = String(text ?? '');
    ta.style.cssText = 'position:fixed;left:-9999px;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

function truncate(text, max) {
  const s = String(text ?? '');
  return s.length > max ? s.slice(0, max) + '…' : s;
}

function formatTokens(n) {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

function formatTime() {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function generateId() {
  return 'chat_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
}

function getGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning,';
  if (hour < 17) return 'Good afternoon,';
  return 'Good evening,';
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// v3: pause, countdown, segmented controls
// ---------------------------------------------------------------------------
function setPausedUI(paused, reason) {
  els.statusBar.classList.toggle('paused', !!paused);
  if (paused) {
    els.statusBar.dataset.state = 'paused';
    els.statusText.textContent = reason === 'takeover' ? 'You took over — Onyx resumes when you stop' : 'Paused — press ▶ to resume';
  } else if (els.statusBar.dataset.state === 'paused') {
    els.statusBar.dataset.state = 'working';
  }
  els.btnPauseAgent.title = paused ? 'Resume' : 'Pause (or just use the page — Onyx yields to you)';
  els.btnPauseAgent.setAttribute('aria-label', paused ? 'Resume agent' : 'Pause agent');
}

let countdownTimer = null;
function showCountdown(description, ms) {
  clearInterval(countdownTimer);
  els.countdownText.textContent = description || 'About to act';
  els.countdownBanner.classList.remove('hidden', 'leaving');
  const end = Date.now() + ms;
  els.countdownBar.style.transition = 'none';
  els.countdownBar.style.transform = 'scaleX(1)';
  requestAnimationFrame(() => requestAnimationFrame(() => {
    els.countdownBar.style.transition = `transform ${ms}ms linear`;
    els.countdownBar.style.transform = 'scaleX(0)';
  }));
  const tick = () => {
    const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
    if (els.countdownNum.textContent !== String(left)) {
      els.countdownNum.textContent = String(left);
      els.countdownNum.classList.remove('tick');
      void els.countdownNum.offsetWidth;
      els.countdownNum.classList.add('tick');
    }
  };
  tick();
  countdownTimer = setInterval(tick, 100);
}
function hideCountdown(cancelled) {
  clearInterval(countdownTimer);
  if (els.countdownBanner.classList.contains('hidden')) return;
  if (cancelled) showToast('Cancelled — the agent will try something else.', 'info');
  els.countdownBanner.classList.add('leaving');
  setTimeout(() => els.countdownBanner.classList.add('hidden'), 220);
}

function initSegmented() {
  $$('.segmented').forEach(seg => {
    seg.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-value]');
      if (b) setSegmented(seg, b.dataset.value);
    });
  });
}
function setSegmented(seg, value) {
  if (!seg) return;
  const btns = [...seg.querySelectorAll('button[data-value]')];
  btns.forEach((b, i) => {
    const on = b.dataset.value === value;
    b.classList.toggle('active', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
    if (on) seg.style.setProperty('--seg-index', i);
  });
  seg.style.setProperty('--seg-count', btns.length);
  seg.dataset.value = value;
}
function getSegmented(seg) {
  return seg?.dataset.value || '';
}

// ---------------------------------------------------------------------------
// v3: prewarm — read the page and warm the API connection while the user is
// still typing or talking, so the first step starts instantly.
// ---------------------------------------------------------------------------
let lastPrewarm = 0;
function prewarmSoon() {
  if (isAgentRunning || !isConfigured(config)) return;
  if (Date.now() - lastPrewarm < 2500) return;
  lastPrewarm = Date.now();
  sendMessage({ type: 'prewarm', ...activeTabHint() });
}
els.chatInput.addEventListener('focus', prewarmSoon);
els.chatInput.addEventListener('input', prewarmSoon);

// ---------------------------------------------------------------------------
// v3: voice — tap the mic to talk (sends when you pause), or turn on Live to
// keep listening: speak to start tasks and to steer the agent while it works.
// Uses the browser's built-in speech recognition (no extra API cost).
// ---------------------------------------------------------------------------
const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
const voice = { rec: null, active: false, live: false, restartTimer: null, fatal: false, engine: null, recorder: null };

// Voice engine: 'browser' (Chrome's speech service — free, but missing in many
// Chromium builds: error "network"), 'provider' (record audio and transcribe
// with your AI provider), or 'auto' (browser first, provider if it fails).
function voiceEngineSetting() {
  return localStorage.getItem('onyxVoiceEngine') || 'auto';
}
function resolvedEngine() {
  const pref = voiceEngineSetting();
  if (pref === 'browser') return SpeechRec ? 'browser' : 'provider';
  if (pref === 'provider') return 'provider';
  if (!SpeechRec || localStorage.getItem('onyxVoiceAutoFallback') === 'provider') return 'provider';
  return 'browser';
}
const canRecord = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && (window.AudioContext || window.webkitAudioContext));

function initVoice() {
  if (!SpeechRec && !canRecord) {
    els.btnMic.classList.add('unsupported');
    els.btnLive.classList.add('hidden');
    return;
  }
  els.btnMic.addEventListener('click', () => {
    if (voice.live) setLive(false);
    else if (voice.active) stopVoice(true);
    else startVoice();
  });
  els.btnLive.addEventListener('click', () => setLive(!voice.live));
  chrome.runtime.onMessage.addListener((m) => {
    if (m?.type === 'mic_permission_granted') {
      showToast('Microphone enabled — talk to Onyx!', 'success');
      startVoice();
    }
  });
}

function voiceLang() {
  return localStorage.getItem('onyxVoiceLang') || navigator.language || 'en-US';
}

function setLive(on) {
  voice.live = on;
  els.btnLive.classList.toggle('on', on);
  els.btnLive.setAttribute('aria-pressed', on ? 'true' : 'false');
  stopVoice(false);
  if (on) {
    voice.live = true;
    els.btnLive.classList.add('on');
    showToast('Live mode: just talk. Say "stop" to stop the agent.', 'info');
    startVoice();
  }
}

function startVoice({ fromShortcut = false } = {}) {
  if (!isConfigured(config)) { showToast('Finish setup first.', 'warning'); return; }
  if (voice.active) return;
  stopSpeaking();
  if (!screens.chat.classList.contains('active')) showScreen('chat');
  voice.fatal = false;
  if (resolvedEngine() === 'provider') return startRecorder({ fromShortcut });
  startBrowserRecognition({ fromShortcut });
}

function startBrowserRecognition({ fromShortcut }) {
  const rec = new SpeechRec();
  rec.lang = voiceLang();
  rec.interimResults = true;
  rec.continuous = voice.live;
  rec.maxAlternatives = 1;
  voice.rec = rec;
  voice.engine = 'browser';
  voice.active = true;
  setMicUI(true);
  els.voiceText.textContent = fromShortcut ? 'Listening… (shortcut)' : voice.live ? 'Live — listening…' : 'Listening…';
  prewarmSoon(); // read the page while the user talks

  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) {
        const said = (r[0].transcript || '').trim();
        if (said) handleUtterance(said);
      } else {
        interim += r[0].transcript;
      }
    }
    if (interim) {
      els.voiceText.textContent = interim;
      els.voicePreview.classList.add('hearing');
    }
  };
  rec.onspeechstart = () => prewarmSoon();
  rec.onerror = (e) => {
    if (e.error === 'not-allowed') {
      voice.fatal = true;
      setLive(false);
      showToast('Allow the microphone in the tab that just opened.', 'info');
      chrome.tabs.create({ url: chrome.runtime.getURL('mic-permission.html') });
      return;
    }
    if (e.error === 'no-speech' || e.error === 'aborted') return; // harmless; Live keeps listening
    // 'network' / 'service-not-allowed' / 'language-not-supported' / 'audio-capture':
    // the browser's speech service isn't usable here. v3.0 retried this forever.
    voice.fatal = true;
    if (voiceEngineSetting() === 'auto' && canRecord && e.error !== 'audio-capture') {
      localStorage.setItem('onyxVoiceAutoFallback', 'provider');
      showToast(`This browser's speech service isn't available (${e.error}). Switching to transcription with ${providerName()}.`, 'info');
      const wasLive = voice.live;
      stopVoice(false);
      voice.live = wasLive;
      setTimeout(() => startRecorder({}), 150);
    } else {
      showToast(e.error === 'audio-capture' ? 'No microphone found.' : `Voice unavailable (${e.error}). Try Settings → Voice engine → "Your AI provider".`, 'warning');
      setLive(false);
      stopVoice(false);
    }
  };
  rec.onend = () => {
    if (voice.rec !== rec) return; // a newer session took over
    voice.active = false;
    voice.rec = null;
    if (voice.live && !voice.fatal) {
      // Chrome ends continuous sessions after a while; quietly restart.
      clearTimeout(voice.restartTimer);
      voice.restartTimer = setTimeout(() => { if (voice.live && !voice.active) startVoice(); }, 250);
      return;
    }
    setMicUI(false);
  };
  try {
    rec.start();
  } catch (e) {
    voice.active = false;
    voice.rec = null;
    setMicUI(false);
  }
}

function providerName() {
  return ({ groq: 'Groq Whisper', openai: 'OpenAI', gemini: 'Gemini', openrouter: 'your OpenRouter model', custom: 'your server' })[config.provider] || 'your AI provider';
}

// ---- Provider engine: record → detect end of speech → WAV → transcribe ----
async function startRecorder({ fromShortcut } = {}) {
  if (!canRecord) { showToast('Recording is not supported in this browser.', 'warning'); return; }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (e) {
    setLive(false);
    showToast('Allow the microphone in the tab that just opened.', 'info');
    chrome.tabs.create({ url: chrome.runtime.getURL('mic-permission.html') });
    return;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC();
  const source = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  const r = {
    stream, ctx, source, proc, rate: ctx.sampleRate,
    pre: [], chunks: [], speaking: false, lastVoice: 0, started: performance.now(),
    noise: 0.01, calibrated: 0, busy: false
  };
  voice.recorder = r;
  voice.engine = 'provider';
  voice.active = true;
  setMicUI(true);
  els.voiceText.textContent = fromShortcut ? 'Listening… (shortcut)' : voice.live ? `Live — listening (${providerName()})…` : 'Listening…';
  prewarmSoon();

  const SILENCE_MS = 1100, MAX_MS = 30000, NO_SPEECH_MS = 9000;
  proc.onaudioprocess = (e) => {
    if (voice.recorder !== r) return;
    const data = new Float32Array(e.inputBuffer.getChannelData(0));
    let sum = 0;
    for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
    const rms = Math.sqrt(sum / data.length);
    const now = performance.now();
    // Learn the background noise level during the first ~0.4s.
    if (r.calibrated < 4) { r.noise = r.calibrated ? (r.noise + rms) / 2 : rms; r.calibrated++; return; }
    const threshold = Math.max(0.012, r.noise * 2.8);
    if (rms > threshold) {
      if (!r.speaking) {
        r.speaking = true;
        r.chunks = r.pre.slice(); // keep ~0.3s before speech started
        els.voicePreview.classList.add('hearing');
        els.voiceText.textContent = 'Hearing you…';
        prewarmSoon();
      }
      r.lastVoice = now;
    } else if (!r.speaking) {
      r.noise = r.noise * 0.95 + rms * 0.05;
    }
    if (r.speaking) {
      r.chunks.push(data);
      const segMs = r.chunks.length * (4096 / r.rate) * 1000;
      if (now - r.lastVoice > SILENCE_MS || segMs > MAX_MS) finishSegment(r);
    } else {
      r.pre.push(data);
      if (r.pre.length > 3) r.pre.shift();
      if (!voice.live && now - r.started > NO_SPEECH_MS) {
        showToast('Didn’t hear anything.', 'info');
        stopVoice(false);
      }
    }
  };
  source.connect(proc);
  proc.connect(ctx.destination); // required for processing; the output stays silent
}

function finishSegment(r) {
  const chunks = r.chunks;
  r.chunks = [];
  r.speaking = false;
  r.pre = [];
  els.voicePreview.classList.remove('hearing');
  if (chunks.length < 2) return; // a click or a cough
  const wavB64 = encodeWavBase64(chunks, r.rate, 16000);
  if (!voice.live) stopVoice(false, { keepPreview: true });
  transcribe(wavB64);
}

let transcribeSeq = 0;
const pendingTranscriptions = new Map();
function transcribe(b64) {
  const requestId = `stt-${++transcribeSeq}`;
  els.voicePreview.classList.remove('hidden');
  els.voicePreview.classList.add('transcribing');
  els.voiceText.textContent = 'Transcribing…';
  pendingTranscriptions.set(requestId, Date.now());
  sendMessage({ type: 'transcribe', requestId, audio: b64, lang: voiceLang() });
}
function handleTranscription(msg) {
  if (!pendingTranscriptions.delete(msg.requestId)) return;
  els.voicePreview.classList.remove('transcribing');
  if (!voice.active) els.voicePreview.classList.add('hidden');
  else els.voiceText.textContent = voice.live ? `Live — listening (${providerName()})…` : 'Listening…';
  if (msg.error) { showToast(msg.error, 'error'); return; }
  const text = (msg.text || '').trim();
  if (!text) { if (!voice.live) showToast('Didn’t catch that — try again.', 'info'); return; }
  handleUtterance(text);
}

// Float32 chunks at `rate` → 16-bit mono WAV at `outRate`, base64.
function encodeWavBase64(chunks, rate, outRate) {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const input = new Float32Array(total);
  let o = 0;
  for (const c of chunks) { input.set(c, o); o += c.length; }
  const ratio = rate / outRate;
  const outLen = Math.floor(total / ratio);
  const pcm = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    // simple box-filter downsample
    const start = Math.floor(i * ratio), end = Math.min(total, Math.floor((i + 1) * ratio));
    let acc = 0;
    for (let j = start; j < end; j++) acc += input[j];
    const v = Math.max(-1, Math.min(1, acc / Math.max(1, end - start)));
    pcm[i] = v < 0 ? v * 0x8000 : v * 0x7FFF;
  }
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const dv = new DataView(buf);
  const str = (off, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(off + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); dv.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, outRate, true); dv.setUint32(28, outRate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  str(36, 'data'); dv.setUint32(40, pcm.length * 2, true);
  new Int16Array(buf, 44).set(pcm);
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function stopVoice(sendNow, { keepPreview = false } = {}) {
  clearTimeout(voice.restartTimer);
  const rec = voice.rec;
  const r = voice.recorder;
  voice.active = false;
  voice.rec = null;
  voice.recorder = null;
  if (rec) {
    try { sendNow ? rec.stop() : rec.abort(); } catch (e) { /* ignore */ }
  }
  if (r) {
    // Tapping the mic while talking sends what was said so far.
    if (sendNow && r.chunks.length >= 2) {
      const b64 = encodeWavBase64(r.chunks, r.rate, 16000);
      r.chunks = [];
      keepPreview = true;
      transcribe(b64);
    }
    try { r.proc.disconnect(); r.source.disconnect(); } catch (e) { /* ignore */ }
    try { r.stream.getTracks().forEach(t => t.stop()); } catch (e) { /* ignore */ }
    try { r.ctx.close(); } catch (e) { /* ignore */ }
  }
  setMicUI(false, keepPreview || pendingTranscriptions.size > 0);
}

function setMicUI(on, keepPreview = false) {
  els.btnMic.classList.toggle('listening', on);
  els.btnMic.setAttribute('aria-pressed', on ? 'true' : 'false');
  els.voicePreview.classList.toggle('hidden', !on && !keepPreview);
  if (!on) els.voicePreview.classList.remove('hearing');
}

const STOP_WORDS = /^(stop|stop it|cancel|abort|halt|stop the agent|that's enough)[.!]?$/i;
function handleUtterance(text) {
  els.voicePreview.classList.remove('hearing');
  els.voiceText.textContent = voice.live ? 'Live — listening…' : 'Got it';
  if (STOP_WORDS.test(text.trim())) {
    if (isAgentRunning) {
      sendMessage({ type: 'stop_agent' });
      showToast('Stopping…', 'info');
    }
    stopSpeaking();
    return;
  }
  // Running: becomes an answer or steering. Idle: starts a new task.
  els.chatInput.value = text;
  sendUserMessage();
  if (!voice.live) stopVoice(false);
}

async function consumePendingVoice() {
  try {
    const { pendingVoice } = await chrome.storage.session.get('pendingVoice');
    if (!pendingVoice || Date.now() - pendingVoice > 15000) return;
    await chrome.storage.session.remove('pendingVoice');
    const wait = () => (configLoaded ? startVoice({ fromShortcut: true }) : setTimeout(wait, 100));
    wait();
  } catch (e) { /* ignore */ }
}

// Read the final answer aloud (optional).
function speak(markdown) {
  try {
    if (!('speechSynthesis' in window)) return;
    const plain = String(markdown)
      .replace(/```[\s\S]*?```/g, ' code block ')
      .replace(/\|[^\n]*\|/g, ' ')
      .replace(/\[(.*?)\]\(.*?\)/g, '$1')
      .replace(/[#*_`>~]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 700);
    if (!plain) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(plain);
    u.lang = voiceLang();
    u.rate = 1.05;
    speechSynthesis.speak(u);
  } catch (e) { /* ignore */ }
}
function stopSpeaking() {
  try { if ('speechSynthesis' in window) speechSynthesis.cancel(); } catch (e) { /* ignore */ }
}

function init() {
  const g = $('#greeting-text');
  if (g) g.textContent = getGreeting();
  currentChatId = generateId();
  currentChatCreatedAt = Date.now();
  refreshActiveTab();
  connectPort();
  sendMessage({ type: 'get_config' });
  updateInputMode();
  initVoice();
  initSegmented();
  consumePendingVoice();
}

init();
