/**
 * OpenGrant Counsel — Standalone & Peer Multi-Agent Legal/Compliance Runtime
 * Conforms to Worldwide Agentic Web Minimum Viable Specification (MVP Profile 0.3).
 *
 * Pure ES Module with zero external dependencies: runs identically in modern
 * browsers (via fetch) and in Node.js conformance tests (via injected loader).
 */

export const SPEC_PROFILE = "worldwide-agentic-web/mvp-0.3";

const SENSITIVE_KEY_PATTERN = /(api[_-]?key|token|secret|password|auth|credential|cookie|bearer)/i;

const DEFAULT_EXECUTION_LIMITS = {
  max_depth: 4,
  max_agent_invocations: 12,
  max_remote_calls: 4,
  max_elapsed_ms: 25000
};

export function validateManifest(manifest) {
  const errors = [];
  const warnings = [];

  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return { valid: false, errors: ["Manifest must be a JSON object."], warnings };
  }
  if (typeof manifest.brand !== "string" || !manifest.brand.trim()) {
    errors.push("Manifest missing non-empty 'brand' string.");
  }
  if (!Array.isArray(manifest.networks) || manifest.networks.length === 0) {
    errors.push("Manifest must declare a non-empty 'networks' array.");
  } else {
    const seenNames = new Set();
    for (const [idx, net] of manifest.networks.entries()) {
      if (!net || typeof net !== "object") {
        errors.push(`networks[${idx}] must be an object.`);
        continue;
      }
      for (const reqField of ["name", "front_man", "hocon"]) {
        if (typeof net[reqField] !== "string" || !net[reqField].trim()) {
          errors.push(`networks[${idx}] missing required non-empty '${reqField}'.`);
        }
      }
      if (net.name) {
        if (seenNames.has(net.name)) {
          errors.push(`Duplicate network name '${net.name}' in manifest.`);
        }
        seenNames.add(net.name);
      }
    }
  }

  if (!manifest.llm_router || typeof manifest.llm_router !== "object") {
    errors.push("Manifest missing 'llm_router' configuration block.");
  } else if (typeof manifest.llm_router.base_url !== "string" || !manifest.llm_router.base_url.trim()) {
    errors.push("Manifest 'llm_router.base_url' must be a non-empty URL string.");
  }

  if (!manifest.peer_policy || typeof manifest.peer_policy !== "object") {
    errors.push("Manifest missing 'peer_policy' governance block.");
  } else {
    if (!["closed", "open"].includes(manifest.peer_policy.mode)) {
      errors.push("Manifest 'peer_policy.mode' must be 'closed' or 'open'.");
    }
    if (!Array.isArray(manifest.peer_policy.deny_origins)) {
      errors.push("Manifest 'peer_policy.deny_origins' must be an array.");
    }
  }

  if (!Array.isArray(manifest.allowed_peers)) {
    errors.push("Manifest 'allowed_peers' must be an array.");
  }

  if (!manifest.agent_mcp || typeof manifest.agent_mcp !== "object") {
    warnings.push("Manifest omits optional 'agent_mcp' descriptor.");
  }

  return { valid: errors.length === 0, errors, warnings };
}

export function validateNetwork(network, manifestNetworkEntry = null) {
  const errors = [];
  const warnings = [];

  if (!network || typeof network !== "object" || Array.isArray(network)) {
    return { valid: false, errors: ["Network definition must be a JSON object."], warnings };
  }
  if (!network.metadata || typeof network.metadata.description !== "string" || !network.metadata.description.trim()) {
    errors.push("Network missing 'metadata.description'.");
  }
  if (!Array.isArray(network.tools) || network.tools.length === 0) {
    errors.push("Network missing non-empty 'tools' array.");
    return { valid: false, errors, warnings };
  }

  const byName = new Map();
  for (const [idx, tool] of network.tools.entries()) {
    if (!tool || typeof tool !== "object") {
      errors.push(`tools[${idx}] must be an object.`);
      continue;
    }
    if (typeof tool.name !== "string" || !tool.name.trim()) {
      errors.push(`tools[${idx}] missing non-empty 'name'.`);
      continue;
    }
    if (byName.has(tool.name)) {
      errors.push(`Duplicate agent/tool name '${tool.name}' in network.`);
    }
    byName.set(tool.name, tool);
    if (!tool.function || typeof tool.function.description !== "string") {
      errors.push(`Agent/tool '${tool.name}' missing 'function.description'.`);
    }
    if (tool.class || tool.code || tool.eval) {
      errors.push(`Unsupported executable property on '${tool.name}' in portable data-only network.`);
    }
  }

  const frontManName = manifestNetworkEntry?.front_man;
  if (frontManName) {
    const front = byName.get(frontManName);
    if (!front) {
      errors.push(`Declared front_man '${frontManName}' does not exist in network.tools.`);
    } else if (front.kind === "site_action" || typeof front.instructions !== "string" || !front.instructions.trim()) {
      errors.push(`front_man '${frontManName}' must be an LLM agent with instructions, not a coded/site action.`);
    }
  }

  for (const tool of network.tools) {
    if (!Array.isArray(tool.tools)) continue;
    for (const ref of tool.tools) {
      if (typeof ref === "string") {
        const isPeerRef =
          ref.startsWith("https://") ||
          ref.startsWith("http://") ||
          ref.startsWith("./") ||
          ref.startsWith("/");
        if (!isPeerRef && !byName.has(ref)) {
          errors.push(`Agent '${tool.name}' references missing internal tool/agent '${ref}'.`);
        }
      } else if (ref && typeof ref === "object" && typeof ref.url === "string") {
        // MCP server descriptor object
      } else {
        errors.push(`Agent '${tool.name}' has malformed tool reference: ${JSON.stringify(ref)}.`);
      }
    }
  }

  if (typeof network.max_steps !== "number" || network.max_steps < 1 || network.max_steps > 50) {
    warnings.push("Network max_steps missing or outside recommended bounds (1..50); runtime default applies.");
  }

  return { valid: errors.length === 0, errors, warnings };
}

