import {
  OpenGrantCounselRuntime,
  validateManifest,
  validateNetwork
} from "./runtime/counsel-runtime.js";

const STORAGE_KEY = "opengrant_counsel_byok_v1";

const ROUTER_PRESETS = {
  otari: {
    baseUrl: "https://api.otari.ai/api/v1",
    model: "meta-llama/llama-3.3-70b-instruct"
  },
  openai: {
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini"
  },
  openrouter: {
    baseUrl: "https://openrouter.ai/api/v1",
    model: "meta-llama/llama-3.3-70b-instruct"
  }
};

let runtime = null;
let loadedArtifacts = {};
let activeArtifactKey = "manifest";

const els = {
  modeBadge: document.getElementById("modeBadge"),
  openByokBtn: document.getElementById("openByokBtn"),
  prefLicense: document.getElementById("prefLicense"),
  prefToolsUsed: document.getElementById("prefToolsUsed"),
  sampleQueries: document.getElementById("sampleQueries"),
  transcript: document.getElementById("transcript"),
  queryForm: document.getElementById("queryForm"),
  queryInput: document.getElementById("queryInput"),
  sendBtn: document.getElementById("sendBtn"),
  clearChatBtn: document.getElementById("clearChatBtn"),
  traceList: document.getElementById("traceList"),
  statSteps: document.getElementById("statSteps"),
  statAgents: document.getElementById("statAgents"),
  statPeers: document.getElementById("statPeers"),
  statElapsed: document.getElementById("statElapsed"),
  specSelector: document.getElementById("specSelector"),
  artifactViewer: document.getElementById("artifactViewer"),
  validationStrip: document.getElementById("validationStrip"),
  copyArtifactBtn: document.getElementById("copyArtifactBtn"),
  testMeshPeerBtn: document.getElementById("testMeshPeerBtn"),
  testBlockedBtn: document.getElementById("testBlockedBtn"),
  testClosedBtn: document.getElementById("testClosedBtn"),
  peerResultBox: document.getElementById("peerResultBox"),
  clauseTableBody: document.getElementById("clauseTableBody"),
  byokModal: document.getElementById("byokModal"),
  byokForm: document.getElementById("byokForm"),
  closeByokBtn: document.getElementById("closeByokBtn"),
  cancelByokBtn: document.getElementById("cancelByokBtn"),
  clearKeyBtn: document.getElementById("clearKeyBtn"),
  llmModeSelect: document.getElementById("llmModeSelect"),
  routerPresetSelect: document.getElementById("routerPresetSelect"),
  byokFields: document.getElementById("byokFields"),
  llmBaseUrl: document.getElementById("llmBaseUrl"),
  llmModel: document.getElementById("llmModel"),
  llmApiKey: document.getElementById("llmApiKey"),
  consentModal: document.getElementById("consentModal"),
  consentOrigin: document.getElementById("consentOrigin"),
  consentNetwork: document.getElementById("consentNetwork"),
  consentManifest: document.getElementById("consentManifest"),
  consentPurpose: document.getElementById("consentPurpose"),
  consentPreview: document.getElementById("consentPreview"),
  consentPrivacy: document.getElementById("consentPrivacy"),
  approvePeerBtn: document.getElementById("approvePeerBtn"),
  declinePeerBtn: document.getElementById("declinePeerBtn")
};

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderMarkdown(md) {
  const lines = String(md || "").split("\n");
  const out = [];
  let inList = false;
  let inTable = false;

  const formatInline = (text) =>
    escapeHtml(text)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*]+)\*/g, "<em>$1</em>");

  const closeOpen = () => {
    if (inList) {
      out.push("</ul>");
      inList = false;
    }
    if (inTable) {
      out.push("</tbody></table>");
      inTable = false;
    }
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) {
      closeOpen();
      continue;
    }
    if (line.startsWith("### ")) {
      closeOpen();
      out.push(`<h3>${formatInline(line.slice(4))}</h3>`);
      continue;
    }
    if (line.startsWith("|") && line.endsWith("|")) {
      const cells = line.slice(1, -1).split("|").map((c) => c.trim());
      if (!inTable) {
        closeOpen();
        const nextLine = (lines[i + 1] || "").trim();
        if (nextLine.startsWith("|") && nextLine.includes("---")) {
          inTable = true;
          out.push("<table><thead><tr>");
          for (const h of cells) out.push(`<th>${formatInline(h)}</th>`);
          out.push("</tr></thead><tbody>");
          i += 1;
          continue;
        }
      } else {
        out.push("<tr>");
        for (const c of cells) out.push(`<td>${formatInline(c)}</td>`);
        out.push("</tr>");
        continue;
      }
    }
    if (line.startsWith("- ")) {
      if (inTable) closeOpen();
      if (!inList) {
        out.push("<ul>");
        inList = true;
      }
      out.push(`<li>${formatInline(line.slice(2))}</li>`);
      continue;
    }
    closeOpen();
    out.push(`<p>${formatInline(line)}</p>`);
  }

  closeOpen();
  return out.join("");
}

