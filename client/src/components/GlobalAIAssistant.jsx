import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import api from '../services/api.js';

const MODULE_LABELS = {
  dashboard: 'Dashboard & Sales',
  orders: 'Orders',
  products: 'Products & Inventory',
  customers: 'Customers',
  general: 'General Assistant',
};

const TOOL_LABELS = {
  searchProducts: 'Product Catalog',
  checkProductStock: 'Stock Levels',
  getMyRecentOrders: 'My Orders',
  getOrderDetails: 'Order Lookup',
  getDashboardStats: 'Dashboard KPIs',
  getOrdersSummary: 'Orders Summary',
  getSalesSummary: 'Sales Summary',
  getTopSellingProducts: 'Top Products',
  findCustomerOrders: 'Customer Orders',
  listCustomers: 'Customer Directory',
};

function renderInlineFormatted(text, keyPrefix) {
  const tokens = String(text || '').split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((token, idx) => {
    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      return (
        <strong key={`${keyPrefix}-${idx}`} className="font-semibold text-slate-900">
          {token.slice(2, -2)}
        </strong>
      );
    }
    if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      return (
        <code
          key={`${keyPrefix}-${idx}`}
          className="px-1.5 py-0.5 rounded bg-slate-200/70 text-slate-800 text-[11px] font-mono"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={`${keyPrefix}-${idx}`}>{token}</React.Fragment>;
  });
}