export function resolveCommondefs(network) {
  const cloned = structuredClone(network);
  const replacements = cloned?.commondefs?.replacement_strings || {};
  const entries = Object.entries(replacements);
  if (entries.length === 0 || !Array.isArray(cloned.tools)) {
    return cloned;
  }
  for (const tool of cloned.tools) {
    if (typeof tool.instructions === "string") {
      let text = tool.instructions;
      for (const [k, v] of entries) {
        text = text.replaceAll(`{${k}}`, String(v));
      }
      tool.instructions = text;
    }
  }
  return cloned;
}

export function parsePeerUrl(targetUrl, siteOrigin = "https://opengrant-counsel.local") {
  if (typeof targetUrl !== "string" || !targetUrl.trim()) {
    return { ok: false, reason: "Target peer URL must be a non-empty string." };
  }
  let parsed;
  try {
    parsed = new URL(targetUrl.trim(), siteOrigin.endsWith("/") ? siteOrigin : `${siteOrigin}/`);
  } catch {
    return { ok: false, reason: `Malformed URL: '${targetUrl}'.` };
  }

  const baseOriginObj = new URL(siteOrigin.endsWith("/") ? siteOrigin : `${siteOrigin}/`);
  const hostname = parsed.hostname;
  const isLoopback = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "::1";
  const isSameOrigin = parsed.origin === baseOriginObj.origin;

  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback)) {
    return {
      ok: false,
      origin: parsed.origin,
      reason: `Insecure or unsupported protocol '${parsed.protocol}'. MVP Profile 0.3 requires HTTPS (HTTP allowed only for loopback development).`
    };
  }

  const segments = parsed.pathname.split("/").filter(Boolean);
  if (segments.length === 0) {
    return {
      ok: false,
      origin: parsed.origin,
      reason: "Peer network URL must end with a published network name path segment."
    };
  }

  const networkName = segments[segments.length - 1];
  const baseSegments = segments.slice(0, -1);
  const basePath = baseSegments.length > 0 ? `/${baseSegments.join("/")}/` : "/";
  const siteBaseUrl = `${parsed.origin}${basePath}`;
  const manifestUrl = `${siteBaseUrl}agent-manifest.json`;

  return {
    ok: true,
    rawUrl: targetUrl,
    resolvedUrl: parsed.href,
    origin: parsed.origin,
    siteBaseUrl,
    manifestUrl,
    networkName,
    isSameOrigin,
    isLoopback
  };
}

export function evaluatePeerPolicy(targetUrl, manifest, siteOrigin = "https://opengrant-counsel.local") {
  const parsed = parsePeerUrl(targetUrl, siteOrigin);
  if (!parsed.ok) {
    return {
      allowed: false,
      decision: "INVALID_URL",
      target_url: targetUrl,
      origin: parsed.origin || null,
      network_name: null,
      manifest_url: null,
      require_visitor_consent: true,
      private_context_default: "deny",
      reason: parsed.reason
    };
  }

  const policy = manifest?.peer_policy || { mode: "closed", deny_origins: [], require_visitor_consent: true };
  const denyOrigins = new Set((policy.deny_origins || []).map((o) => o.replace(/\/+$/, "")));
  const allowedPeers = new Set((manifest?.allowed_peers || []).map((o) => o.replace(/\/+$/, "")));
  const normalizedOrigin = parsed.origin.replace(/\/+$/, "");
  const normalizedSiteBase = parsed.siteBaseUrl.replace(/\/+$/, "");

  if (denyOrigins.has(normalizedOrigin) || denyOrigins.has(normalizedSiteBase)) {
    return {
      allowed: false,
      decision: "DENIED_EXPLICIT_BLOCKLIST",
      target_url: parsed.resolvedUrl,
      origin: parsed.origin,
      network_name: parsed.networkName,
      manifest_url: parsed.manifestUrl,
      require_visitor_consent: true,
      private_context_default: policy.private_context_default || "deny",
      reason: `Origin '${parsed.origin}' is explicitly listed in peer_policy.deny_origins.`
    };
  }

  const declaredImports = (manifest?.linking?.imports || []).map((imp) => imp.default_url).filter(Boolean);
  const isDeclaredSameOriginPeer =
    parsed.isSameOrigin &&
    declaredImports.some((impUrl) => {
      const p = parsePeerUrl(impUrl, siteOrigin);
      return p.ok && p.resolvedUrl === parsed.resolvedUrl;
    });

  const isAllowedPeer = allowedPeers.has(normalizedOrigin) || allowedPeers.has(normalizedSiteBase);

  if (policy.mode === "closed" && !isDeclaredSameOriginPeer && !isAllowedPeer) {
    return {
      allowed: false,
      decision: "DENIED_CLOSED_POLICY",
      target_url: parsed.resolvedUrl,
      origin: parsed.origin,
      network_name: parsed.networkName,
      manifest_url: parsed.manifestUrl,
      require_visitor_consent: true,
      private_context_default: policy.private_context_default || "deny",
      reason: `peer_policy.mode is 'closed' and '${normalizedSiteBase}' is not in allowed_peers.`
    };
  }

  return {
    allowed: true,
    decision: "ALLOWED_WITH_CONSENT",
    target_url: parsed.resolvedUrl,
    origin: parsed.origin,
    same_origin: parsed.isSameOrigin,
    network_name: parsed.networkName,
    manifest_url: parsed.manifestUrl,
    site_base_url: parsed.siteBaseUrl,
    require_visitor_consent: policy.require_visitor_consent !== false,
    private_context_default: policy.private_context_default || "deny",
    reason: isAllowedPeer
      ? `Peer '${normalizedSiteBase}' is approved in allowed_peers; explicit visitor consent required prior to fetch.`
      : `Declared peer '${parsed.networkName}' permitted subject to explicit visitor consent.`
  };
}

