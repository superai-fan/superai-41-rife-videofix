import React from 'react';
import type { OutputFrame } from '../types';

interface FilmstripBarProps {
  frames: OutputFrame[];
  activeIndex: number;
  onSelect: (index: number) => void;
}

export const FilmstripBar: React.FC<FilmstripBarProps> = ({ frames, activeIndex, onSelect }) => {
  if (frames.length === 0) return null;

  return (
    <div className="border-t border-[#E5E7EB] bg-[#F9FAFB] px-4 py-2.5">
      <div className="mb-1.5 flex items-center justify-between text-[11px] text-[#475569]">
        <span className="font-medium text-[#0F172A]">逐帧检视胶片条</span>
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#0F172A]" />
            原帧
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#16A34A]" />
            光流补帧
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#D97706]" />
            转场保护
          </span>
        </div>
      </div>

      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {frames.map((frame) => {
          const isActive = frame.index === activeIndex;
          const dotColor =
            frame.kind === 'interpolated'
              ? 'bg-[#16A34A]'
              : frame.kind === 'scene-cut-hold'
              ? 'bg-[#D97706]'
              : 'bg-[#0F172A]';
          const shortTag =
            frame.kind === 'interpolated'
              ? '补'
              : frame.kind === 'scene-cut-hold'
              ? '切'
              : '原';

          return (
            <button
              key={frame.index}
              type="button"
              onClick={() => onSelect(frame.index)}
              className={`group relative flex w-[84px] shrink-0 flex-col overflow-hidden rounded-lg border bg-white text-left transition ${
                isActive
                  ? 'border-[#0F172A] ring-2 ring-[#0F172A]/20'
                  : 'border-[#E5E7EB] hover:border-[#94A3B8]'
              }`}
            >
              <div className="relative h-[46px] w-full bg-[#F1F5F9]">
                {frame.thumbnailUrl ? (
                  <img
                    src={frame.thumbnailUrl}
                    alt={`第 ${frame.index + 1} 帧`}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center font-mono text-[10px] text-[#94A3B8]">
                    #{frame.index + 1}
                  </div>
                )}
                <span
                  className={`absolute right-1 top-1 h-2 w-2 rounded-full ${dotColor} ring-1 ring-white`}
                />
              </div>
              <div className="flex items-center justify-between px-1.5 py-0.5 text-[10px]">
                <span className="font-mono text-[#475569]">#{frame.index + 1}</span>
                <span
                  className={`font-medium ${
                    frame.kind === 'interpolated'
                      ? 'text-[#16A34A]'
                      : frame.kind === 'scene-cut-hold'
                      ? 'text-[#B45309]'
                      : 'text-[#0F172A]'
                  }`}
                >
                  {shortTag}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