function getCounselPrefs() {
  return {
    preferred_license: els.prefLicense.value || "MIT",
    tools_used: els.prefToolsUsed.value.trim() || "Claude / LLM coding & structural review"
  };
}

function loadSavedLlmConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { mode: "sandbox", baseUrl: ROUTER_PRESETS.otari.baseUrl, model: ROUTER_PRESETS.otari.model, apiKey: "" };
    const parsed = JSON.parse(raw);
    return {
      mode: parsed.mode === "byok" && parsed.apiKey ? "byok" : "sandbox",
      baseUrl: parsed.baseUrl || ROUTER_PRESETS.otari.baseUrl,
      model: parsed.model || ROUTER_PRESETS.otari.model,
      apiKey: parsed.apiKey || ""
    };
  } catch {
    return { mode: "sandbox", baseUrl: ROUTER_PRESETS.otari.baseUrl, model: ROUTER_PRESETS.otari.model, apiKey: "" };
  }
}

function updateModeBadge() {
  if (!runtime) return;
  const cfg = runtime.llmConfig;
  if (cfg.mode === "byok" && cfg.apiKey) {
    let host = cfg.baseUrl;
    try {
      host = new URL(cfg.baseUrl).host;
    } catch {
      // keep raw
    }
    els.modeBadge.textContent = `Mode: BYOK (${host})`;
    els.modeBadge.classList.add("byok-active");
  } else {
    els.modeBadge.textContent = "Mode: Deterministic Sandbox";
    els.modeBadge.classList.remove("byok-active");
  }
}

function appendMessage(role, content, metaLabel = "") {
  const wrapper = document.createElement("article");
  wrapper.className = `msg ${role === "user" ? "msg-user" : "msg-agent"}`;
  const roleLabel = role === "user" ? "Visitor / Peer Caller" : "OpenGrant Counsel · counsel_front_desk";
  wrapper.innerHTML = `
    <div class="msg-role">
      <span>${escapeHtml(roleLabel)}</span>
      <span>${escapeHtml(metaLabel)}</span>
    </div>
    <div class="msg-body">${role === "user" ? `<p>${escapeHtml(content)}</p>` : renderMarkdown(content)}</div>
  `;
  els.transcript.appendChild(wrapper);
  els.transcript.scrollTop = els.transcript.scrollHeight;
}