function SafeMessageContent({ content }) {
  const lines = String(content || '').split('\n');
  const blocks = [];
  let listItems = [];
  let listType = null;

  const flushList = () => {
    if (listItems.length > 0) {
      blocks.push({ type: listType, items: listItems });
      listItems = [];
      listType = null;
    }
  };

  lines.forEach((rawLine, index) => {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();

    if (!trimmed) {
      flushList();
      return;
    }

    const bulletMatch = trimmed.match(/^[-*•]\s+(.+)/);
    const orderedMatch = trimmed.match(/^\d+[.)]\s+(.+)/);

    if (bulletMatch) {
      if (listType && listType !== 'ul') flushList();
      listType = 'ul';
      listItems.push(bulletMatch[1]);
      return;
    }

    if (orderedMatch) {
      if (listType && listType !== 'ol') flushList();
      listType = 'ol';
      listItems.push(orderedMatch[1]);
      return;
    }

    flushList();
    if (trimmed.startsWith('### ') || trimmed.startsWith('## ')) {
      blocks.push({ type: 'heading', text: trimmed.replace(/^#{2,3}\s+/, ''), key: index });
    } else {
      blocks.push({ type: 'paragraph', text: trimmed, key: index });
    }
  });
  flushList();

  return (
    <div className="space-y-2 text-[13px] leading-relaxed text-slate-700 break-words">
      {blocks.map((block, i) => {
        if (block.type === 'ul') {
          return (
            <ul key={`b-${i}`} className="list-disc pl-4 space-y-1">
              {block.items.map((item, j) => (
                <li key={`li-${i}-${j}`}>{renderInlineFormatted(item, `ul-${i}-${j}`)}</li>
              ))}
            </ul>
          );
        }
        if (block.type === 'ol') {
          return (
            <ol key={`b-${i}`} className="list-decimal pl-4 space-y-1">
              {block.items.map((item, j) => (
                <li key={`li-${i}-${j}`}>{renderInlineFormatted(item, `ol-${i}-${j}`)}</li>
              ))}
            </ol>
          );
        }
        if (block.type === 'heading') {
          return (
            <p key={`h-${i}`} className="font-bold text-slate-900 pt-1">
              {renderInlineFormatted(block.text, `hd-${i}`)}
            </p>
          );
        }
        return <p key={`p-${i}`}>{renderInlineFormatted(block.text, `p-${i}`)}</p>;
      })}
    </div>
  );
}

export default function GlobalAIAssistant() {
  const { user } = useAuth();
  const location = useLocation();
  const isAdmin = user?.role === 'admin';

  const [isOpen, setIsOpen] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const [statusInfo, setStatusInfo] = useState({
    isEnabled: true,
    provider: 'gemini',
    activeModel: 'gemini-helium',
    providerConfigured: true,
    module: 'general',
    suggestedQuestions: [],
  });

  const [conversations, setConversations] = useState([]);
  const [activeConversationId, setActiveConversationId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [inputValue, setInputValue] = useState('');
  const [sending, setSending] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [lastFailedMessage, setLastFailedMessage] = useState('');

  const messagesEndRef = useRef(null);
  const inputRef = useRef(null);

  const fetchStatus = useCallback(async () => {
    try {
      const res = await api.get(`/ai/status?path=${encodeURIComponent(location.pathname)}`);
      if (res.data?.success && res.data?.data) {
        setStatusInfo(res.data.data);
      }
    } catch {
      // Keep previous status softly if request fails
    }
  }, [location.pathname]);

  const fetchConversations = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await api.get('/ai/conversations');
      if (res.data?.success) {
        setConversations(res.data.data || []);
      }
    } catch {
      // Ignore silently in sidebar
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    fetchStatus();
  }, [fetchStatus]);

  useEffect(() => {
    if (isOpen) {
      fetchStatus();
      fetchConversations();
      setTimeout(() => inputRef.current?.focus(), 120);
    }
  }, [isOpen, fetchStatus, fetchConversations]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const handleNewConversation = () => {
    setActiveConversationId(null);
    setMessages([]);
    setErrorMsg('');
    setLastFailedMessage('');
    setShowHistory(false);
    setTimeout(() => inputRef.current?.focus(), 50);
  };

  const handleSelectConversation = async (convId) => {
    setErrorMsg('');
    try {
      const res = await api.get(`/ai/conversations/${convId}`);
      if (res.data?.success && res.data?.data) {
        setActiveConversationId(res.data.data._id);
        setMessages(res.data.data.messages || []);
        setShowHistory(false);
      }
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Unable to load conversation.');
    }
  };

  const handleDeleteConversation = async (e, convId) => {
    e.stopPropagation();
    try {
      await api.delete(`/ai/conversations/${convId}`);
      setConversations((prev) => prev.filter((c) => c._id !== convId));
      if (activeConversationId === convId) {
        handleNewConversation();
      }
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Failed to delete conversation.');
    }
  };

  const sendMessage = async (textToSend) => {
    const cleanText = String(textToSend || '').trim();
    if (!cleanText || sending) return;

    setErrorMsg('');
    setLastFailedMessage('');
    setInputValue('');
    setSending(true);
    setShowHistory(false);

    const tempUserMsg = {
      role: 'user',
      content: cleanText,
      module: statusInfo.module,
      timestamp: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, tempUserMsg]);

    try {
      const res = await api.post('/ai/chat', {
        message: cleanText,
        conversationId: activeConversationId,
        pageContext: {
          pathname: location.pathname,
          title: typeof document !== 'undefined' ? document.title : '',
        },
      });

      if (res.data?.success && res.data?.data) {
        const { conversationId, message } = res.data.data;
        setActiveConversationId(conversationId);
        setMessages((prev) => [...prev, message]);
        fetchConversations();
      }
    } catch (err) {
      const errMessage =
        err.response?.data?.message || 'Unable to reach the AI assistant right now. Please try again.';
      setErrorMsg(errMessage);
      setLastFailedMessage(cleanText);
      setMessages((prev) => prev.slice(0, -1));
    } finally {
      setSending(false);
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    sendMessage(inputValue);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage(inputValue);
    }
  };

  const activeModuleLabel = MODULE_LABELS[statusInfo.module] || 'General Assistant';

  if (!user) return null;

  return (
    <>
      {/* Floating Launch Button */}
      {!isOpen && (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          aria-label="Open AI Assistant"
          className="fixed bottom-5 right-5 z-40 group flex items-center gap-2.5 pl-3.5 pr-4 py-3 rounded-full bg-slate-900 hover:bg-blue-700 text-white shadow-xl shadow-slate-900/25 border border-slate-700/60 transition-all duration-200 cursor-pointer hover:scale-[1.03] active:scale-[0.98]"
        >
          <span className="relative flex h-7 w-7 items-center justify-center rounded-full bg-blue-600 group-hover:bg-white/20 transition-colors">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <path d="M12 2L14.8 8.6L22 9.3L16.5 14L18.2 21L12 17.3L5.8 21L7.5 14L2 9.3L9.2 8.6L12 2Z" />
            </svg>
          </span>
          <span className="text-sm font-semibold tracking-tight">AI Assistant</span>
        </button>
      )}

      {/* Expandable Chat Drawer */}
      {isOpen && (
        <section
          aria-label="Global AI Assistant"
          className={`fixed z-50 flex flex-col bg-white border border-slate-200 shadow-2xl shadow-slate-900/20 overflow-hidden transition-all duration-200 ${
            isExpanded
              ? 'inset-3 sm:inset-6 rounded-3xl'
              : 'bottom-4 right-4 left-4 sm:left-auto sm:w-[420px] h-[min(640px,calc(100vh-2rem))] rounded-3xl'
          }`}
        >
          {/* Header */}
          <header className="px-4 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-blue-600 flex items-center justify-center shrink-0">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                  <path d="M12 2L14.8 8.6L22 9.3L16.5 14L18.2 21L12 17.3L5.8 21L7.5 14L2 9.3L9.2 8.6L12 2Z" />
                </svg>
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-bold truncate">Store AI Assistant</h2>
                  <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-[10px] font-semibold uppercase tracking-wide text-blue-300">
                    {isAdmin ? 'Admin' : 'Customer'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-300 truncate">
                  Context: {activeModuleLabel}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setShowHistory((prev) => !prev)}
                title="Conversation history"
                aria-label="Toggle conversation history"
                className={`p-2 rounded-lg transition-colors cursor-pointer ${
                  showHistory ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                  <path d="M3 3v5h5" />
                  <path d="M12 7v5l3 3" />
                </svg>
              </button>
              <button
                type="button"
                onClick={handleNewConversation}
                title="New conversation"
                aria-label="Start new conversation"
                className="p-2 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white transition-colors cursor-pointer"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
              </button>
              <button
                type="button"
                onClick={() => setIsExpanded((prev) => !prev)}
                title={isExpanded ? 'Restore size' : 'Expand assistant'}
                aria-label={isExpanded ? 'Restore assistant size' : 'Expand assistant'}
                className="hidden sm:inline-flex p-2 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white transition-colors cursor-pointer"
              >
                {isExpanded ? (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <polyline points="4 14 10 14 10 20" />
                    <polyline points="20 10 14 10 14 4" />
                    <line x1="14" y1="10" x2="21" y2="3" />
                    <line x1="3" y1="21" x2="10" y2="14" />
                  </svg>
                ) : (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <polyline points="15 3 21 3 21 9" />
                    <polyline points="9 21 3 21 3 15" />
                    <line x1="21" y1="3" x2="14" y2="10" />
                    <line x1="3" y1="21" x2="10" y2="14" />
                  </svg>
                )}
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                title="Close assistant"
                aria-label="Close AI Assistant"
                className="p-2 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white transition-colors cursor-pointer"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>
          </header>

          {/* Sub-bar with provider info & quick settings link for admin */}
          <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 text-[11px] text-slate-600 shrink-0">
            <span className="truncate">
              {statusInfo.provider === 'openai' ? 'OpenAI' : 'Google Gemini'} ·{' '}
              <span className="font-mono text-slate-700">{statusInfo.activeModel}</span> · Read-only
            </span>
            {isAdmin && (
              <Link
                to="/ai-settings"
                onClick={() => setIsOpen(false)}
                className="font-semibold text-blue-600 hover:text-blue-800 shrink-0 no-underline"
              >
                Configure
              </Link>
            )}
          </div>

          {/* Body: either History view or Chat thread */}
          <div className="flex-1 min-h-0 flex relative overflow-hidden">
            {showHistory && (
              <div className="absolute inset-0 z-10 bg-white flex flex-col border-r border-slate-200">
                <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Conversation History
                  </h3>
                  <button
                    type="button"
                    onClick={handleNewConversation}
                    className="text-xs font-semibold text-blue-600 hover:text-blue-800 cursor-pointer"
                  >
                    + New Chat
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
                  {loadingHistory ? (
                    <div className="text-xs text-slate-400 text-center py-8">Loading history...</div>
                  ) : conversations.length === 0 ? (
                    <div className="text-xs text-slate-500 text-center py-8 px-4">
                      No saved conversations yet. Ask a question to start a session.
                    </div>
                  ) : (
                    conversations.map((conv) => (
                      <div
                        key={conv._id}
                        onClick={() => handleSelectConversation(conv._id)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => e.key === 'Enter' && handleSelectConversation(conv._id)}
                        className={`group flex items-start justify-between gap-2 p-3 rounded-xl border transition-colors cursor-pointer ${
                          activeConversationId === conv._id
                            ? 'bg-blue-50 border-blue-200 text-blue-900'
                            : 'bg-white border-slate-100 hover:bg-slate-50 hover:border-slate-200'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold truncate">{conv.title}</div>
                          <div className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-2">
                            <span className="capitalize">{conv.module || 'general'}</span>
                            <span>·</span>
                            <span>{conv.messageCount || 0} msgs</span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => handleDeleteConversation(e, conv._id)}
                          aria-label="Delete conversation"
                          className="opacity-60 group-hover:opacity-100 p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer shrink-0"
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <polyline points="3 6 5 6 21 6" />
                            <path d="M19 6l-1 14H6L5 6" />
                            <path d="M10 11v6" />
                            <path d="M14 11v6" />
                          </svg>
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* Message Thread */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-white">
              {!statusInfo.isEnabled && (
                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs">
                  The AI Assistant is currently disabled by an administrator.
                </div>
              )}

              {statusInfo.isEnabled && !statusInfo.providerConfigured && (
                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs leading-relaxed">
                  <strong>{statusInfo.provider === 'openai' ? 'OpenAI' : 'Google Gemini'}</strong> is selected, but its server key is not set yet. Ask an administrator to configure{' '}
                  <code className="font-mono bg-amber-100 px-1 rounded">
                    {statusInfo.provider === 'openai' ? 'OPENAI_API_KEY' : 'GEMINI_API_KEY'}
                  </code>{' '}
                  in Settings &gt; Secrets{isAdmin ? ' or switch provider in AI Settings.' : '.'}
                </div>
              )}

              {messages.length === 0 ? (
                <div className="pt-2 space-y-4">
                  <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-4">
                    <p className="text-sm font-bold text-slate-900">
                      Hi {user?.name?.split(' ')[0] || 'there'} — how can I help?
                    </p>
                    <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                      {isAdmin
                        ? 'Ask about today’s orders, pending fulfillments, low-stock items, customer orders, or revenue summaries using live store data.'
                        : 'Ask about products, stock availability, prices under a budget, or the status of your own orders.'}
                    </p>
                  </div>

                  {statusInfo.suggestedQuestions?.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                        Suggested for {activeModuleLabel}
                      </p>
                      <div className="flex flex-col gap-1.5">
                        {statusInfo.suggestedQuestions.map((q) => (
                          <button
                            key={q}
                            type="button"
                            onClick={() => sendMessage(q)}
                            disabled={sending || !statusInfo.isEnabled}
                            className="text-left px-3.5 py-2.5 rounded-xl border border-slate-200 hover:border-blue-300 hover:bg-blue-50/60 text-xs font-medium text-slate-700 hover:text-blue-800 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {q}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                messages.map((msg, idx) => {
                  const isUser = msg.role === 'user';
                  return (
                    <div key={`${msg._id || idx}-${msg.role}`} className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
                      <div
                        className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 ${
                          isUser
                            ? 'bg-blue-600 text-white rounded-br-sm text-[13px] leading-relaxed'
                            : 'bg-slate-100 text-slate-800 rounded-bl-sm border border-slate-200/60'
                        }`}
                      >
                        {isUser ? (
                          <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                        ) : (
                          <>
                            <SafeMessageContent content={msg.content} />
                            {Array.isArray(msg.toolsUsed) && msg.toolsUsed.length > 0 && (
                              <div className="mt-2.5 pt-2 border-t border-slate-200/80 flex flex-wrap gap-1">
                                {msg.toolsUsed.map((tool) => (
                                  <span
                                    key={tool}
                                    className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-[10px] font-medium text-slate-500"
                                  >
                                    {TOOL_LABELS[tool] || tool}
                                  </span>
                                ))}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })
              )}

              {sending && (
                <div className="flex justify-start">
                  <div className="rounded-2xl rounded-bl-sm bg-slate-100 border border-slate-200/60 px-4 py-3 flex items-center gap-2 text-xs text-slate-500">
                    <span className="flex gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-bounce [animation-delay:-0.2s]" />
                      <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-bounce [animation-delay:-0.1s]" />
                      <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-bounce" />
                    </span>
                    <span>Querying store data...</span>
                  </div>
                </div>
              )}

              {errorMsg && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex flex-col gap-2">
                  <span>{errorMsg}</span>
                  {lastFailedMessage && (
                    <button
                      type="button"
                      onClick={() => sendMessage(lastFailedMessage)}
                      className="self-start px-2.5 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-900 font-semibold cursor-pointer transition-colors"
                    >
                      Retry
                    </button>
                  )}
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>
          </div>

          {/* Input Composer */}
          <form onSubmit={handleSubmit} className="p-3 bg-slate-50 border-t border-slate-200 shrink-0">
            <div className="flex items-end gap-2 bg-white border border-slate-300 rounded-2xl px-3 py-2 focus-within:ring-2 focus-within:ring-blue-500 focus-within:border-blue-500 transition-all">
              <textarea
                ref={inputRef}
                rows={1}
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={
                  isAdmin
                    ? 'Ask about orders, stock, customers, revenue...'
                    : 'Ask about products or your orders...'
                }
                disabled={sending || !statusInfo.isEnabled}
                className="flex-1 resize-none max-h-28 text-sm text-slate-900 placeholder-slate-400 focus:outline-none bg-transparent disabled:opacity-50 leading-5 py-0.5"
              />
              <button
                type="submit"
                disabled={sending || !inputValue.trim() || !statusInfo.isEnabled}
                aria-label="Send message"
                className="w-8 h-8 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white flex items-center justify-center transition-colors shrink-0 cursor-pointer disabled:cursor-not-allowed"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                  <line x1="22" y1="2" x2="11" y2="13" />
                  <polygon points="22 2 15 22 11 13 2 9 22 2" />
                </svg>
              </button>
            </div>
            <p className="text-[10px] text-slate-400 mt-1.5 px-1">
              Enter to send · Shift+Enter for new line · Read-only business access
            </p>
          </form>
        </section>
      )}
    </>
  );
}
