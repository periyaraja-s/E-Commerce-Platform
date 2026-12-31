import { Router } from 'express';
import { authorize, protect } from '../middleware/auth.js';
import {
  chatWithAssistant,
  deleteConversation,
  getAIStatus,
  getAdminAIConfig,
  getConversationById,
  listConversations,
  resetAdminPrompts,
  updateAdminAIConfig,
} from '../controllers/aiController.js';

const router = Router();

// All AI assistant routes require authentication
router.use(protect);

// Status & chat (accessible to both Admin and Customer with role-scoped tools)
router.get('/status', getAIStatus);
router.post('/chat', chatWithAssistant);

// Per-user conversation history (strictly scoped to req.user)
router.get('/conversations', listConversations);
router.get('/conversations/:id', getConversationById);
router.delete('/conversations/:id', deleteConversation);

// Admin-only AI configuration & centralized prompt management
router.get('/admin/config', authorize('admin'), getAdminAIConfig);
router.put('/admin/config', authorize('admin'), updateAdminAIConfig);
router.post('/admin/prompts/reset', authorize('admin'), resetAdminPrompts);

export default router;
