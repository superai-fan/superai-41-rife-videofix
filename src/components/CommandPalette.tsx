import React, { useEffect, useMemo, useState } from 'react';
import { Command, Search } from 'lucide-react';

export interface PaletteAction {
  id: string;
  label: string;
  hint: string;
  disabled?: boolean;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  actions: PaletteAction[];
  onClose: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({ open, actions, onClose }) => {
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (open) setQuery('');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (a) => a.label.toLowerCase().includes(q) || a.hint.toLowerCase().includes(q)
    );
  }, [actions, query]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/25 px-4 pt-24"
      role="dialog"
      aria-modal="true"
      aria-label="快捷指令面板"
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-xl">
        <div className="flex items-center gap-2.5 border-b border-[#E5E7EB] px-4 py-3">
          <Search className="h-4 w-4 text-[#94A3B8]" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索补帧操作、倍率切换或导出指令..."
            className="flex-1 bg-transparent text-sm text-[#0F172A] placeholder-[#94A3B8] focus:outline-none"
          />
          <span className="rounded border border-[#E5E7EB] bg-[#F9FAFB] px-1.5 py-0.5 text-[10px] font-medium text-[#94A3B8]">
            ESC
          </span>
        </div>

        <div className="max-h-72 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#94A3B8]">未找到匹配的快捷操作</div>
          ) : (
            filtered.map((action) => (
              <button
                key={action.id}
                type="button"
                disabled={action.disabled}
                onClick={() => {
                  action.run();
                  onClose();
                }}
                className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-xs transition hover:bg-[#F9FAFB] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <span className="flex items-center gap-2 font-medium text-[#0F172A]">
                  <Command className="h-3.5 w-3.5 text-[#94A3B8]" />
                  {action.label}
                </span>
                <span className="text-[11px] text-[#94A3B8]">{action.hint}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
