import React, { useEffect, useState } from 'react';
import { CheckCircle2, KeyRound, Plug, RotateCcw, Server, ShieldCheck, X } from 'lucide-react';
import { checkBridgeHealth } from '../api/bridgeClient';
import { AppSettings, DEFAULT_APP_SETTINGS } from '../types';

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  onClose: () => void;
  onSave: (next: AppSettings) => void;
  onBridgeStatusChange: (connected: boolean) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  onClose,
  onSave,
  onBridgeStatusChange,
}) => {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [testing, setTesting] = useState(false);
  const [testNotice, setTestNotice] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (open) {
      setDraft(settings);
      setTestNotice(null);
    }
  }, [open, settings]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleTestBridge = async () => {
    setTesting(true);
    setTestNotice(null);
    const res = await checkBridgeHealth(draft.bridgeBaseUrl);
    setTesting(false);
    if (res && res.status === 'ok') {
      onBridgeStatusChange(true);
      setTestNotice({
        ok: true,
        text: `本地增强引擎已就绪（当前预设 ${res.presets_count} 组，历史任务 ${res.total_jobs} 项）`,
      });
    } else {
      onBridgeStatusChange(false);
      setTestNotice({
        ok: false,
        text: '未检测到本地加速服务，工作台将继续使用内置离线光流引擎运行',
      });
    }
  };

  const handleReset = () => {
    setDraft({ ...DEFAULT_APP_SETTINGS });
    setTestNotice(null);
  };

  const handleSubmit = (ev: React.FormEvent) => {
    ev.preventDefault();
    onSave(draft);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="引擎与凭据设置"
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-xl border border-[#E5E7EB] bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#E5E7EB] bg-[#F9FAFB]">
              <KeyRound className="h-4 w-4 text-[#0F172A]" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">引擎连接与凭据设置</h2>
              <p className="text-xs text-[#94A3B8]">所有密钥默认留空，仅保存在当前本机浏览器会话中</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭设置"
            className="rounded-lg p-1.5 text-[#475569] transition hover:bg-[#F9FAFB] hover:text-[#0F172A]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 px-5 py-4">
          {/* Local Bridge */}
          <div className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <label
                htmlFor="settings-bridge-url"
                className="flex items-center gap-1.5 text-xs font-medium text-[#0F172A]"
              >
                <Server className="h-3.5 w-3.5 text-[#475569]" />
                本地补帧加速服务地址
              </label>
              <button
                type="button"
                onClick={handleTestBridge}
                disabled={testing}
                className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] bg-white px-2.5 py-1 text-xs font-medium text-[#0F172A] transition hover:bg-[#F9FAFB] disabled:opacity-50"
              >
                <Plug className="h-3 w-3" />
                {testing ? '检测中...' : '检测连接'}
              </button>
            </div>
            <input
              id="settings-bridge-url"
              type="text"
              value={draft.bridgeBaseUrl}
              onChange={(e) => setDraft({ ...draft, bridgeBaseUrl: e.target.value })}
              placeholder="http://127.0.0.1:11434/v1"
              className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs text-[#0F172A] placeholder-[#94A3B8] focus:border-[#0F172A] focus:outline-none"
            />
            {testNotice && (
              <p
                className={`mt-2 flex items-center gap-1.5 text-xs ${
                  testNotice.ok ? 'text-[#16A34A]' : 'text-[#475569]'
                }`}
              >
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>{testNotice.text}</span>
              </p>
            )}
          </div>

          {/* Optional Cloud / Local AI Assist */}
          <div className="space-y-3">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[#475569]">
              <ShieldCheck className="h-3.5 w-3.5" />
              可选扩展接口配置（离线补帧无需填写）
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="settings-ai-url" className="mb-1 block text-xs text-[#475569]">
                  推理服务地址
                </label>
                <input
                  id="settings-ai-url"
                  type="text"
                  value={draft.aiEndpointUrl}
                  onChange={(e) => setDraft({ ...draft, aiEndpointUrl: e.target.value })}
                  placeholder="https://api.example.com/v1"
                  className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs text-[#0F172A] placeholder-[#94A3B8] focus:border-[#0F172A] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="settings-ai-model" className="mb-1 block text-xs text-[#475569]">
                  辅助模型名称
                </label>
                <input
                  id="settings-ai-model"
                  type="text"
                  value={draft.aiModelName}
                  onChange={(e) => setDraft({ ...draft, aiModelName: e.target.value })}
                  placeholder="留空则仅使用本地引擎"
                  className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs text-[#0F172A] placeholder-[#94A3B8] focus:border-[#0F172A] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label htmlFor="settings-ai-key" className="mb-1 block text-xs text-[#475569]">
                推理服务密钥
              </label>
              <input
                id="settings-ai-key"
                type="password"
                autoComplete="off"
                value={draft.aiApiKey}
                onChange={(e) => setDraft({ ...draft, aiApiKey: e.target.value })}
                placeholder="默认为空，按需手动填入"
                className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs text-[#0F172A] placeholder-[#94A3B8] focus:border-[#0F172A] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="settings-media-key" className="mb-1 block text-xs text-[#475569]">
                  媒体云存储访问密钥
                </label>
                <input
                  id="settings-media-key"
                  type="password"
                  autoComplete="off"
                  value={draft.mediaAccessKey}
                  onChange={(e) => setDraft({ ...draft, mediaAccessKey: e.target.value })}
                  placeholder="默认为空"
                  className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs text-[#0F172A] placeholder-[#94A3B8] focus:border-[#0F172A] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="settings-media-secret" className="mb-1 block text-xs text-[#475569]">
                  媒体云存储签名密钥
                </label>
                <input
                  id="settings-media-secret"
                  type="password"
                  autoComplete="off"
                  value={draft.mediaSecretKey}
                  onChange={(e) => setDraft({ ...draft, mediaSecretKey: e.target.value })}
                  placeholder="默认为空"
                  className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs text-[#0F172A] placeholder-[#94A3B8] focus:border-[#0F172A] focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-[#E5E7EB] pt-4">
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs font-medium text-[#475569] transition hover:bg-[#F9FAFB] hover:text-[#0F172A]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              清空全部凭据
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-xs font-medium text-[#475569] transition hover:bg-[#F9FAFB]"
              >
                取消 (Esc)
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#0F172A] px-4 py-2 text-xs font-medium text-white transition hover:bg-[#1E293B]"
              >
                保存设置
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