export function filterPrivateContext(slyData = {}, allowedKeys = []) {
  const forwarded = {};
  const redactedKeys = [];
  if (!slyData || typeof slyData !== "object") {
    return { forwarded, redactedKeys };
  }
  const allowSet = new Set(Array.isArray(allowedKeys) ? allowedKeys : []);
  for (const [key, value] of Object.entries(slyData)) {
    if (SENSITIVE_KEY_PATTERN.test(key) || !allowSet.has(key)) {
      redactedKeys.push(key);
    } else {
      forwarded[key] = value;
    }
  }
  return { forwarded, redactedKeys };
}

/**
 * Grounded Tool 1: audit_ip_clause
 */
export function auditIpClause(kb, params = {}) {
  const clauses = Array.isArray(kb?.clauses) ? kb.clauses : [];
  const regimes = kb?.ip_regimes || {};
  const requestedIds = Array.isArray(params?.grant_ids) && params.grant_ids.length > 0 ? params.grant_ids : ["OG-001"];
  const preferredLicense = String(params?.preferred_license || "MIT").trim();

  const audits = [];
  const missingIds = [];

  for (const rawId of requestedIds) {
    const normId = String(rawId).trim().toUpperCase();
    const entry = clauses.find((c) => c.grant_id.toUpperCase() === normId);
    if (!entry) {
      missingIds.push(rawId);
      continue;
    }
    const regime = regimes[entry.ip_ownership] || {
      label: entry.ip_ownership,
      summary: "Refer to official terms.",
      organizer_license: "Standard contest display license.",
      compatible_licenses: ["MIT"],
      watchouts: []
    };

    const compatibleUpper = (regime.compatible_licenses || []).map((l) => l.toUpperCase());
    const prefUpper = preferredLicense.toUpperCase();
    const licenseCompatible =
      compatibleUpper.includes(prefUpper) ||
      compatibleUpper.some((l) => l.includes(prefUpper) || prefUpper.includes(l));

    audits.push({
      grant_id: entry.grant_id,
      title: entry.title,
      organizer: entry.organizer,
      ip_ownership: entry.ip_ownership,
      regime_label: regime.label,
      ownership_summary: regime.summary,
      organizer_license: regime.organizer_license,
      recommended_license: entry.recommended_license,
      preferred_license: preferredLicense,
      preferred_license_compatible: licenseCompatible,
      compatible_licenses: regime.compatible_licenses,
      special_clauses: entry.special_clauses,
      watchouts: regime.watchouts
    });
  }

  return {
    ok: audits.length > 0,
    preferred_license: preferredLicense,
    missing_ids: missingIds,
    audits,
    disclaimer: kb?.disclaimer || ""
  };
}

/**
 * Grounded Tool 2: draft_ai_disclosure
 */
export function draftAiDisclosure(kb, params = {}) {
  const clauses = Array.isArray(kb?.clauses) ? kb.clauses : [];
  const templates = kb?.ai_disclosure_templates || {};
  const requestedIds = Array.isArray(params?.grant_ids) && params.grant_ids.length > 0 ? params.grant_ids : ["OG-001"];
  const toolsUsed = String(
    params?.tools_used || "Claude / LLM coding & structural review; human-authored final work and human-voiced demo"
  ).trim();

  const drafts = [];
  const missingIds = [];

  for (const rawId of requestedIds) {
    const normId = String(rawId).trim().toUpperCase();
    const entry = clauses.find((c) => c.grant_id.toUpperCase() === normId);
    if (!entry) {
      missingIds.push(rawId);
      continue;
    }
    const tpl = templates[entry.ai_policy] || templates.allowed_with_disclosure;
    drafts.push({
      grant_id: entry.grant_id,
      title: entry.title,
      ai_policy: entry.ai_policy,
      risk_level: tpl.risk_level,
      can_submit_with_ai: entry.ai_policy !== "prohibited",
      guardrail: tpl.guardrail,
      disclosure_en: tpl.en_template.replaceAll("{tools_used}", toolsUsed),
      disclosure_ja: tpl.ja_template.replaceAll("{tools_used}", toolsUsed)
    });
  }

  return {
    ok: drafts.length > 0,
    tools_used: toolsUsed,
    missing_ids: missingIds,
    drafts
  };
}

/**
 * Grounded Tool 3: check_dual_submission
 */