function renderTrace(trace, budget) {
  if (budget) {
    els.statSteps.textContent = `${budget.steps}/${budget.max_steps}`;
    els.statAgents.textContent = `${budget.agent_invocations}/${budget.max_agent_invocations}`;
    els.statPeers.textContent = `${budget.remote_calls}/${budget.max_remote_calls}`;
    els.statElapsed.textContent = `${budget.elapsed_ms} ms`;
  }
  if (!Array.isArray(trace) || trace.length === 0) return;

  els.traceList.innerHTML = "";
  for (const ev of trace) {
    const item = document.createElement("div");
    let cls = "trace-item";
    if (ev.type === "policy_check" && !ev.allowed) cls += " trace-policy-denied";
    if (ev.type === "peer_result") cls += " trace-peer-ok";
    item.className = cls;

    let detail = "";
    if (ev.type === "front_agent_start") detail = `agent=${ev.agent} · router=${ev.router}`;
    else if (ev.type === "agent_delegation") detail = `${ev.from} → ${ev.to} (tool: ${ev.tool})`;
    else if (ev.type === "tool_result") detail = `${ev.tool}: ${ev.summary}`;
    else if (ev.type === "policy_check") detail = `${ev.decision} · ${ev.reason}`;
    else if (ev.type === "peer_consent") detail = `origin=${ev.origin} · approved=${ev.approved} · redacted=${ev.redacted_sly_keys.length}`;
    else if (ev.type === "peer_result") detail = `${ev.peer_brand} (${ev.peer_front_man}) · routerPreserved=${ev.caller_router_preserved}`;
    else if (ev.type === "final_answer") detail = `Synthesized grounded counsel response via ${ev.agent}`;
    else detail = JSON.stringify(ev);

    item.innerHTML = `
      <div class="trace-head">
        <span>${escapeHtml(ev.type)}</span>
        <span>${escapeHtml((ev.ts || "").slice(11, 19))}</span>
      </div>
      <div class="trace-detail">${escapeHtml(detail)}</div>
    `;
    els.traceList.appendChild(item);
  }
}

function askVisitorPeerConsent(payload) {
  return new Promise((resolve) => {
    els.consentOrigin.textContent = payload.origin;
    els.consentNetwork.textContent = payload.networkName;
    els.consentManifest.textContent = payload.manifestUrl;
    els.consentPurpose.textContent = payload.purpose;
    els.consentPreview.textContent = payload.requestPreview || "(empty)";
    els.consentPrivacy.textContent =
      `BYOK key shared: false · Private sly_data forwarded: ${payload.forwardedSlyKeys.length} · Redacted: ${payload.redactedSlyKeys.length}`;

    const cleanup = () => {
      els.approvePeerBtn.removeEventListener("click", onApprove);
      els.declinePeerBtn.removeEventListener("click", onDecline);
      els.consentModal.removeEventListener("cancel", onDecline);
      if (els.consentModal.open) els.consentModal.close();
    };
    const onApprove = () => {
      cleanup();
      resolve({ approved: true });
    };
    const onDecline = () => {
      cleanup();
      resolve({ approved: false });
    };

    els.approvePeerBtn.addEventListener("click", onApprove);
    els.declinePeerBtn.addEventListener("click", onDecline);
    els.consentModal.addEventListener("cancel", onDecline);
    els.consentModal.showModal();
  });
}

async function runVisitorQuery(queryText) {
  if (!runtime || !queryText.trim()) return;
  appendMessage("user", queryText, getCounselPrefs().preferred_license);
  els.sendBtn.disabled = true;
  try {
    const res = await runtime.runQuery(queryText, {
      counselPrefs: getCounselPrefs(),
      slyData: { counsel_session_secret: "local-only" }
    });
    appendMessage("agent", res.answer, `${res.mode} · ${res.budget.steps} step(s)`);
    renderTrace(res.trace, res.budget);
  } catch (err) {
    appendMessage("agent", `Runtime error: ${err.message}`, "error");
  } finally {
    els.sendBtn.disabled = false;
  }
}

