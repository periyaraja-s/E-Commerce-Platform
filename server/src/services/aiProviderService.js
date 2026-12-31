import { GoogleGenAI } from '@google/genai';

const MAX_TOOL_ROUNDS = 4;

let cachedGeminiClient = null;
let cachedGeminiKey = null;

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    const err = new Error(
      'Google Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets (or switch to a configured provider in AI Settings).'
    );
    err.statusCode = 503;
    throw err;
  }

  if (!cachedGeminiClient || cachedGeminiKey !== apiKey) {
    cachedGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedGeminiKey = apiKey;
  }
  return cachedGeminiClient;
}

function formatGeminiHistory(history = [], userMessage = '') {
  const trimmed = history.slice(-12);
  const input = [];

  for (const msg of trimmed) {
    if (!msg?.content) continue;
    if (msg.role === 'user') {
      input.push({
        type: 'user_input',
        content: [{ type: 'text', text: String(msg.content) }],
      });
    } else if (msg.role === 'assistant') {
      input.push({
        type: 'model_output',
        content: [{ type: 'text', text: String(msg.content) }],
      });
    }
  }

  input.push({
    type: 'user_input',
    content: [{ type: 'text', text: String(userMessage) }],
  });

  return input;
}

function mapProviderError(error, providerName) {
  const msg = String(error?.message || error || 'Unknown provider error');
  const status = error?.status || error?.statusCode;

  if (status === 401 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED|Incorrect API key/i.test(msg)) {
    const err = new Error(
      `${providerName} rejected the API key. Please check the configured key in Settings > Secrets.`
    );
    err.statusCode = 502;
    return err;
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|rate limit|quota/i.test(msg)) {
    const err = new Error(
      `${providerName} rate limit or quota exceeded. Please try again shortly or verify your billing tier.`
    );
    err.statusCode = 429;
    return err;
  }
  if (status === 404 || /NOT_FOUND|model_not_found/i.test(msg)) {
    const err = new Error(
      `The selected ${providerName} model was not found. Please select a valid model in AI Settings.`
    );
    err.statusCode = 400;
    return err;
  }

  const err = new Error(`${providerName} request failed: ${msg.slice(0, 220)}`);
  err.statusCode = status && status >= 400 && status < 600 ? status : 502;
  return err;
}

async function runWithGemini({ config, systemInstruction, history, userMessage, tools, toolExecutor }) {
  const ai = getGeminiClient();
  const model = config.geminiModel || 'gemini-helium';
  const thinkingLevel = ['minimal', 'low', 'medium', 'high'].includes(config.geminiThinkingLevel)
    ? config.geminiThinkingLevel
    : 'low';

  const conversationInput = formatGeminiHistory(history, userMessage);
  const toolsUsed = new Set();
  let interaction;

  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      interaction = await ai.interactions.create({
        model,
        input: conversationInput,
        system_instruction: systemInstruction,
        tools,
        generation_config: {
          thinking_level: thinkingLevel,
        },
        store: false,
      });

      const functionCalls = (interaction.steps ?? []).filter((step) => step.type === 'function_call');
      if (functionCalls.length === 0) {
        return {
          text: (interaction.output_text || '').trim() || 'I completed the lookup but could not generate a text summary.',
          toolsUsed: Array.from(toolsUsed),
          provider: 'gemini',
          model,
        };
      }

      // Preserve prior turn steps (including thought signatures & function_call steps) for stateless replay
      conversationInput.push(...(interaction.steps ?? []));

      const resultSteps = await Promise.all(
        functionCalls.map(async (call) => {
          toolsUsed.add(call.name);
          const output = await toolExecutor(call.name, call.arguments);
          return {
            type: 'function_result',
            call_id: call.id,
            name: call.name,
            result: JSON.stringify(output),
          };
        })
      );

      conversationInput.push(...resultSteps);
    }

    // Final synthesis call if loop exhausted tool rounds
    interaction = await ai.interactions.create({
      model,
      input: conversationInput,
      system_instruction: systemInstruction,
      generation_config: {
        thinking_level: thinkingLevel,
      },
      store: false,
    });

    return {
      text: (interaction.output_text || '').trim() || 'Unable to finalize the answer after multiple lookups.',
      toolsUsed: Array.from(toolsUsed),
      provider: 'gemini',
      model,
    };
  } catch (err) {
    if (err.statusCode === 503) throw err;
    throw mapProviderError(err, 'Google Gemini');
  }
}

async function runWithOpenAI({ config, systemInstruction, history, userMessage, tools, toolExecutor }) {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    const err = new Error(
      'OpenAI API key is not configured on the server. Add OPENAI_API_KEY in Settings > Secrets (or switch to Google Gemini in AI Settings).'
    );
    err.statusCode = 503;
    throw err;
  }

  const model = config.openaiModel || 'gpt-4o-mini';
  const temperature =
    typeof config.openaiTemperature === 'number' && Number.isFinite(config.openaiTemperature)
      ? Math.min(2, Math.max(0, config.openaiTemperature))
      : 0.3;

  const openAITools = tools.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));

  const messages = [{ role: 'system', content: systemInstruction }];
  for (const msg of history.slice(-12)) {
    if (!msg?.content) continue;
    messages.push({
      role: msg.role === 'assistant' ? 'assistant' : 'user',
      content: String(msg.content),
    });
  }
  messages.push({ role: 'user', content: String(userMessage) });

  const toolsUsed = new Set();

  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages,
          tools: openAITools,
          tool_choice: 'auto',
          temperature,
        }),
      });

      if (!response.ok) {
        const errBody = await response.json().catch(() => ({}));
        const apiErr = new Error(errBody?.error?.message || `HTTP ${response.status}`);
        apiErr.status = response.status;
        throw apiErr;
      }

      const data = await response.json();
      const assistantMessage = data?.choices?.[0]?.message;
      const toolCalls = assistantMessage?.tool_calls || [];

      if (toolCalls.length === 0) {
        return {
          text: (assistantMessage?.content || '').trim() || 'No response returned by OpenAI.',
          toolsUsed: Array.from(toolsUsed),
          provider: 'openai',
          model,
        };
      }

      messages.push({
        role: 'assistant',
        content: assistantMessage.content || '',
        tool_calls: toolCalls,
      });

      for (const tc of toolCalls) {
        const name = tc?.function?.name;
        let parsedArgs = {};
        try {
          parsedArgs = tc?.function?.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
          parsedArgs = {};
        }
        toolsUsed.add(name);
        const output = await toolExecutor(name, parsedArgs);
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify(output),
        });
      }
    }

    const finalRes = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages,
        temperature,
      }),
    });
    if (!finalRes.ok) {
      const errBody = await finalRes.json().catch(() => ({}));
      const apiErr = new Error(errBody?.error?.message || `HTTP ${finalRes.status}`);
      apiErr.status = finalRes.status;
      throw apiErr;
    }
    const finalData = await finalRes.json();
    return {
      text: (finalData?.choices?.[0]?.message?.content || '').trim() || 'Unable to finalize the response.',
      toolsUsed: Array.from(toolsUsed),
      provider: 'openai',
      model,
    };
  } catch (err) {
    if (err.statusCode === 503) throw err;
    throw mapProviderError(err, 'OpenAI');
  }
}

export async function runAssistantTurn({ config, systemInstruction, history, userMessage, tools, toolExecutor }) {
  if (config.provider === 'openai') {
    return runWithOpenAI({ config, systemInstruction, history, userMessage, tools, toolExecutor });
  }
  return runWithGemini({ config, systemInstruction, history, userMessage, tools, toolExecutor });
}