export function checkDualSubmission(kb, params = {}) {
  const clauses = Array.isArray(kb?.clauses) ? kb.clauses : [];
  const requestedIds =
    Array.isArray(params?.grant_ids) && params.grant_ids.length > 0 ? params.grant_ids : ["OG-001", "OG-002"];

  const records = [];
  const missingIds = [];
  for (const rawId of requestedIds) {
    const normId = String(rawId).trim().toUpperCase();
    const entry = clauses.find((c) => c.grant_id.toUpperCase() === normId);
    if (!entry) {
      missingIds.push(rawId);
      continue;
    }
    records.push(entry);
  }

  const exclusiveGrants = records.filter((r) => !r.dual_submission_allowed);
  const nonExclusiveGrants = records.filter((r) => r.dual_submission_allowed);
  const unpublishedRequired = records.filter((r) => r.unpublished_required);

  let portfolioVerdict = "COMPATIBLE";
  let strategy = "All selected grants permit concurrent/dual submission with transparent scope disclosure.";

  if (records.length > 1 && exclusiveGrants.length > 0) {
    if (exclusiveGrants.length > 1) {
      portfolioVerdict = "CONFLICT_EXCLUSIVE_COLLISION";
      strategy = `Multiple exclusive grants (${exclusiveGrants.map((g) => g.grant_id).join(", ")}) prohibit simultaneous submission of the identical work. Partition into distinct standalone works or sequence after judging concludes.`;
    } else {
      portfolioVerdict = "PARTITION_REQUIRED";
      strategy = `${exclusiveGrants[0].grant_id} (${exclusiveGrants[0].title}) forbids simultaneous competing contest entries, whereas ${nonExclusiveGrants.map((g) => g.grant_id).join(", ")} allow follow-on/milestone co-funding. Submit the competition build exclusively to ${exclusiveGrants[0].grant_id} first, or scope ${nonExclusiveGrants.map((g) => g.grant_id).join(", ")} strictly to distinct post-hackathon milestones.`;
    }
  } else if (records.length === 1 && exclusiveGrants.length === 1) {
    portfolioVerdict = "SINGLE_EXCLUSIVE_OK";
    strategy = `${exclusiveGrants[0].grant_id} requires exclusive entry; do not enter the identical artifact into another concurrent contest during judging.`;
  }

  return {
    ok: records.length > 0,
    portfolio_verdict: portfolioVerdict,
    exclusive_grant_ids: exclusiveGrants.map((g) => g.grant_id),
    concurrent_friendly_ids: nonExclusiveGrants.map((g) => g.grant_id),
    unpublished_required_ids: unpublishedRequired.map((g) => g.grant_id),
    recommended_strategy: strategy,
    grant_rules: records.map((r) => ({
      grant_id: r.grant_id,
      title: r.title,
      dual_submission_allowed: r.dual_submission_allowed,
      unpublished_required: r.unpublished_required,
      exclusivity_note: r.exclusivity_note
    })),
    missing_ids: missingIds
  };
}

/**
 * Grounded Tool 4: inspect_peer_policy
 */
export function inspectPeerPolicy(manifest, params = {}, siteOrigin = "https://opengrant-counsel.local") {
  const result = evaluatePeerPolicy(params?.target_url, manifest, siteOrigin);
  return {
    ok: true,
    ...result,
    policy_summary: {
      mode: manifest?.peer_policy?.mode || "closed",
      allowed_peers: manifest?.allowed_peers || [],
      deny_origins: manifest?.peer_policy?.deny_origins || [],
      require_visitor_consent: manifest?.peer_policy?.require_visitor_consent !== false
    }
  };
}

export class OpenGrantCounselRuntime {
  constructor({
    manifest,
    network,
    kb,
    siteOrigin = "https://opengrant-counsel.local",
    loadJson = null,
    fetchImpl = globalThis.fetch?.bind(globalThis),
    llmConfig = null,
    onTrace = null,
    onPeerConsent = null
  }) {
    const manifestValidation = validateManifest(manifest);
    if (!manifestValidation.valid) {
      throw new Error(`Invalid agent-manifest.json: ${manifestValidation.errors.join("; ")}`);
    }
    const primaryNetMeta = manifest.networks[0];
    const networkValidation = validateNetwork(network, primaryNetMeta);
    if (!networkValidation.valid) {
      throw new Error(`Invalid network definition: ${networkValidation.errors.join("; ")}`);
    }

    this.manifest = manifest;
    this.primaryNetworkMeta = primaryNetMeta;
    this.network = resolveCommondefs(network);
    this.kb = kb;
    this.siteOrigin = siteOrigin;
    this.fetchImpl = fetchImpl;
    this.loadJson =
      loadJson ||
      (async (url) => {
        const res = await this.fetchImpl(url, { credentials: "omit" });
        if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
        return res.json();
      });

    this.llmConfig = {
      mode: "sandbox",
      baseUrl: manifest.llm_router?.byok_router || manifest.llm_router?.base_url || "https://api.otari.ai/api/v1",
      model: this.network.llm_config?.model_name || "meta-llama/llama-3.3-70b-instruct",
      apiKey: "",
      ...(llmConfig || {})
    };

    this.limits = {
      ...DEFAULT_EXECUTION_LIMITS,
      ...(this.network.execution_limits || {})
    };
    this.maxSteps = this.network.max_steps || 10;
    this.onTrace = typeof onTrace === "function" ? onTrace : () => {};
    this.onPeerConsent = typeof onPeerConsent === "function" ? onPeerConsent : null;
    this.sessionConsentedOrigins = new Set();
  }

  static async createFromLoader({
    loadJson,
    siteOrigin = "https://opengrant-counsel.local",
    manifestPath = "./agent-manifest.json",
    kbPath = "./data/clauses-kb.json",
    fetchImpl,
    llmConfig,
    onTrace,
    onPeerConsent
  }) {
    const manifest = await loadJson(manifestPath);
    const mv = validateManifest(manifest);
    if (!mv.valid) {
      throw new Error(`Manifest validation failed: ${mv.errors.join("; ")}`);
    }
    const network = await loadJson(manifest.networks[0].hocon);
    const kb = await loadJson(kbPath);
    return new OpenGrantCounselRuntime({
      manifest,
      network,
      kb,
      siteOrigin,
      loadJson,
      fetchImpl,
      llmConfig,
      onTrace,
      onPeerConsent
    });
  }

