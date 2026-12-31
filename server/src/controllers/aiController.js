import mongoose from 'mongoose';
import AIConversation from '../models/AIConversation.js';
import {
  ALLOWED_GEMINI_MODELS,
  ALLOWED_OPENAI_MODELS,
  DEFAULT_PROMPTS,
  buildSystemInstruction,
  detectModuleFromPath,
  getAIConfig,
  getProviderKeyStatus,
  getSuggestedQuestions,
  resetModulePrompts,
  updateAIConfig,
} from '../services/aiConfigService.js';
import {
  TOOL_CATALOG_INFO,
  executeBusinessTool,
  getToolsForRole,
} from '../services/aiToolsService.js';
import { runAssistantTurn } from '../services/aiProviderService.js';

// In-memory conversation store fallback (keyed by userId string -> Map of convId -> conversation)
const memoryConversations = new Map();

function getUserId(req) {
  return String(req.user?._id || req.user?.id || '');
}

function getUserMemoryMap(userId) {
  if (!memoryConversations.has(userId)) {
    memoryConversations.set(userId, new Map());
  }
  return memoryConversations.get(userId);
}

function isDbConnected() {
  return mongoose.connection.readyState === 1;
}

function buildConversationTitle(message) {
  const clean = String(message || '').trim().replace(/\s+/g, ' ');
  return clean.length > 52 ? `${clean.slice(0, 49)}...` : clean || 'New Conversation';
}

/**
 * GET /api/ai/status
 * Authenticated: returns assistant availability, active provider/model (no secrets), and context-aware prompts.
 */
export async function getAIStatus(req, res) {
  try {
    const config = await getAIConfig();
    const keyStatus = getProviderKeyStatus();
    const activeProvider = config.provider;
    const providerConfigured =
      activeProvider === 'openai' ? keyStatus.openaiConfigured : keyStatus.geminiConfigured;
    const activeModel = activeProvider === 'openai' ? config.openaiModel : config.geminiModel;
    const pathname = typeof req.query.path === 'string' ? req.query.path : '/dashboard';
    const module = detectModuleFromPath(pathname);

    return res.json({
      success: true,
      data: {
        isEnabled: config.isEnabled,
        provider: activeProvider,
        activeModel,
        providerConfigured,
        module,
        suggestedQuestions: getSuggestedQuestions(req.user?.role, pathname),
      },
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: 'Failed to load AI assistant status.',
    });
  }
}

/**
 * POST /api/ai/chat
 * Authenticated: executes a context-aware, RBAC-protected, read-only business AI turn.
 */
