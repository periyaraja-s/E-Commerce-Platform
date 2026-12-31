import React, { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import api from '../services/api.js';

const PROMPT_MODULES = [
  { key: 'general', label: 'General Assistant', desc: 'Baseline instructions applied to every conversation.' },
  { key: 'orders', label: 'Orders', desc: 'Used on /orders, /checkout, and order lookup questions.' },
  { key: 'products', label: 'Products', desc: 'Used on /products, /categories, and stock/catalog questions.' },
  { key: 'customers', label: 'Customers', desc: 'Admin-only instructions for customer lookup and order history.' },
  { key: 'dashboard', label: 'Dashboard & Sales', desc: 'Used on /dashboard and revenue/KPI/sales summary questions.' },
];

export default function AISettings() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [activeTab, setActiveTab] = useState('general');
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [config, setConfig] = useState({
    isEnabled: true,
    provider: 'gemini',
    geminiModel: 'gemini-helium',
    geminiThinkingLevel: 'low',
    openaiModel: 'gpt-4o-mini',
    openaiTemperature: 0.3,
    lowStockThreshold: 10,
    prompts: {
      general: '',
      orders: '',
      products: '',
      customers: '',
      dashboard: '',
    },
  });

  const [keyStatus, setKeyStatus] = useState({
    geminiConfigured: false,
    openaiConfigured: false,
  });

  const [availableModels, setAvailableModels] = useState({
    gemini: [{ id: 'gemini-helium', label: 'Gemini Helium (Recommended)' }],
    openai: [{ id: 'gpt-4o-mini', label: 'GPT-4o Mini (Recommended)' }],
  });

  const [toolsCatalog, setToolsCatalog] = useState({ shared: [], adminOnly: [] });

  const loadSettings = async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await api.get('/ai/admin/config');
      if (res.data?.success && res.data?.data) {
        const d = res.data.data;
        setConfig(d.config);
        setKeyStatus(d.providerKeyStatus || { geminiConfigured: false, openaiConfigured: false });
        if (d.availableModels) setAvailableModels(d.availableModels);
        if (d.toolsCatalog) setToolsCatalog(d.toolsCatalog);
      }
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Unable to load AI configuration.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isAdmin) {
      loadSettings();
    } else {
      setLoading(false);
    }
  }, [isAdmin]);

  if (!isAdmin) {
    return (
      <div className="bg-white rounded-3xl border border-rose-200 p-8 shadow-xs max-w-2xl mx-auto mt-8 text-center">
        <h1 className="text-xl font-bold text-slate-900">Administrator Access Required</h1>
        <p className="text-sm text-slate-600 mt-2">
          Only store administrators can configure AI providers, model settings, and centralized module prompts.
        </p>
      </div>
    );
  }

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.put('/ai/admin/config', config);
      if (res.data?.success && res.data?.data) {
        setConfig(res.data.data.config);
        setKeyStatus(res.data.data.providerKeyStatus || keyStatus);
        setSuccessMsg('AI configuration and module instructions saved.');
        setTimeout(() => setSuccessMsg(''), 4000);
      }
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Failed to save AI configuration.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetPrompts = async () => {
    setResetting(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await api.post('/ai/admin/prompts/reset');
      if (res.data?.success && res.data?.data?.config) {
        setConfig(res.data.data.config);
        setSuccessMsg('All module prompts were reset to recommended defaults.');
        setTimeout(() => setSuccessMsg(''), 4000);
      }
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Failed to reset prompts.');
    } finally {
      setResetting(false);
    }
  };

  const activePromptMeta = PROMPT_MODULES.find((m) => m.key === activeTab) || PROMPT_MODULES[0];

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
            AI Assistant Settings
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1 max-w-2xl">
            Manage the global assistant provider, model behavior, low-stock threshold, and centralized prompts across store modules.
          </p>
        </div>

        <label className="inline-flex items-center gap-3 px-4 py-2.5 rounded-2xl border border-slate-200 bg-slate-50 cursor-pointer select-none self-start sm:self-auto">
          <input
            type="checkbox"
            checked={config.isEnabled}
            onChange={(e) => setConfig((prev) => ({ ...prev, isEnabled: e.target.checked }))}
            className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500 border-slate-300"
          />
          <span className="text-xs font-semibold text-slate-800">
            {config.isEnabled ? 'Assistant Enabled' : 'Assistant Disabled'}
          </span>
        </label>
      </div>

      {successMsg && (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-medium">
          {successMsg}
        </div>
      )}

      {errorMsg && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-sm font-medium">
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="bg-white rounded-3xl border border-slate-200 p-12 text-center text-sm text-slate-500">
          Loading AI settings...
        </div>
      ) : (
        <form onSubmit={handleSave} className="space-y-6">
          {/* Provider & Model Settings */}
          <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-xs space-y-6">
            <div>
              <h2 className="text-lg font-bold text-slate-900">AI Provider & Model</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Provider API keys are managed securely on the server via environment secrets (<code className="font-mono">GEMINI_API_KEY</code> / <code className="font-mono">OPENAI_API_KEY</code>) and are never sent to the browser.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Google Gemini Card */}
              <button
                type="button"
                onClick={() => setConfig((prev) => ({ ...prev, provider: 'gemini' }))}
                className={`text-left p-5 rounded-2xl border-2 transition-all cursor-pointer ${
                  config.provider === 'gemini'
                    ? 'border-blue-600 bg-blue-50/40'
                    : 'border-slate-200 hover:border-slate-300 bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-slate-900">Google Gemini</span>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                      keyStatus.geminiConfigured
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {keyStatus.geminiConfigured ? 'Key Connected' : 'Not Configured'}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1.5">
                  Powered by the official <code className="font-mono">@google/genai</code> Interactions API with tool calling.
                </p>
              </button>

              {/* OpenAI Card */}
              <button
                type="button"
                onClick={() => setConfig((prev) => ({ ...prev, provider: 'openai' }))}
                className={`text-left p-5 rounded-2xl border-2 transition-all cursor-pointer ${
                  config.provider === 'openai'
                    ? 'border-blue-600 bg-blue-50/40'
                    : 'border-slate-200 hover:border-slate-300 bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-slate-900">OpenAI API</span>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                      keyStatus.openaiConfigured
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {keyStatus.openaiConfigured ? 'Key Connected' : 'Not Configured'}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1.5">
                  Uses OpenAI Chat Completions with structured function calling on the backend.
                </p>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
              {config.provider === 'gemini' ? (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5" htmlFor="gemini-model">
                      Gemini Model
                    </label>
                    <select
                      id="gemini-model"
                      value={config.geminiModel}
                      onChange={(e) => setConfig((prev) => ({ ...prev, geminiModel: e.target.value }))}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      {availableModels.gemini.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5" htmlFor="gemini-thinking">
                      Thinking Depth
                    </label>
                    <select
                      id="gemini-thinking"
                      value={config.geminiThinkingLevel}
                      onChange={(e) => setConfig((prev) => ({ ...prev, geminiThinkingLevel: e.target.value }))}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="minimal">Minimal (Fastest)</option>
                      <option value="low">Low (Recommended)</option>
                      <option value="medium">Medium (Balanced)</option>
                      <option value="high">High (Deepest)</option>
                    </select>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5" htmlFor="openai-model">
                      OpenAI Model
                    </label>
                    <select
                      id="openai-model"
                      value={config.openaiModel}
                      onChange={(e) => setConfig((prev) => ({ ...prev, openaiModel: e.target.value }))}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      {availableModels.openai.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5" htmlFor="openai-temp">
                      Temperature ({config.openaiTemperature})
                    </label>
                    <input
                      id="openai-temp"
                      type="range"
                      min="0"
                      max="1.5"
                      step="0.1"
                      value={config.openaiTemperature}
                      onChange={(e) =>
                        setConfig((prev) => ({ ...prev, openaiTemperature: Number(e.target.value) }))
                      }
                      className="w-full mt-2 accent-blue-600 cursor-pointer"
                    />
                  </div>
                </>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5" htmlFor="low-stock-threshold">
                  Low-Stock Alert Threshold
                </label>
                <input
                  id="low-stock-threshold"
                  type="number"
                  min={1}
                  max={500}
                  value={config.lowStockThreshold}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      lowStockThreshold: Math.max(1, Math.min(500, Number(e.target.value) || 10)),
                    }))
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>
          </div>

          {/* Centralized Prompt Management */}
          <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-xs space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Centralized Prompt Management</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Customize instructions applied automatically based on the user&apos;s current page and query.
                </p>
              </div>
              <button
                type="button"
                onClick={handleResetPrompts}
                disabled={resetting}
                className="px-3.5 py-2 rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-semibold cursor-pointer transition-colors disabled:opacity-50 self-start sm:self-auto"
              >
                {resetting ? 'Resetting...' : 'Reset to Defaults'}
              </button>
            </div>

            <div className="flex flex-wrap gap-2 border-b border-slate-100 pb-3">
              {PROMPT_MODULES.map((mod) => (
                <button
                  key={mod.key}
                  type="button"
                  onClick={() => setActiveTab(mod.key)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                    activeTab === mod.key
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {mod.label}
                </button>
              ))}
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor={`prompt-${activeTab}`} className="text-xs font-semibold text-slate-700">
                  {activePromptMeta.label} Instructions
                </label>
                <span className="text-[11px] text-slate-400">
                  {(config.prompts?.[activeTab] || '').length} / 2000 chars
                </span>
              </div>
              <p className="text-xs text-slate-500 mb-2">{activePromptMeta.desc}</p>
              <textarea
                id={`prompt-${activeTab}`}
                rows={5}
                maxLength={2000}
                value={config.prompts?.[activeTab] || ''}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    prompts: {
                      ...prev.prompts,
                      [activeTab]: e.target.value,
                    },
                  }))
                }
                className="w-full px-4 py-3 rounded-2xl border border-slate-300 text-sm text-slate-800 leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white resize-y"
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="submit"
                disabled={saving}
                className="px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white text-sm font-semibold shadow-xs transition-colors cursor-pointer disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Configuration'}
              </button>
            </div>
          </div>

          {/* Read-Only Tool Access Overview */}
          <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-xs space-y-4">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Read-Only Backend Tools & Permissions</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                The AI never runs raw database queries or mutates data. Every tool call is validated and role-checked server-side.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-2xl border border-slate-200 p-4 bg-slate-50/50 space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                  Admin & Customer (Scoped)
                </h3>
                {toolsCatalog.shared.map((t) => (
                  <div key={t.name} className="text-xs">
                    <span className="font-mono font-semibold text-slate-800">{t.name}</span>
                    <p className="text-slate-500 mt-0.5">{t.description}</p>
                  </div>
                ))}
              </div>
              <div className="rounded-2xl border border-slate-200 p-4 bg-slate-50/50 space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-purple-700">
                  Admin Only
                </h3>
                {toolsCatalog.adminOnly.map((t) => (
                  <div key={t.name} className="text-xs">
                    <span className="font-mono font-semibold text-slate-800">{t.name}</span>
                    <p className="text-slate-500 mt-0.5">{t.description}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