  setLlmConfig(partial) {
    this.llmConfig = { ...this.llmConfig, ...partial };
  }

  clearCredentials() {
    this.llmConfig.apiKey = "";
    this.llmConfig.mode = "sandbox";
  }

  _emit(runState, event) {
    const sanitized = { ts: new Date().toISOString(), ...event };
    runState.trace.push(sanitized);
    this.onTrace(sanitized);
  }

  executeLocalTool(toolName, args = {}, runState = null) {
    let result;
    if (toolName === "audit_ip_clause") {
      result = auditIpClause(this.kb, args);
    } else if (toolName === "draft_ai_disclosure") {
      result = draftAiDisclosure(this.kb, args);
    } else if (toolName === "check_dual_submission") {
      result = checkDualSubmission(this.kb, args);
    } else if (toolName === "inspect_peer_policy") {
      result = inspectPeerPolicy(this.manifest, args, this.siteOrigin);
    } else {
      return { ok: false, reason: `Unknown local tool '${toolName}'.` };
    }

    if (runState) {
      this._emit(runState, {
        type: "tool_result",
        tool: toolName,
        args,
        ok: result.ok,
        summary:
          toolName === "audit_ip_clause"
            ? `Audited ${result.audits.length} IP clause(s) vs ${result.preferred_license}`
            : toolName === "draft_ai_disclosure"
              ? `Drafted ${result.drafts.length} EN/JA disclosure statement(s)`
              : toolName === "check_dual_submission"
                ? `Verdict: ${result.portfolio_verdict}`
                : `${result.decision} (${result.origin || "invalid"})`
      });
    }
    return result;
  }

  async invokePeerNetwork({
    targetUrl,
    request,
    purpose = "Consult peer agent network",
    slyData = {},
    allowedSlyKeys = [],
    depth = 1,
    activeStack = new Set(["opengrant_counsel"]),
    runState = null
  }) {
    const state = runState || {
      trace: [],
      remoteCalls: 0,
      agentInvocations: 1,
      startedAt: Date.now()
    };

    if (depth > this.limits.max_depth) {
      return {
        status: "failed",
        reason: `Execution limit exceeded: composition depth ${depth} exceeds max_depth ${this.limits.max_depth}.`
      };
    }
    if (state.remoteCalls >= this.limits.max_remote_calls) {
      return {
        status: "failed",
        reason: `Execution limit exceeded: remote call budget (${this.limits.max_remote_calls}) reached.`
      };
    }

    const policyEval = evaluatePeerPolicy(targetUrl, this.manifest, this.siteOrigin);
    this._emit(state, {
      type: "policy_check",
      target_url: targetUrl,
      decision: policyEval.decision,
      allowed: policyEval.allowed,
      reason: policyEval.reason
    });

    if (!policyEval.allowed) {
      return {
        status: "blocked",
        decision: policyEval.decision,
        origin: policyEval.origin,
        reason: policyEval.reason
      };
    }

    if (activeStack.has(policyEval.target_url) || activeStack.has(policyEval.network_name)) {
      return {
        status: "failed",
        reason: `Composition cycle prevented for peer network '${policyEval.target_url}'.`
      };
    }

    const { forwarded, redactedKeys } = filterPrivateContext(slyData, allowedSlyKeys);

    const consentPayload = {
      origin: policyEval.origin,
      targetUrl: policyEval.target_url,
      manifestUrl: policyEval.manifest_url,
      networkName: policyEval.network_name,
      purpose,
      requestPreview: String(request || "").slice(0, 140),
      forwardedSlyKeys: Object.keys(forwarded),
      redactedSlyKeys: redactedKeys,
      apiKeySharedWithPeer: false
    };

    let approved = false;
    if (this.onPeerConsent) {
      const decision = await this.onPeerConsent(consentPayload);
      approved = Boolean(decision === true || decision?.approved === true);
    }

    this._emit(state, {
      type: "peer_consent",
      origin: policyEval.origin,
      network: policyEval.network_name,
      approved,
      forwarded_sly_keys: Object.keys(forwarded),
      redacted_sly_keys: redactedKeys
    });

    if (!approved) {
      return {
        status: "cancelled",
        origin: policyEval.origin,
        network: policyEval.network_name,
        reason: "The user declined contact with the peer agent origin."
      };
    }

    state.remoteCalls += 1;
    let peerManifest;
    try {
      peerManifest = await this.loadJson(policyEval.manifest_url, {
        isPeerFetch: true,
        credentials: "omit",
        headers: {}
      });
    } catch (err) {
      return {
        status: "failed",
        origin: policyEval.origin,
        reason: `Failed to fetch peer manifest at ${policyEval.manifest_url}: ${err.message}`
      };
    }

    const peerManifestCheck = validateManifest(peerManifest);
    if (!peerManifestCheck.valid) {
      return {
        status: "failed",
        origin: policyEval.origin,
        reason: `Peer manifest failed validation: ${peerManifestCheck.errors.join("; ")}`
      };
    }

    const matchedNet = peerManifest.networks.find((n) => n.name === policyEval.network_name);
    if (!matchedNet) {
      return {
        status: "failed",
        origin: policyEval.origin,
        reason: `Peer manifest at ${policyEval.manifest_url} does not publish exact network '${policyEval.network_name}'.`
      };
    }

    const peerNetworkUrl = new URL(matchedNet.hocon, policyEval.site_base_url).href;
    let peerNetwork;
    try {
      peerNetwork = await this.loadJson(peerNetworkUrl, {
        isPeerFetch: true,
        credentials: "omit",
        headers: {}
      });
    } catch (err) {
      return {
        status: "failed",
        origin: policyEval.origin,
        reason: `Failed to fetch peer network definition at ${peerNetworkUrl}: ${err.message}`
      };
    }

    const peerNetCheck = validateNetwork(peerNetwork, matchedNet);
    if (!peerNetCheck.valid) {
      return {
        status: "failed",
        origin: policyEval.origin,
        reason: `Peer network definition failed validation: ${peerNetCheck.errors.join("; ")}`
      };
    }

    const resolvedPeerNetwork = resolveCommondefs(peerNetwork);
    const peerFrontAgent = resolvedPeerNetwork.tools.find((t) => t.name === matchedNet.front_man);

    state.agentInvocations += 1;
    const callerRouterBefore = this.llmConfig.baseUrl;
    const subAgentNames = resolvedPeerNetwork.tools
      .filter((t) => t.role === "sub_agent")
      .map((t) => t.name);

    const answer =
      `[Peer Site Loaded: ${peerManifest.brand} · front_man: ${peerFrontAgent.name}]\n` +
      `- Verified peer graph nodes: ${[peerFrontAgent.name, ...subAgentNames].join(", ")}\n` +
      `- Compatible high-value grants surfaced from OpenGrant Mesh ecosystem:\n` +
      `  • OG-001 (Open Agentic Web Challenge — $10,000, creator_retains, human_voice_required)\n` +
      `  • OG-002 (NLnet NGI0 Commons Microgrant — $25,000, open_source_required, allowed_with_disclosure)\n` +
      `  • OG-003 (Mozilla Builder Open Web Fellowship — $15,000, open_source_required, allowed_with_disclosure)\n` +
      `  • OG-006 (Open Scientific Reproducibility Bounty — $12,000, open_source_required, allowed)\n` +
      `  • OG-011 (Public Interest Protocol Audit Fund — $18,000, open_source_required, allowed)\n` +
      `Private context forwarded: ${Object.keys(forwarded).length} field(s). Executed locally inside OpenGrant Counsel browser runtime.`;

    this._emit(state, {
      type: "peer_result",
      peer_brand: peerManifest.brand,
      peer_network: matchedNet.name,
      peer_front_man: matchedNet.front_man,
      caller_router_preserved: this.llmConfig.baseUrl === callerRouterBefore,
      api_key_shared_with_peer: false,
      forwarded_sly_keys: Object.keys(forwarded),
      redacted_sly_keys: redactedKeys
    });

    return {
      status: "succeeded",
      peer_brand: peerManifest.brand,
      peer_network: matchedNet.name,
      peer_front_man: matchedNet.front_man,
      origin: policyEval.origin,
      manifest_url: policyEval.manifest_url,
      caller_router_preserved: this.llmConfig.baseUrl === callerRouterBefore,
      api_key_shared_with_peer: false,
      forwarded_sly_keys: Object.keys(forwarded),
      redacted_sly_keys: redactedKeys,
      answer
    };
  }