export async function chatWithAssistant(req, res) {
  try {
    const userId = getUserId(req);
    const { message, conversationId, pageContext = {} } = req.body || {};

    if (typeof message !== 'string' || !message.trim()) {
      return res.status(422).json({
        success: false,
        message: 'Please enter a message before sending.',
      });
    }

    const trimmedMessage = message.trim();
    if (trimmedMessage.length > 2000) {
      return res.status(422).json({
        success: false,
        message: 'Message is too long. Please keep questions under 2,000 characters.',
      });
    }

    const config = await getAIConfig();
    if (!config.isEnabled) {
      return res.status(503).json({
        success: false,
        message: 'The AI Assistant is currently disabled by an administrator.',
      });
    }

    const safePageContext = {
      pathname: typeof pageContext?.pathname === 'string' ? pageContext.pathname.slice(0, 120) : '/dashboard',
      title: typeof pageContext?.title === 'string' ? pageContext.title.slice(0, 100) : '',
    };

    const activeModule = detectModuleFromPath(safePageContext.pathname, trimmedMessage);

    // Load or initialize conversation owned strictly by the authenticated user
    let conversation = null;
    let priorHistory = [];

    if (isDbConnected()) {
      if (conversationId && mongoose.isValidObjectId(conversationId)) {
        conversation = await AIConversation.findOne({ _id: conversationId, user: userId });
        if (!conversation) {
          return res.status(404).json({
            success: false,
            message: 'Conversation not found.',
          });
        }
        priorHistory = conversation.messages || [];
      }
    } else if (conversationId && typeof conversationId === 'string') {
      const userMap = getUserMemoryMap(userId);
      const found = userMap.get(conversationId);
      if (found) {
        conversation = found;
        priorHistory = found.messages || [];
      }
    }

    const systemInstruction = buildSystemInstruction({
      config,
      user: req.user,
      pageContext: safePageContext,
      activeModule,
    });

    const tools = getToolsForRole(req.user?.role);
    const toolExecutor = (name, args) => executeBusinessTool(name, args, { user: req.user, config });

    const aiResponse = await runAssistantTurn({
      config,
      systemInstruction,
      history: priorHistory,
      userMessage: trimmedMessage,
      tools,
      toolExecutor,
    });

    const now = new Date();
    const userMsgEntry = {
      role: 'user',
      content: trimmedMessage,
      module: activeModule,
      timestamp: now,
    };
    const assistantMsgEntry = {
      role: 'assistant',
      content: aiResponse.text,
      toolsUsed: aiResponse.toolsUsed || [],
      module: activeModule,
      provider: aiResponse.provider,
      model: aiResponse.model,
      timestamp: new Date(),
    };

    if (isDbConnected()) {
      if (!conversation) {
        conversation = await AIConversation.create({
          user: userId,
          title: buildConversationTitle(trimmedMessage),
          module: activeModule,
          messages: [userMsgEntry, assistantMsgEntry],
        });
      } else {
        conversation.messages.push(userMsgEntry, assistantMsgEntry);
        conversation.module = activeModule;
        await conversation.save();
      }

      return res.json({
        success: true,
        data: {
          conversationId: String(conversation._id),
          title: conversation.title,
          module: activeModule,
          provider: aiResponse.provider,
          model: aiResponse.model,
          toolsUsed: aiResponse.toolsUsed,
          message: assistantMsgEntry,
        },
      });
    }

    // In-memory persistence
    const userMap = getUserMemoryMap(userId);
    if (!conversation) {
      const id = `conv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      conversation = {
        _id: id,
        user: userId,
        title: buildConversationTitle(trimmedMessage),
        module: activeModule,
        messages: [userMsgEntry, assistantMsgEntry],
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      };
      userMap.set(id, conversation);
    } else {
      conversation.messages.push(userMsgEntry, assistantMsgEntry);
      conversation.module = activeModule;
      conversation.updatedAt = new Date().toISOString();
    }

    return res.json({
      success: true,
      data: {
        conversationId: conversation._id,
        title: conversation.title,
        module: activeModule,
        provider: aiResponse.provider,
        model: aiResponse.model,
        toolsUsed: aiResponse.toolsUsed,
        message: assistantMsgEntry,
      },
    });
  } catch (err) {
    console.error('[AI Controller] Chat error:', err.message);
    const statusCode = err.statusCode && err.statusCode >= 400 && err.statusCode < 600 ? err.statusCode : 500;
    return res.status(statusCode).json({
      success: false,
      message: err.message || 'Failed to process AI assistant request.',
    });
  }
}

/**
 * GET /api/ai/conversations
 * Authenticated: lists only the current user's conversations.
 */
export async function listConversations(req, res) {
  try {
    const userId = getUserId(req);

    if (isDbConnected()) {
      const docs = await AIConversation.find({ user: userId })
        .select('title module messages updatedAt createdAt')
        .sort({ updatedAt: -1 })
        .limit(30)
        .lean();

      return res.json({
        success: true,
        data: docs.map((d) => ({
          _id: String(d._id),
          title: d.title,
          module: d.module,
          messageCount: Array.isArray(d.messages) ? d.messages.length : 0,
          updatedAt: d.updatedAt,
        })),
      });
    }

    const userMap = getUserMemoryMap(userId);
    const items = Array.from(userMap.values())
      .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))
      .slice(0, 30)
      .map((d) => ({
        _id: d._id,
        title: d.title,
        module: d.module,
        messageCount: d.messages.length,
        updatedAt: d.updatedAt,
      }));

    return res.json({ success: true, data: items });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to load conversations.' });
  }
}

/**
 * GET /api/ai/conversations/:id
 * Authenticated: strictly verifies ownership.
 */
export async function getConversationById(req, res) {
  try {
    const userId = getUserId(req);
    const { id } = req.params;

    if (isDbConnected()) {
      if (!mongoose.isValidObjectId(id)) {
        return res.status(404).json({ success: false, message: 'Conversation not found.' });
      }
      const doc = await AIConversation.findOne({ _id: id, user: userId }).lean();
      if (!doc) {
        return res.status(404).json({ success: false, message: 'Conversation not found.' });
      }
      return res.json({ success: true, data: doc });
    }

    const conv = getUserMemoryMap(userId).get(id);
    if (!conv) {
      return res.status(404).json({ success: false, message: 'Conversation not found.' });
    }
    return res.json({ success: true, data: conv });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to retrieve conversation.' });
  }
}

/**
 * DELETE /api/ai/conversations/:id
 * Authenticated: strictly verifies ownership before deleting.
 */
export async function deleteConversation(req, res) {
  try {
    const userId = getUserId(req);
    const { id } = req.params;

    if (isDbConnected()) {
      if (!mongoose.isValidObjectId(id)) {
        return res.status(404).json({ success: false, message: 'Conversation not found.' });
      }
      const deleted = await AIConversation.findOneAndDelete({ _id: id, user: userId });
      if (!deleted) {
        return res.status(404).json({ success: false, message: 'Conversation not found.' });
      }
      return res.json({ success: true, message: 'Conversation deleted.' });
    }

    const userMap = getUserMemoryMap(userId);
    if (!userMap.delete(id)) {
      return res.status(404).json({ success: false, message: 'Conversation not found.' });
    }
    return res.json({ success: true, message: 'Conversation deleted.' });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to delete conversation.' });
  }
}

/**
 * GET /api/ai/admin/config
 * Admin only: returns non-secret provider config, env key boolean status, prompts, and tool catalog.
 */
export async function getAdminAIConfig(req, res) {
  try {
    const config = await getAIConfig();
    return res.json({
      success: true,
      data: {
        config,
        defaultPrompts: DEFAULT_PROMPTS,
        providerKeyStatus: getProviderKeyStatus(),
        availableModels: {
          gemini: ALLOWED_GEMINI_MODELS,
          openai: ALLOWED_OPENAI_MODELS,
        },
        toolsCatalog: TOOL_CATALOG_INFO,
      },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to load AI configuration.' });
  }
}

/**
 * PUT /api/ai/admin/config
 * Admin only: updates non-secret provider settings and centralized module prompts.
 */
export async function updateAdminAIConfig(req, res) {
  try {
    const body = req.body || {};

    if (body.provider !== undefined && !['gemini', 'openai'].includes(body.provider)) {
      return res.status(422).json({
        success: false,
        message: 'Invalid provider. Allowed values: gemini, openai.',
      });
    }

    if (
      body.geminiThinkingLevel !== undefined &&
      !['minimal', 'low', 'medium', 'high'].includes(body.geminiThinkingLevel)
    ) {
      return res.status(422).json({
        success: false,
        message: 'Invalid Gemini thinking level. Allowed values: minimal, low, medium, high.',
      });
    }

    if (body.openaiTemperature !== undefined) {
      const temp = Number(body.openaiTemperature);
      if (!Number.isFinite(temp) || temp < 0 || temp > 2) {
        return res.status(422).json({
          success: false,
          message: 'OpenAI temperature must be a number between 0 and 2.',
        });
      }
      body.openaiTemperature = temp;
    }

    if (body.lowStockThreshold !== undefined) {
      const threshold = Number(body.lowStockThreshold);
      if (!Number.isFinite(threshold) || threshold < 1 || threshold > 500) {
        return res.status(422).json({
          success: false,
          message: 'Low stock threshold must be an integer between 1 and 500.',
        });
      }
      body.lowStockThreshold = Math.round(threshold);
    }

    const updated = await updateAIConfig(body, getUserId(req));

    return res.json({
      success: true,
      message: 'AI Assistant configuration saved successfully.',
      data: {
        config: updated,
        providerKeyStatus: getProviderKeyStatus(),
      },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to update AI configuration.' });
  }
}

/**
 * POST /api/ai/admin/prompts/reset
 * Admin only: restores default module instructions.
 */
export async function resetAdminPrompts(req, res) {
  try {
    const updated = await resetModulePrompts(getUserId(req));
    return res.json({
      success: true,
      message: 'Module instructions reset to defaults.',
      data: { config: updated },
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to reset module instructions.' });
  }
}
