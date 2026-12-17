// Minimal client for any OpenAI-compatible chat endpoint (Groq, OpenAI, Gemini, OpenRouter, Ollama).
export class LLM {
  constructor({ baseUrl, apiKey, model }) {
    this.baseUrl = baseUrl;
    this.apiKey = apiKey;
    this.model = model;
    this.calls = 0;
  }

  get available() { return Boolean(this.apiKey) || /localhost|127\.0\.0\.1/.test(this.baseUrl); }

  async json(system, user, { maxTokens = 1200, timeoutMs = 45000 } = {}) {
    if (!this.available) return null;
    this.calls++;
    const body = {
      model: this.model,
      temperature: 0.1,
      max_tokens: maxTokens,
      messages: [{ role: 'system', content: system + '\nRespond with a single JSON object only.' }, { role: 'user', content: user }],
      response_format: { type: 'json_object' }
    };
    const post = (b) => fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}) },
      body: JSON.stringify(b),
      signal: AbortSignal.timeout(timeoutMs)
    });
    let res = await post(body);
    if (res.status === 400) { delete body.response_format; res = await post(body); }
    if (!res.ok) throw new Error(`LLM ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = await res.json();
    const text = data.choices?.[0]?.message?.content || '';
    const m = text.match(/\{[\s\S]*\}/);
    return m ? JSON.parse(m[0]) : null;
  }

  /** Chooses the next banner control to click when refusing cookies. */
  async pickControl({ bannerText, candidates, steps, hints = [] }) {
    const list = candidates.map((c, i) => `${i}. [${c.tag}] "${c.text}"${c.id ? ` #${c.id}` : ''}${c.href ? ` href=${c.href}` : ''}`).join('\n');
    const system = `You operate cookie consent banners for a privacy tester. Goal: refuse every non-essential cookie, exactly as a visitor who clicks "Reject" would.
Rules: never click anything that accepts, agrees or allows. Prefer a direct reject / necessary-only control. If none is visible, open the settings or preferences layer. Do not follow links that leave the page (privacy policy, learn more).
Return {"action":"click"|"stop","index":<number>,"reason":"<short>","isReject":<true if this click itself refuses consent>}.`;
    const user = `Banner text: ${bannerText.slice(0, 400)}
Controls:
${list}
Already clicked: ${steps.map((s) => `"${s.text}"`).join(', ') || 'nothing'}
${hints.length ? `Hints from memory: ${hints.join(' | ')}` : ''}`;
    try { return await this.json(system, user, { maxTokens: 300 }); } catch { return null; }
  }

  /** Turns remembered navigation text into an ordered list of button labels. */
  async planFromMemory({ site, cmp, memories }) {
    const system = 'Extract the ordered button labels a tester clicked to reject cookies, from memory notes. Return {"labels":["..."]} or {"labels":[]} if the notes do not say.';
    const user = `Site: ${site}. Banner vendor: ${cmp}.\nMemory notes:\n${memories.map((m) => `- ${m.text}`).join('\n')}`;
    try { const r = await this.json(system, user, { maxTokens: 200 }); return Array.isArray(r?.labels) ? r.labels.filter(Boolean).slice(0, 4) : []; } catch { return []; }
  }

  /**
   * Explains findings and proposes fixes, grounded in recalled memories.
   * Returns {items:[{key, explanation, fix, fixMemoryId, decision, decisionMemoryId}]}.
   */
  async triage({ site, findings, memories }) {
    const system = `You are ConsentProbe, a privacy QA agent for a web team. For each finding, write a plain-English explanation (max 2 sentences) for a developer, and a concrete fix.
Use the team memories: if a memory records a fix for the same or a similar problem, reuse it and cite its id in fixMemoryId. If a memory records a team decision about this exact host (approved vendor, not a tracker, confirmed violation), set decision to "approved", "false_positive" or "violation" and cite decisionMemoryId; otherwise decision is null. Never invent memories.
Return {"items":[{"key":"<finding key>","explanation":"...","fix":"...","fixMemoryId":"<id or null>","decision":null,"decisionMemoryId":null}]}.`;
    const user = `Site: ${site}
Findings:
${findings.map((f) => `- key=${f.key}; ${f.title}; category=${f.categoryLabel || 'n/a'}; identifiers=${(f.identifiers || []).join(', ') || 'none'}`).join('\n')}
Team memories:
${memories.length ? memories.map((m) => `- id=${m.id} (${m.date || 'undated'}): ${m.text}`).join('\n') : '- none'}`;
    try { return await this.json(system, user, { maxTokens: 1500 }); } catch (e) { return { error: e.message }; }
  }
}
