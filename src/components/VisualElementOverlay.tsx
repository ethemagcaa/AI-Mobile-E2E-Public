import React from 'react';
import { UIElement, ElementRole } from '../types/inspector';
import { ScrollContainerInfo } from '../services/agent/scrollContainerAnalyzer';

interface VisualElementOverlayProps {
  elements: UIElement[];
  selectedElement: UIElement | null;
  hoveredElement: UIElement | null;
  selectedScrollContainer?: ScrollContainerInfo | null;
  onSelectElement: (el: UIElement) => void;
  onHoverElement: (el: UIElement | null) => void;
  onTapElement?: (el: UIElement) => void;
  nativeWidth: number;
  nativeHeight: number;
  visible: boolean;
}

const getRoleColor = (role: ElementRole) => {
  switch (role) {
    case 'BUTTON':
    case 'IMAGEBUTTON':
      return {
        border: 'border-[#66fcf1]',
        bg: 'bg-[#66fcf1]/10',
        hoverBg: 'hover:bg-[#66fcf1]/25',
        badge: 'bg-[#66fcf1] text-black',
      };
    case 'INPUT':
      return {
        border: 'border-[#34d399]',
        bg: 'bg-[#34d399]/10',
        hoverBg: 'hover:bg-[#34d399]/25',
        badge: 'bg-[#34d399] text-black',
      };
    case 'TEXT':
      return {
        border: 'border-[#c084fc]',
        bg: 'bg-[#c084fc]/10',
        hoverBg: 'hover:bg-[#c084fc]/25',
        badge: 'bg-[#c084fc] text-black',
      };
    case 'CHECKBOX':
    case 'SWITCH':
      return {
        border: 'border-[#fbbf24]',
        bg: 'bg-[#fbbf24]/10',
        hoverBg: 'hover:bg-[#fbbf24]/25',
        badge: 'bg-[#fbbf24] text-black',
      };
    case 'LIST':
    case 'SCROLLCONTAINER':
      return {
        border: 'border-[#38bdf8]',
        bg: 'bg-[#38bdf8]/10',
        hoverBg: 'hover:bg-[#38bdf8]/20',
        badge: 'bg-[#38bdf8] text-black',
      };
    default:
      return {
        border: 'border-[#94a3b8]',
        bg: 'bg-[#94a3b8]/5',
        hoverBg: 'hover:bg-[#94a3b8]/20',
        badge: 'bg-[#94a3b8] text-black',
      };
  }
};

export const VisualElementOverlay: React.FC<VisualElementOverlayProps> = ({
  elements,
  selectedElement,
  hoveredElement,
  selectedScrollContainer,
  onSelectElement,
  onHoverElement,
  onTapElement,
  nativeWidth,
  nativeHeight,
  visible,
}) => {
  if (!visible || elements.length === 0 || nativeWidth <= 0 || nativeHeight <= 0) {
    return null;
  }

  return (
    <div className="absolute inset-0 pointer-events-none z-20 overflow-hidden select-none">
      {/* 1. General Elements Overlay */}
      {elements.map((el) => {
        const [x1, y1, x2, y2] = el.bounds;
        const width = x2 - x1;
        const height = y2 - y1;

        if (width <= 0 || height <= 0) return null;

        const leftPct = (x1 / nativeWidth) * 100;
        const topPct = (y1 / nativeHeight) * 100;
        const widthPct = (width / nativeWidth) * 100;
        const heightPct = (height / nativeHeight) * 100;

        const isSelected = selectedElement?.id === el.id;
        const isHovered = hoveredElement?.id === el.id;
        const roleStyle = getRoleColor(el.role);

        return (
          <div
            key={el.id}
            onClick={(e) => {
              e.stopPropagation();
              onSelectElement(el);
              if (onTapElement) {
                onTapElement(el);
              }
            }}
            onMouseEnter={() => onHoverElement(el)}
            onMouseLeave={() => onHoverElement(null)}
            style={{
              left: `${leftPct}%`,
              top: `${topPct}%`,
              width: `${widthPct}%`,
              height: `${heightPct}%`,
            }}
            title={`${el.role}: ${el.text || el.contentDescription || el.resourceId || el.className}`}
            className={`absolute pointer-events-auto cursor-pointer transition-all border ${
              isSelected
                ? 'border-2 border-[#66fcf1] bg-[#66fcf1]/30 shadow-[0_0_12px_rgba(102,252,241,0.6)] z-30 animate-pulse'
                : isHovered
                ? `border-2 ${roleStyle.border} ${roleStyle.hoverBg} z-25`
                : `${roleStyle.border} ${roleStyle.bg} opacity-70 hover:opacity-100`
            }`}
          >
            {/* Overlay label tag when hovered or selected */}
            {(isHovered || isSelected) && (
              <div
                className={`absolute -top-6 left-0 text-[10px] font-mono px-1.5 py-0.5 rounded shadow-md whitespace-nowrap z-40 pointer-events-none font-bold ${roleStyle.badge}`}
              >
                {el.role} {el.text ? `"${el.text.slice(0, 16)}"` : el.resourceId ? el.resourceId.split('/').pop() : ''}
              </div>
            )}
          </div>
        );
      })}

      {/* 2. Scrollable Container Dedicated Dashed Overlay (V0.9.1) */}
      {selectedScrollContainer && (
        (() => {
          const [sx1, sy1, sx2, sy2] = selectedScrollContainer.bounds;
          const sWidth = sx2 - sx1;
          const sHeight = sy2 - sy1;
          if (sWidth <= 0 || sHeight <= 0) return null;

          const sLeftPct = (sx1 / nativeWidth) * 100;
          const sTopPct = (sy1 / nativeHeight) * 100;
          const sWidthPct = (sWidth / nativeWidth) * 100;
          const sHeightPct = (sHeight / nativeHeight) * 100;

          return (
            <div
              style={{
                left: `${sLeftPct}%`,
                top: `${sTopPct}%`,
                width: `${sWidthPct}%`,
                height: `${sHeightPct}%`,
              }}
              className="absolute pointer-events-none border-2 border-dashed border-[#38bdf8] bg-[#38bdf8]/15 shadow-[0_0_18px_rgba(56,189,248,0.45)] z-35 animate-pulse"
            >
              <div className="absolute -top-7 left-0 flex items-center gap-1 bg-[#38bdf8] text-black font-mono font-bold text-[10px] px-2 py-0.5 rounded shadow-lg whitespace-nowrap">
                <span>SCROLLABLE #{selectedScrollContainer.elementIndex + 1}</span>
                <span>•</span>
                <span>{selectedScrollContainer.inferredDirection}</span>
                <span>•</span>
                <span>{selectedScrollContainer.semanticContext}</span>
              </div>
            </div>
          );
        })()
      )}
    </div>
  );
};