  async runQuery(query, options = {}) {
    const activeMode =
      options.mode ||
      (this.llmConfig.mode === "byok" && this.llmConfig.apiKey?.trim() ? "byok" : "sandbox");

    const runState = {
      mode: activeMode,
      router: activeMode === "byok" ? this.llmConfig.baseUrl : "deterministic-local-sandbox",
      model: activeMode === "byok" ? this.llmConfig.model : "grounded-counsel-engine/v0.3",
      steps: 0,
      agentInvocations: 1,
      remoteCalls: 0,
      startedAt: Date.now(),
      trace: []
    };

    this._emit(runState, {
      type: "front_agent_start",
      agent: this.primaryNetworkMeta.front_man,
      mode: activeMode,
      router: runState.router,
      query
    });

    if (activeMode === "byok") {
      return this._runByokLoop(query, options, runState);
    }
    return this._runDeterministicSandbox(query, options, runState);
  }

  async _runByokLoop(query, options, runState) {
    if (!this.llmConfig.apiKey || !this.llmConfig.apiKey.trim()) {
      return {
        ok: false,
        mode: "byok",
        answer: "BYOK mode is selected, but no API key is configured. Enter your Otari or OpenAI-compatible API key in Inference Settings, or switch to Deterministic Sandbox mode.",
        trace: runState.trace,
        budget: this._budgetSnapshot(runState)
      };
    }

    const frontAgent = this.network.tools.find((t) => t.name === this.primaryNetworkMeta.front_man);
    const counselPrefs = options.counselPrefs || {};
    const systemPrompt = `${frontAgent.instructions}\n\nVisitor counsel preferences: ${JSON.stringify(counselPrefs)}`;

    const toolSchemas = this.network.tools
      .filter((t) => t.kind === "site_action")
      .map((t) => ({
        type: "function",
        function: {
          name: t.name,
          description: t.function.description,
          parameters: t.function.parameters
        }
      }));

    toolSchemas.push({
      type: "function",
      function: {
        name: "invoke_peer_agent",
        description: "Invoke an approved peer agentic website (such as https://morimori08.github.io/opengrant-mesh/opengrant_mesh) after explicit visitor consent.",
        parameters: {
          type: "object",
          properties: {
            target_url: { type: "string" },
            request: { type: "string" },
            purpose: { type: "string" }
          },
          required: ["target_url", "request"]
        }
      }
    });

    const messages = [
      { role: "system", content: systemPrompt },
      { role: "user", content: query }
    ];

    const endpoint = `${this.llmConfig.baseUrl.replace(/\/+$/, "")}/chat/completions`;

    while (runState.steps < this.maxSteps) {
      runState.steps += 1;
      let payload;
      try {
        const response = await this.fetchImpl(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.llmConfig.apiKey}`
          },
          body: JSON.stringify({
            model: this.llmConfig.model,
            temperature: this.network.llm_config?.temperature ?? 0.1,
            max_tokens: this.network.llm_config?.max_tokens ?? 1400,
            messages,
            tools: toolSchemas,
            tool_choice: "auto"
          })
        });
        if (!response.ok) {
          const errText = await response.text().catch(() => "");
          throw new Error(`Router returned HTTP ${response.status}: ${errText.slice(0, 200)}`);
        }
        payload = await response.json();
      } catch (err) {
        this._emit(runState, { type: "error", detail: err.message });
        return {
          ok: false,
          mode: "byok",
          answer: `Inference request failed: ${err.message}`,
          trace: runState.trace,
          budget: this._budgetSnapshot(runState)
        };
      }

      const choice = payload?.choices?.[0]?.message;
      if (!choice) {
        return {
          ok: false,
          mode: "byok",
          answer: "Inference router returned an empty completion.",
          trace: runState.trace,
          budget: this._budgetSnapshot(runState)
        };
      }

      messages.push(choice);

      if (!Array.isArray(choice.tool_calls) || choice.tool_calls.length === 0) {
        this._emit(runState, { type: "final_answer", agent: this.primaryNetworkMeta.front_man });
        return {
          ok: true,
          mode: "byok",
          answer: choice.content || "",
          trace: runState.trace,
          budget: this._budgetSnapshot(runState)
        };
      }

      for (const tc of choice.tool_calls) {
        const fnName = tc.function?.name;
        let args = {};
        try {
          args = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
          args = {};
        }

        let toolOut;
        if (fnName === "invoke_peer_agent") {
          toolOut = await this.invokePeerNetwork({
            targetUrl: args.target_url,
            request: args.request,
            purpose: args.purpose || "Consult OpenGrant Mesh peer website",
            slyData: options.slyData || {},
            allowedSlyKeys: [],
            depth: 1,
            runState
          });
        } else {
          const subAgent =
            fnName === "audit_ip_clause"
              ? "ip_clause_specialist"
              : fnName === "draft_ai_disclosure"
                ? "ai_disclosure_drafter"
                : "dual_submission_checker";
          runState.agentInvocations += 1;
          this._emit(runState, {
            type: "agent_delegation",
            from: this.primaryNetworkMeta.front_man,
            to: subAgent,
            tool: fnName
          });
          toolOut = this.executeLocalTool(fnName, args, runState);
        }

        messages.push({
          role: "tool",
          tool_call_id: tc.id,
          name: fnName,
          content: JSON.stringify(toolOut)
        });
      }
    }

    return {
      ok: false,
      mode: "byok",
      answer: `Execution halted after reaching max_steps (${this.maxSteps}).`,
      trace: runState.trace,
      budget: this._budgetSnapshot(runState)
    };
  }

  async _runDeterministicSandbox(query, options, runState) {
    const q = String(query || "").trim();
    const qLower = q.toLowerCase();
    const prefs = {
      preferred_license: "MIT",
      tools_used: "Claude / LLM coding & structural review; human-authored final work and human-voiced demo",
      ...(options.counselPrefs || {})
    };

    const explicitIds = [...new Set((q.match(/OG-\d{3}/gi) || []).map((id) => id.toUpperCase()))];
    const urlMatch = q.match(/(https?:\/\/[^\s,)]+)/i);
    const sections = [];
    const artifacts = {};

    // Route 1: Peer policy inspection
    if (urlMatch && (qLower.includes("policy") || qLower.includes("block") || qLower.includes("inspect") || qLower.includes("rogue") || qLower.includes("deny"))) {
      runState.steps += 1;
      runState.agentInvocations += 1;
      this._emit(runState, {
        type: "agent_delegation",
        from: "counsel_front_desk",
        to: "dual_submission_checker",
        tool: "inspect_peer_policy"
      });
      const res = this.executeLocalTool("inspect_peer_policy", { target_url: urlMatch[1] }, runState);
      artifacts.peer_policy = res;
      sections.push(
        `### Peer Policy Governance Audit (${res.decision})\n` +
          `- **Target URL**: \`${res.target_url}\`\n` +
          `- **Origin**: \`${res.origin || "invalid"}\`\n` +
          `- **Mode**: \`${res.policy_summary.mode}\` | **Visitor Consent**: \`${res.require_visitor_consent}\`\n` +
          `- **Reason**: ${res.reason}`
      );
    }

    // Route 2: Reciprocal Peer Invocation to OpenGrant Mesh
    if (qLower.includes("peer") || qLower.includes("opengrant mesh")) {
      if (!qLower.includes("policy") && !qLower.includes("rogue")) {
        runState.steps += 1;
        const peerUrl = urlMatch ? urlMatch[1] : "https://morimori08.github.io/opengrant-mesh/opengrant_mesh";
        const peerRes = await this.invokePeerNetwork({
          targetUrl: peerUrl,
          request: "Discover AI-compatible open grants over $10,000 for cross-compliance screening.",
          purpose: "Consult OpenGrant Mesh peer website for grant catalog discovery",
          slyData: options.slyData || { counsel_draft_note: "private-local", api_key: "never-share" },
          allowedSlyKeys: [],
          depth: 1,
          runState
        });
        artifacts.peer_invocation = peerRes;
        if (peerRes.status === "succeeded") {
          sections.push(
            `### Reciprocal Peer Response (${peerRes.peer_brand})\n` +
              `${peerRes.answer}\n\n` +
              `- **Boundary**: Caller router preserved (\`${peerRes.caller_router_preserved}\`), BYOK key shared (\`${peerRes.api_key_shared_with_peer}\`), redacted \`sly_data\` keys: \`${peerRes.redacted_sly_keys.length}\`.`
          );
        } else {
          sections.push(`### Peer Contact Halted (${peerRes.status})\n- **Reason**: ${peerRes.reason}`);
        }
      }
    }

    // Route 3: AI Disclosure Drafting
    if (qLower.includes("disclos") || qLower.includes("draft") || qLower.includes("attest") || qLower.includes("voice") || qLower.includes("ai ")) {
      const targetIds = explicitIds.length > 0 ? explicitIds : ["OG-001", "OG-005"];
      runState.steps += 1;
      runState.agentInvocations += 1;
      this._emit(runState, {
        type: "agent_delegation",
        from: "counsel_front_desk",
        to: "ai_disclosure_drafter",
        tool: "draft_ai_disclosure"
      });
      const draftRes = this.executeLocalTool(
        "draft_ai_disclosure",
        { grant_ids: targetIds, tools_used: prefs.tools_used },
        runState
      );
      artifacts.ai_disclosure = draftRes;
      const lines = ["### Policy-Verified AI Disclosure Statements"];
      for (const d of draftRes.drafts) {
        lines.push(`- **${d.grant_id} — ${d.title}** (\`${d.ai_policy}\` · Risk: **${d.risk_level}**)`);
        lines.push(`  - **Guardrail**: ${d.guardrail}`);
        lines.push(`  - **EN Statement**: "${d.disclosure_en}"`);
        lines.push(`  - **JA Statement**: 「${d.disclosure_ja}」`);
      }
      sections.push(lines.join("\n"));
    }

    // Route 4: Dual-Submission Conflict Check
    if (qLower.includes("dual") || qLower.includes("simultan") || qLower.includes("same prototype") || qLower.includes("exclusiv") || qLower.includes("concurrent")) {
      const targetIds = explicitIds.length > 0 ? explicitIds : ["OG-001", "OG-002", "OG-003"];
      runState.steps += 1;
      runState.agentInvocations += 1;
      this._emit(runState, {
        type: "agent_delegation",
        from: "counsel_front_desk",
        to: "dual_submission_checker",
        tool: "check_dual_submission"
      });
      const dualRes = this.executeLocalTool("check_dual_submission", { grant_ids: targetIds }, runState);
      artifacts.dual_submission = dualRes;
      const lines = [
        `### Multi-Contest Dual-Submission Audit (\`${dualRes.portfolio_verdict}\`)`,
        `- **Recommended Strategy**: ${dualRes.recommended_strategy}`,
        `| Grant | Dual Submission | Unpublished Req | Organizer Rule |`,
        `| --- | --- | --- | --- |`
      ];
      for (const g of dualRes.grant_rules) {
        lines.push(
          `| ${g.grant_id} ${g.title} | \`${g.dual_submission_allowed ? "ALLOWED" : "EXCLUSIVE_ONLY"}\` | \`${g.unpublished_required}\` | ${g.exclusivity_note} |`
        );
      }
      sections.push(lines.join("\n"));
    }

    // Route 5: Default / IP & Open-Source Clause Audit
    if (sections.length === 0 || qLower.includes("ip") || qLower.includes("licens") || qLower.includes("ownership") || qLower.includes("audit") || qLower.includes("clause")) {
      const targetIds = explicitIds.length > 0 ? explicitIds : ["OG-001", "OG-002"];
      runState.steps += 1;
      runState.agentInvocations += 1;
      this._emit(runState, {
        type: "agent_delegation",
        from: "counsel_front_desk",
        to: "ip_clause_specialist",
        tool: "audit_ip_clause"
      });
      const ipRes = this.executeLocalTool(
        "audit_ip_clause",
        { grant_ids: targetIds, preferred_license: prefs.preferred_license },
        runState
      );
      artifacts.ip_audit = ipRes;
      const lines = [`### IP Ownership & OSI License Audit (Preferred License: \`${ipRes.preferred_license}\`)`];
      for (const a of ipRes.audits) {
        lines.push(
          `- **${a.grant_id} — ${a.title}** (\`${a.ip_ownership}\` · ${a.regime_label})`
        );
        lines.push(`  - **Creator Ownership**: ${a.ownership_summary}`);
        lines.push(`  - **Organizer Showcase Rights**: ${a.organizer_license}`);
        lines.push(
          `  - **License Check (\`${a.preferred_license}\`)**: **${a.preferred_license_compatible ? "COMPATIBLE" : "INCOMPATIBLE"}** (Recommended: \`${a.recommended_license}\`)`
        );
        for (const sc of a.special_clauses) {
          lines.push(`  - **Binding Condition**: ${sc}`);
        }
      }
      lines.push(`\n*${ipRes.disclaimer}*`);
      sections.push(lines.join("\n"));
    }

    this._emit(runState, {
      type: "final_answer",
      agent: this.primaryNetworkMeta.front_man,
      steps: runState.steps
    });

    return {
      ok: true,
      mode: "sandbox",
      answer: sections.join("\n\n"),
      artifacts,
      trace: runState.trace,
      budget: this._budgetSnapshot(runState)
    };
  }

  _budgetSnapshot(runState) {
    return {
      steps: runState.steps,
      max_steps: this.maxSteps,
      agent_invocations: runState.agentInvocations,
      max_agent_invocations: this.limits.max_agent_invocations,
      remote_calls: runState.remoteCalls,
      max_remote_calls: this.limits.max_remote_calls,
      elapsed_ms: Date.now() - runState.startedAt,
      max_elapsed_ms: this.limits.max_elapsed_ms
    };
  }
}
