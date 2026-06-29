const socket = io();

function escapeHTML(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isNearBottom(el) {
  return el.scrollHeight - el.clientHeight - el.scrollTop < 20;
}

const dom = {
  valPain: document.getElementById('val-pain'),
  fillPain: document.getElementById('fill-pain'),
  valDopamine: document.getElementById('val-dopamine'),
  fillDopamine: document.getElementById('fill-dopamine'),
  valStress: document.getElementById('val-stress'),
  fillStress: document.getElementById('fill-stress'),
  valSerotonin: document.getElementById('val-serotonin'),
  fillSerotonin: document.getElementById('fill-serotonin'),
  valAdrenaline: document.getElementById('val-adrenaline'),
  fillAdrenaline: document.getElementById('fill-adrenaline'),
  thoughtsLog: document.getElementById('thoughts-log'),
  visionLog: document.getElementById('vision-log'),
  hearingLog: document.getElementById('hearing-log'),
  valAction: document.getElementById('val-action'),
  valCurrentGoal: document.getElementById('val-current-goal'),
  goalQueueList: document.getElementById('goal-queue-list'),
  telReqs: document.getElementById('val-tel-reqs'),
  telTokens: document.getElementById('val-tel-tokens'),
  telActive: document.getElementById('val-tel-active'),
  telErrors: document.getElementById('val-tel-errors'),
  telPrompt: document.getElementById('log-tel-prompt'),
  telResponse: document.getElementById('log-tel-response'),
};

socket.on('state', (state) => {
  if (state.physiology) {
    const phys = state.physiology;
    const bars = [
      { val: dom.valPain, fill: dom.fillPain, key: 'pain' },
      { val: dom.valDopamine, fill: dom.fillDopamine, key: 'dopamine' },
      { val: dom.valStress, fill: dom.fillStress, key: 'stress' },
      { val: dom.valSerotonin, fill: dom.fillSerotonin, key: 'serotonin' },
      { val: dom.valAdrenaline, fill: dom.fillAdrenaline, key: 'adrenaline' },
    ];
    bars.forEach(({ val, fill, key }) => {
      const pct = phys[key] ?? 0;
      val.innerText = Math.round(pct);
      fill.style.width = `${pct}%`;
    });
  }

  if (state.action) dom.valAction.innerText = state.action;
  if (state.currentGoal && dom.valCurrentGoal) dom.valCurrentGoal.innerText = state.currentGoal;

  if (state.goalQueue && dom.goalQueueList) {
    if (state.goalQueue.length === 0) {
      dom.goalQueueList.innerHTML = '<li class="goal-item muted">Planner thinking...</li>';
    } else {
      dom.goalQueueList.innerHTML = state.goalQueue
        .map((g, i) => `<li class="goal-item${i === 0 ? ' active' : ''}">${escapeHTML(g)}</li>`)
        .join('');
    }
  }

  if (state.thoughts && state.thoughts.length > 0) {
    const wasAtBottom = isNearBottom(dom.thoughtsLog);
    let html = '';
    state.thoughts.forEach(t => {
      const sp = (t.speaker || '').toLowerCase();
      let cssClass = 'speaker-conscious';
      if (sp === 'gut') cssClass = 'speaker-gut';
      if (sp === 'deep') cssClass = 'speaker-deep';
      const speaker = escapeHTML(t.speaker || 'unknown');
      const text = escapeHTML(t.text || '');
      const extra = t.action ? ` <span style="color:var(--accent-amber)">[${escapeHTML(t.action)} ${escapeHTML(t.target||'')}]</span>` : '';
      html += `<div class="thought-entry"><span class="${cssClass}">[${speaker}]</span> ${text}${extra}</div>`;
    });
    dom.thoughtsLog.innerHTML = html;
    if (wasAtBottom) dom.thoughtsLog.scrollTop = dom.thoughtsLog.scrollHeight;
  }

  if (state.vision) {
    let vHtml = '';
    if (state.vision.entities && state.vision.entities.length) {
      vHtml += `<div style="color:var(--accent-red);margin-bottom:4px;">[Entities]</div>`;
      state.vision.entities.forEach(e => {
        const name = escapeHTML(e.name || 'unknown');
        const occ = e.visible === false ? ' <span style="color:var(--text-muted)">[OCCLUDED]</span>' : '';
        vHtml += `<div>${name} (${e.distance || 0}m, ${escapeHTML(e.direction || 'unknown')})${occ}</div>`;
      });
    }
    if (state.vision.blocks && state.vision.blocks.length) {
      vHtml += `<div style="color:var(--accent-blue);margin-top:8px;margin-bottom:4px;">[Blocks]</div>`;
      state.vision.blocks.forEach(b => {
        vHtml += `<div>${escapeHTML(b.name || 'unknown')} (${b.distance || 0}m, ${escapeHTML(b.direction || 'unknown')})</div>`;
      });
    }
    if (!vHtml) vHtml = '<div style="color:var(--text-muted)">No entities or blocks visible</div>';
    dom.visionLog.innerHTML = vHtml;
  }

  if (state.hearing) {
    if (state.hearing.length) {
      dom.hearingLog.innerHTML = state.hearing.map(h =>
        `<div>&#9835; ${escapeHTML(h.sound || 'unknown')} <span style="color:var(--text-muted)">(${h.distance || 0}m)</span></div>`
      ).join('');
    } else {
      dom.hearingLog.innerHTML = '<div style="color:var(--text-muted)">No sounds heard</div>';
    }
  }

  if (state.llmTelemetry) {
    const tel = state.llmTelemetry;
    if (dom.telReqs) dom.telReqs.innerText = tel.totalRequests ?? 0;
    if (dom.telTokens) dom.telTokens.innerText = tel.totalTokens ?? 0;
    if (dom.telActive) dom.telActive.innerText = tel.activeCalls ?? 0;
    if (dom.telErrors) {
      dom.telErrors.innerText = tel.errors ?? 0;
      dom.telErrors.title = (tel.errors > 0 && tel.lastError) ? tel.lastError : '';
    }

    if (tel.history && tel.history.length > 0 && dom.telPrompt && dom.telResponse) {
      const latest = tel.history[0];
      const promptNearBottom = isNearBottom(dom.telPrompt);
      const resNearBottom = isNearBottom(dom.telResponse);
      dom.telPrompt.innerText = latest.prompt || '';
      dom.telResponse.innerText = latest.response || '';
      if (promptNearBottom) dom.telPrompt.scrollTop = dom.telPrompt.scrollHeight;
      if (resNearBottom) dom.telResponse.scrollTop = dom.telResponse.scrollHeight;
    }
  }
});

const chatInput = document.getElementById("chat-input");
const chatSend = document.getElementById("chat-send");
const chatLog = document.getElementById("chat-log");

function appendChat(text, color) {
  const div = document.createElement('div');
  div.style.color = color;
  div.textContent = text;
  chatLog.appendChild(div);
  chatLog.scrollTop = chatLog.scrollHeight;
}

chatSend.addEventListener("click", () => {
  const msg = chatInput.value.trim();
  if (!msg) return;
  socket.emit("chat_message", msg);
  appendChat(`[You] ${msg}`, 'var(--text-primary)');
  chatInput.value = "";
});

chatInput.addEventListener("keypress", (e) => {
  if (e.key === "Enter") chatSend.click();
});

socket.on("chat_reply", (data) => {
  appendChat(`[James] ${data}`, 'var(--accent-green)');
});