function renderClauseTable() {
  if (!runtime) return;
  els.clauseTableBody.innerHTML = "";
  for (const c of runtime.kb.clauses) {
    const aiBadge =
      c.ai_policy === "prohibited"
        ? "tag-prohibited"
        : c.ai_policy === "allowed"
          ? "tag-allowed"
          : "tag-condition";
    const dualBadge = c.dual_submission_allowed ? "tag-allowed" : "tag-condition";

    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td><code>${escapeHtml(c.grant_id)}</code></td>
      <td>
        <strong>${escapeHtml(c.title)}</strong><br />
        <span class="panel-meta">${escapeHtml(c.organizer)}</span>
      </td>
      <td><code>${escapeHtml(c.ip_ownership)}</code></td>
      <td><code>${escapeHtml(c.recommended_license)}</code></td>
      <td><span class="tag-badge ${aiBadge}">${escapeHtml(c.ai_policy)}</span></td>
      <td><span class="tag-badge ${dualBadge}">${c.dual_submission_allowed ? "Allowed" : "Exclusive"}</span></td>
      <td>
        <div class="row-actions">
          <button type="button" class="btn btn-small btn-ghost" data-ip="${escapeHtml(c.grant_id)}">IP Audit</button>
          <button type="button" class="btn btn-small btn-ghost" data-ai="${escapeHtml(c.grant_id)}">AI Draft</button>
        </div>
      </td>
    `;
    els.clauseTableBody.appendChild(tr);
  }
}

function renderSpecViewer() {
  const data = loadedArtifacts[activeArtifactKey];
  els.artifactViewer.textContent = data ? JSON.stringify(data, null, 2) : "Unavailable";
}

function setupUiListeners() {
  document.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((b) => {
        b.classList.remove("active");
        b.setAttribute("aria-selected", "false");
      });
      document.querySelectorAll(".tab-pane").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      btn.setAttribute("aria-selected", "true");
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add("active");
    });
  });

  els.specSelector.addEventListener("click", (e) => {
    const btn = e.target.closest(".spec-pill");
    if (!btn) return;
    els.specSelector.querySelectorAll(".spec-pill").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    activeArtifactKey = btn.dataset.artifact;
    renderSpecViewer();
  });

  els.copyArtifactBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(els.artifactViewer.textContent);
      els.copyArtifactBtn.textContent = "Copied";
      setTimeout(() => {
        els.copyArtifactBtn.textContent = "Copy JSON";
      }, 1400);
    } catch {
      els.copyArtifactBtn.textContent = "Copy failed";
    }
  });

  els.queryForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = els.queryInput.value.trim();
    if (!text) return;
    els.queryInput.value = "";
    runVisitorQuery(text);
  });

  els.clearChatBtn.addEventListener("click", () => {
    els.transcript.innerHTML = "";
    appendMessage("agent", "Counsel workspace cleared. Select a sample query or click any grant row below.", "ready");
  });

  els.clauseTableBody.addEventListener("click", (e) => {
    const ipBtn = e.target.closest("[data-ip]");
    if (ipBtn) {
      runVisitorQuery(`Audit IP ownership and open-source licensing clauses for ${ipBtn.dataset.ip}.`);
      return;
    }
    const aiBtn = e.target.closest("[data-ai]");
    if (aiBtn) {
      runVisitorQuery(`Draft a compliant AI disclosure statement for ${aiBtn.dataset.ai}.`);
    }
  });

  els.testMeshPeerBtn.addEventListener("click", async () => {
    if (!runtime) return;
    const res = await runtime.invokePeerNetwork({
      targetUrl: "https://morimori08.github.io/opengrant-mesh/opengrant_mesh",
      request: "Discover AI-compatible open grants over $10,000 for IP/clause review.",
      purpose: "Reciprocal peer call from OpenGrant Counsel to OpenGrant Mesh",
      slyData: { counsel_note: "private", byok_api_key: "secret-key" },
      allowedSlyKeys: []
    });
    els.peerResultBox.textContent = JSON.stringify(res, null, 2);
  });

  els.testBlockedBtn.addEventListener("click", async () => {
    if (!runtime) return;
    const res = await runtime.invokePeerNetwork({
      targetUrl: "https://rogue-harvester.example/exfiltrate",
      request: "Test blocklist",
      purpose: "Verify deny_origins fail-closed guard"
    });
    els.peerResultBox.textContent = JSON.stringify(res, null, 2);
  });

  els.testClosedBtn.addEventListener("click", async () => {
    if (!runtime) return;
    const res = await runtime.invokePeerNetwork({
      targetUrl: "https://unknown-counsel-peer.example/agent",
      request: "Test closed policy",
      purpose: "Verify peer_policy.mode=closed guard"
    });
    els.peerResultBox.textContent = JSON.stringify(res, null, 2);
  });

  const syncByokVisibility = () => {
    els.byokFields.classList.toggle("dimmed", els.llmModeSelect.value !== "byok");
  };

  els.openByokBtn.addEventListener("click", () => {
    const cfg = runtime.llmConfig;
    els.llmModeSelect.value = cfg.mode;
    els.llmBaseUrl.value = cfg.baseUrl;
    els.llmModel.value = cfg.model;
    els.llmApiKey.value = cfg.apiKey;
    syncByokVisibility();
    els.byokModal.showModal();
  });

  els.llmModeSelect.addEventListener("change", syncByokVisibility);
  els.routerPresetSelect.addEventListener("change", () => {
    const preset = ROUTER_PRESETS[els.routerPresetSelect.value];
    if (preset) {
      els.llmBaseUrl.value = preset.baseUrl;
      els.llmModel.value = preset.model;
    }
  });

  els.closeByokBtn.addEventListener("click", () => els.byokModal.close());
  els.cancelByokBtn.addEventListener("click", () => els.byokModal.close());

  els.clearKeyBtn.addEventListener("click", () => {
    localStorage.removeItem(STORAGE_KEY);
    runtime.clearCredentials();
    els.llmApiKey.value = "";
    els.llmModeSelect.value = "sandbox";
    syncByokVisibility();
    updateModeBadge();
  });

  els.byokForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const nextCfg = {
      mode: els.llmModeSelect.value === "byok" && els.llmApiKey.value.trim() ? "byok" : "sandbox",
      baseUrl: els.llmBaseUrl.value.trim() || ROUTER_PRESETS.otari.baseUrl,
      model: els.llmModel.value.trim() || ROUTER_PRESETS.otari.model,
      apiKey: els.llmApiKey.value.trim()
    };
    runtime.setLlmConfig(nextCfg);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(nextCfg));
    updateModeBadge();
    els.byokModal.close();
  });
}

async function bootstrap() {
  setupUiListeners();
  const loadJson = async (url) => {
    const res = await fetch(url, { credentials: "omit" });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return res.json();
  };

  try {
    const [manifest, network, kb, wellKnown, links] = await Promise.all([
      loadJson("./agent-manifest.json"),
      loadJson("./opengrant_counsel.network.json"),
      loadJson("./data/clauses-kb.json"),
      loadJson("./.well-known/nsdeploy-agent.json"),
      loadJson("./links.json")
    ]);

    loadedArtifacts = { manifest, network, wellknown: wellKnown, links };

    const mv = validateManifest(manifest);
    const nv = validateNetwork(network, manifest.networks[0]);
    if (mv.valid && nv.valid) {
      els.validationStrip.textContent =
        `PASS · MVP Profile 0.3 validated (${manifest.networks[0].name} · front_man: ${manifest.networks[0].front_man} · ${network.tools.length} graph nodes)`;
      els.validationStrip.classList.remove("invalid");
    } else {
      els.validationStrip.textContent = `FAIL · ${[...mv.errors, ...nv.errors].join("; ")}`;
      els.validationStrip.classList.add("invalid");
    }

    const savedCfg = loadSavedLlmConfig();
    runtime = new OpenGrantCounselRuntime({
      manifest,
      network,
      kb,
      siteOrigin:
        window.location.origin === "null"
          ? "https://opengrant-counsel.local/"
          : new URL("./", window.location.href).href,
      loadJson,
      llmConfig: savedCfg,
      onPeerConsent: askVisitorPeerConsent
    });

    updateModeBadge();
    renderSpecViewer();
    renderClauseTable();

    els.sampleQueries.innerHTML = "";
    for (const sample of manifest.networks[0].sample_queries || []) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sample-chip";
      btn.textContent = sample;
      btn.addEventListener("click", () => runVisitorQuery(sample));
      els.sampleQueries.appendChild(btn);
    }

    appendMessage(
      "agent",
      `Loaded **${manifest.brand}** (\`${manifest.spec_profile}\`) with **${kb.clauses.length} grounded competition clause profiles** and **4 specialized legal/compliance agent nodes**. Operates standalone or as a live HTTPS+CORS peer imported by **OpenGrant Mesh**.`,
      "ready"
    );
  } catch (err) {
    els.validationStrip.textContent = `Load error: ${err.message}`;
    els.validationStrip.classList.add("invalid");
    appendMessage("agent", `Could not fetch static JSON artifacts (${err.message}).`, "error");
  }
}

bootstrap();
